/**
 * Host routes for serial-log listing, paged replay and download.
 *
 *   POST /rm-comm-validator/api/log            {action:'list'} | {action:'replay', ...}
 *   GET  /rm-comm-validator/api/log/download?name=...
 *
 * Listing/replay delegate to adapter.py (log_tools.py), which re-parses raw RX
 * chunks page by page. Download streams one validated file from the dedicated
 * log directory; no API parameter can address an arbitrary filesystem path.
 */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { BridgeError, readJsonBody } from './bridge.js'

export const LOG_ROUTE_PATH = '/rm-comm-validator/api/log'
export const LOG_DOWNLOAD_PATH = '/rm-comm-validator/api/log/download'

const LOG_NAME_PATTERN = /^rmcv-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}(-part[0-9]{3})?\.jsonl$/
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024
const MAX_STATE_BYTES = 64 * 1024

/** Dedicated log directory, shared with python/recording.py and log_tools.py. */
export function resolveLogDir(settings = {}) {
  if (settings.logDir) return resolve(settings.logDir)
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'rm-comm-validator-logs')
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

function normalizeError(error) {
  if (error instanceof BridgeError) {
    return { kind: error.kind, message: error.message, detail: error.detail || {} }
  }
  return {
    kind: 'log_route_error',
    message: error instanceof Error ? error.message : String(error),
    detail: {},
  }
}

function validateLogRequest(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BridgeError('bad_request', 'Request body must be a JSON object.', 400)
  }
  if (body.action === 'list') return { action: 'log_list' }
  if (body.action !== 'replay') {
    throw new BridgeError('bad_request', `Unsupported log action: ${String(body.action)}`, 400, {
      allowed: ['list', 'replay'],
    })
  }
  const file = body.file
  if (typeof file !== 'string' || !LOG_NAME_PATTERN.test(file)) {
    throw new BridgeError('bad_request', 'file must be a log file name from the log directory.', 400, { file })
  }
  const request = { action: 'log_replay', file }
  if (body.protocolId !== undefined && body.protocolId !== null) {
    if (typeof body.protocolId !== 'string' || body.protocolId.length > 200) {
      throw new BridgeError('bad_request', 'protocolId must be a short string.', 400)
    }
    request.protocolId = body.protocolId
  }
  if (body.messageName !== undefined && body.messageName !== null) {
    if (typeof body.messageName !== 'string' || body.messageName.length > 200) {
      throw new BridgeError('bad_request', 'messageName must be a short string.', 400)
    }
    request.messageName = body.messageName
  }
  if (body.offset !== undefined) {
    if (!Number.isInteger(body.offset) || body.offset < 0) {
      throw new BridgeError('bad_request', 'offset must be a non-negative integer.', 400)
    }
    request.offset = body.offset
  }
  if (body.maxChunks !== undefined) {
    if (!Number.isInteger(body.maxChunks) || body.maxChunks < 1 || body.maxChunks > 500) {
      throw new BridgeError('bad_request', 'maxChunks must be an integer between 1 and 500.', 400)
    }
    request.maxChunks = body.maxChunks
  }
  if (body.state !== undefined && body.state !== null) {
    const encoded = JSON.stringify(body.state)
    if (typeof body.state !== 'object' || Array.isArray(body.state) || encoded.length > MAX_STATE_BYTES) {
      throw new BridgeError('bad_request', 'state must be a small JSON object.', 400)
    }
    request.state = body.state
  }
  return request
}

function safeLogPath(logDir, name) {
  if (typeof name !== 'string' || !LOG_NAME_PATTERN.test(name)) {
    throw new BridgeError('bad_request', 'name must be a log file name from the log directory.', 400, { name })
  }
  const directory = resolve(logDir)
  const candidate = resolve(join(directory, name))
  if (!candidate.startsWith(directory + sep)) {
    throw new BridgeError('bad_request', 'Log path escapes the log directory.', 400, { name })
  }
  return candidate
}

/**
 * @param {{
 *   runAdapter: (request: object) => Promise<object>,
 *   trustCheck: (req: import('node:http').IncomingMessage) => number | undefined,
 *   logDir: string,
 *   maxBodyBytes?: number,
 * }} options
 */
export function createLogHandlers(options) {
  const trustCheck = options.trustCheck || (() => undefined)
  const maxBodyBytes = options.maxBodyBytes ?? 65536
  const logDir = resolve(options.logDir)

  function fenceOrReject(req, res) {
    let rejection
    try {
      rejection = trustCheck(req)
    } catch {
      sendJson(res, 403, { ok: false, error: { kind: 'forbidden', message: 'Request trust check failed.' } })
      return true
    }
    if (rejection) {
      sendJson(res, rejection, {
        ok: false,
        error: {
          kind: 'unauthenticated',
          message: 'The log routes only accept authenticated requests from the Harness page.',
        },
      })
      return true
    }
    return false
  }

  function pathOf(req) {
    try {
      return new URL(req.url || '/', 'http://localhost').pathname
    } catch {
      return null
    }
  }

  async function commandHandler(req, res) {
    if (pathOf(req) !== LOG_ROUTE_PATH) {
      sendJson(res, 404, { ok: false, error: { kind: 'not_found', message: 'Unknown log route.' } })
      return
    }
    if (fenceOrReject(req, res)) return
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      sendJson(res, 405, { ok: false, error: { kind: 'method_not_allowed', message: 'Use POST.' } })
      return
    }
    let body
    try {
      body = await readJsonBody(req, maxBodyBytes)
    } catch (error) {
      const normalized = normalizeError(error)
      sendJson(res, error instanceof BridgeError ? error.statusCode : 400, { ok: false, error: normalized })
      return
    }
    let request
    try {
      request = validateLogRequest(body)
    } catch (error) {
      const normalized = normalizeError(error)
      sendJson(res, error instanceof BridgeError ? error.statusCode : 400, { ok: false, error: normalized })
      return
    }
    try {
      const result = await options.runAdapter(request)
      sendJson(res, 200, result)
    } catch (error) {
      const normalized = normalizeError(error)
      sendJson(res, 502, { ok: false, error: normalized })
    }
  }

  async function downloadHandler(req, res) {
    if (pathOf(req) !== LOG_DOWNLOAD_PATH) {
      sendJson(res, 404, { ok: false, error: { kind: 'not_found', message: 'Unknown log download route.' } })
      return
    }
    if (fenceOrReject(req, res)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD')
      sendJson(res, 405, { ok: false, error: { kind: 'method_not_allowed', message: 'Use GET.' } })
      return
    }
    let name
    try {
      name = new URL(req.url || '/', 'http://localhost').searchParams.get('name')
    } catch {
      sendJson(res, 400, { ok: false, error: { kind: 'bad_request', message: 'Malformed request URL.' } })
      return
    }
    let path
    try {
      path = safeLogPath(logDir, name)
    } catch (error) {
      const normalized = normalizeError(error)
      sendJson(res, error instanceof BridgeError ? error.statusCode : 400, { ok: false, error: normalized })
      return
    }
    let info
    try {
      info = await stat(path)
    } catch {
      sendJson(res, 404, { ok: false, error: { kind: 'log_not_found', message: `Log file not found: ${name}` } })
      return
    }
    if (!info.isFile()) {
      sendJson(res, 404, { ok: false, error: { kind: 'log_not_found', message: `Log file not found: ${name}` } })
      return
    }
    if (info.size > MAX_DOWNLOAD_BYTES) {
      sendJson(res, 413, {
        ok: false,
        error: { kind: 'log_too_large', message: `Log file exceeds ${MAX_DOWNLOAD_BYTES} bytes.`, detail: { size: info.size } },
      })
      return
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Content-Length', String(info.size))
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(path)
    stream.on('error', () => {
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: { kind: 'log_read_failed', message: 'Could not read the log file.' } })
      else res.destroy()
    })
    stream.pipe(res)
  }

  return { commandHandler, downloadHandler, logDir }
}
