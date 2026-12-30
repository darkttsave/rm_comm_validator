/**
 * HTTP/SSE surface of the serial worker.
 *
 *   POST /rm-comm-validator/api/serial          one command (list_ports/open/close/status)
 *   GET  /rm-comm-validator/api/serial/stream   Server-Sent Events: frame/status/error
 *
 * Both routes share the Host connection trust fence and a strict request
 * validator, so the page can never make the worker open a device without an
 * explicit user action and malformed commands never reach Python.
 */

import { BridgeError, readJsonBody } from './bridge.js'
import { isWorkerFailure, WorkerError } from './worker.js'

export const SERIAL_ROUTE_PATH = '/rm-comm-validator/api/serial'
export const SERIAL_STREAM_ROUTE_PATH = '/rm-comm-validator/api/serial/stream'

const ALLOWED_ACTIONS = new Set(['list_ports', 'status', 'open', 'close', 'record_start', 'record_stop'])
const MAX_PORT_LENGTH = 1024
const MAX_PROTOCOL_ID_LENGTH = 200
const MAX_MESSAGE_NAME_LENGTH = 200
const MAX_STREAMS = 8
const DEFAULT_MAX_BUFFERED_BYTES = 2 * 1024 * 1024

function normalizeError(error) {
  if (error instanceof WorkerError || error instanceof BridgeError) {
    return { kind: error.kind, message: error.message, detail: error.detail || {} }
  }
  return {
    kind: 'bridge_error',
    message: error instanceof Error ? error.message : String(error),
    detail: {},
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(body)
}

/**
 * Validate one serial command. Throws a BridgeError (HTTP 400) for malformed
 * input; returns the parameters forwarded to the worker.
 */
function validateSerialRequest(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BridgeError('bad_request', 'Request body must be a JSON object.', 400)
  }
  const action = body.action
  if (typeof action !== 'string' || !ALLOWED_ACTIONS.has(action)) {
    throw new BridgeError('bad_request', `Unsupported serial action: ${String(action)}`, 400, {
      allowed: [...ALLOWED_ACTIONS],
    })
  }
  if (action !== 'open') return { action }

  const protocolId = body.protocolId
  if (typeof protocolId !== 'string' || protocolId.trim() === '' || protocolId.length > MAX_PROTOCOL_ID_LENGTH) {
    throw new BridgeError('bad_request', 'protocolId must be a non-empty string.', 400)
  }
  const port = body.port
  if (typeof port !== 'string' || port.trim() === '' || port.length > MAX_PORT_LENGTH) {
    throw new BridgeError('bad_request', 'port must be a non-empty path string.', 400)
  }
  if (/[\x00\r\n]/.test(port)) {
    throw new BridgeError('bad_request', 'port contains forbidden control characters.', 400)
  }
  const params = { action, protocolId: protocolId.trim(), port: port.trim() }
  if (body.baudrate !== undefined && body.baudrate !== null) {
    if (!Number.isInteger(body.baudrate) || body.baudrate < 1 || body.baudrate > 4_000_000) {
      throw new BridgeError('bad_request', 'baudrate must be an integer between 1 and 4000000.', 400)
    }
    params.baudrate = body.baudrate
  }
  if (body.messageName !== undefined && body.messageName !== null) {
    if (typeof body.messageName !== 'string' || body.messageName.length > MAX_MESSAGE_NAME_LENGTH) {
      throw new BridgeError('bad_request', 'messageName must be a short string.', 400)
    }
    params.messageName = body.messageName
  }
  return params
}

/**
 * Create the two serial route handlers plus their disposal.
 *
 * @param {{
 *   worker: import('./worker.js').SerialWorker,
 *   trustCheck?: (req: import('node:http').IncomingMessage) => number | undefined,
 *   maxBodyBytes?: number,
 *   heartbeatMs?: number,
 *   maxBufferedBytes?: number,
 * }} options
 */
export function createSerialHandlers(options) {
  const worker = options.worker
  const trustCheck = options.trustCheck || (() => undefined)
  const maxBodyBytes = options.maxBodyBytes ?? 65536
  const heartbeatMs = options.heartbeatMs ?? 15000
  const maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES
  const streams = new Set()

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
          message: 'The serial routes only accept authenticated requests from the Harness page.',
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
    if (pathOf(req) !== SERIAL_ROUTE_PATH) {
      sendJson(res, 404, { ok: false, error: { kind: 'not_found', message: 'Unknown serial route.' } })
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
      const bridgeError = error instanceof BridgeError ? error : new BridgeError('bad_request', String(error), 400)
      sendJson(res, bridgeError.statusCode, {
        ok: false,
        error: { kind: bridgeError.kind, message: bridgeError.message, detail: bridgeError.detail },
      })
      return
    }

    let command
    try {
      command = validateSerialRequest(body)
    } catch (error) {
      const bridgeError = error instanceof BridgeError ? error : new BridgeError('bad_request', String(error), 400)
      sendJson(res, bridgeError.statusCode, {
        ok: false,
        error: { kind: bridgeError.kind, message: bridgeError.message, detail: bridgeError.detail },
      })
      return
    }

    try {
      const data = await worker.call(
        command.action,
        command.action === 'open' ? command : {},
        command.action === 'open' ? 20000 : command.action === 'record_stop' ? 30000 : 10000,
      )
      sendJson(res, 200, { ok: true, data })
    } catch (error) {
      const normalized = normalizeError(error)
      const workerFailure = error instanceof WorkerError && isWorkerFailure(error.kind)
      sendJson(res, workerFailure ? 503 : 200, { ok: false, error: normalized })
    }
  }

  async function streamHandler(req, res) {
    if (pathOf(req) !== SERIAL_STREAM_ROUTE_PATH) {
      sendJson(res, 404, { ok: false, error: { kind: 'not_found', message: 'Unknown serial stream route.' } })
      return
    }
    if (fenceOrReject(req, res)) return
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      sendJson(res, 405, { ok: false, error: { kind: 'method_not_allowed', message: 'Use GET.' } })
      return
    }
    if (streams.size >= MAX_STREAMS) {
      sendJson(res, 429, {
        ok: false,
        error: { kind: 'too_many_streams', message: `At most ${MAX_STREAMS} live serial streams are allowed.` },
      })
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.write(': connected\n\n')

    const client = {
      res,
      dropped: 0,
      closed: false,
      unsubscribe: null,
      heartbeat: null,
      cleanup: null,
    }

    const sendEvent = (eventName, data) => {
      if (client.closed || res.writableEnded) return false
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
        return true
      } catch {
        return false
      }
    }

    client.unsubscribe = worker.onEvent((event) => {
      if (client.closed) return
      if (event.type === 'frame') {
        if (res.writableLength > maxBufferedBytes) {
          client.dropped += 1
          return
        }
        if (client.dropped > 0) {
          sendEvent('notice', { kind: 'frames_dropped', count: client.dropped })
          client.dropped = 0
        }
        sendEvent('frame', event.frame)
        return
      }
      if (event.type === 'status') {
        sendEvent('status', event.status)
        return
      }
      if (event.type === 'error') {
        sendEvent('error', event.error)
      }
    })

    client.heartbeat = setInterval(() => {
      if (!client.closed && !res.writableEnded) {
        try {
          res.write(': ping\n\n')
        } catch {
          /* close handler will clean up */
        }
      }
    }, heartbeatMs)
    client.heartbeat.unref?.()

    const cleanup = () => {
      if (client.closed) return
      client.closed = true
      if (client.heartbeat) clearInterval(client.heartbeat)
      if (client.unsubscribe) client.unsubscribe()
      streams.delete(client)
      try {
        res.end()
      } catch {
        /* already closed */
      }
    }
    client.cleanup = cleanup
    streams.add(client)
    req.on('close', cleanup)
    req.on('error', cleanup)
    res.on('close', cleanup)

    worker
      .ensureStarted()
      .then(() => worker.call('status', {}, 10000))
      .then((status) => {
        if (!client.closed) sendEvent('status', status)
      })
      .catch((error) => {
        if (client.closed) return
        const normalized = normalizeError(error)
        sendEvent('error', normalized)
        sendEvent('status', {
          connected: false,
          workerAlive: false,
          lastError: normalized,
        })
      })
  }

  function dispose() {
    for (const client of [...streams]) {
      try {
        client.cleanup()
      } catch {
        /* ignore */
      }
    }
    streams.clear()
  }

  return {
    commandHandler,
    streamHandler,
    dispose,
    streamCount: () => streams.size,
  }
}
