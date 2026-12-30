/**
 * Host-side bridge for the RM communication workbench.
 *
 * The protocol knowledge lives in Python (the rm_comm_validator checkout); this
 * module only:
 *   1. spawns the adapter script with a JSON request on stdin,
 *   2. validates the HTTP body limit / JSON shape of UI requests,
 *   3. exposes one exact HTTP route on the Harness web server.
 *
 * No protocol parsing happens here, so the UI and the repository stay decoupled.
 */

import { spawn } from 'node:child_process'

export const ROUTE_PATH = '/rm-comm-validator/api/run'

/** Error carrying the HTTP status and JSON-safe detail the handler should report. */
export class BridgeError extends Error {
  constructor(kind, message, statusCode = 502, detail = {}) {
    super(message)
    this.name = 'BridgeError'
    this.kind = kind
    this.statusCode = statusCode
    this.detail = detail
  }
}

/**
 * Create the adapter runner. One child process per request keeps the adapter
 * stateless and avoids sharing mutable parser state between requests.
 *
 * @param {{repoPath: string, adapterPath: string, pythonPath?: string, timeoutMs?: number, maxOutputBytes?: number}} options
 * @returns {(request: object) => Promise<object>}
 */
export function createAdapterRunner(options) {
  const pythonPath = options.pythonPath || 'python3'
  const timeoutMs = options.timeoutMs ?? 20000
  const maxOutputBytes = options.maxOutputBytes ?? 2 * 1024 * 1024

  return function runAdapter(request) {
    return new Promise((resolve, reject) => {
      let child
      try {
        child = spawn(pythonPath, [options.adapterPath, '--repo', options.repoPath], {
          cwd: options.cwd || process.cwd(),
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...(options.env || {}) },
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      } catch (error) {
        reject(new BridgeError('spawn_failed', `Could not start Python (${pythonPath}): ${error.message}`, 500))
        return
      }

      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false

      const cleanup = () => {
        clearTimeout(timer)
      }
      const finish = (fn) => {
        if (settled) return
        settled = true
        cleanup()
        fn()
      }
      const fail = (error) => finish(() => reject(error))

      const timer = setTimeout(() => {
        timedOut = true
        try {
          child.kill('SIGKILL')
        } catch {
          /* already gone */
        }
      }, timeoutMs)

      child.on('error', (error) => {
        fail(new BridgeError('spawn_failed', `Could not start Python (${pythonPath}): ${error.message}`, 500, { pythonPath }))
      })
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        stdout += chunk
        if (stdout.length > maxOutputBytes) {
          try {
            child.kill('SIGKILL')
          } catch {
            /* already gone */
          }
          fail(new BridgeError('adapter_output_too_large', 'Python adapter output exceeded the size limit.', 502))
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk
        if (stderr.length > maxOutputBytes) stderr = stderr.slice(-maxOutputBytes)
      })
      child.on('close', (code, signal) => {
        if (timedOut) {
          fail(new BridgeError('timeout', `Python adapter timed out after ${timeoutMs} ms.`, 504, { timeoutMs }))
          return
        }
        if (code !== 0) {
          fail(
            new BridgeError('adapter_failed', `Python adapter exited with code ${code} (${signal || 'no signal'}).`, 502, {
              exitCode: code,
              stderr: stderr.slice(-4000),
            }),
          )
          return
        }
        let payload
        try {
          payload = JSON.parse(stdout)
        } catch (error) {
          fail(
            new BridgeError('invalid_adapter_output', `Python adapter did not return JSON: ${error.message}`, 502, {
              stderr: stderr.slice(-4000),
              stdoutTail: stdout.slice(-2000),
            }),
          )
          return
        }
        finish(() => resolve(payload))
      })

      child.stdin.on('error', () => {
        /* EPIPE when the adapter dies early is reported by close/error above */
      })
      child.stdin.end(JSON.stringify(request))
    })
  }
}

/**
 * Read and parse a bounded JSON request body.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBodyBytes
 * @returns {Promise<unknown>}
 */
export function readJsonBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBodyBytes) {
        reject(new BridgeError('body_too_large', `Request body exceeds ${maxBodyBytes} bytes.`, 413, { maxBodyBytes }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', (error) => {
      reject(new BridgeError('body_read_failed', `Could not read request body: ${error.message}`, 400))
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim() === '') {
        reject(new BridgeError('bad_request', 'Request body is empty.', 400))
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch (error) {
        reject(new BridgeError('bad_request', `Request body is not valid JSON: ${error.message}`, 400))
      }
    })
  })
}

/**
 * Build the HTTP handler for the exact parse route.
 *
 * @param {{
 *   runAdapter: (request: object) => Promise<object>,
 *   trustCheck?: (req: import('node:http').IncomingMessage) => number | undefined,
 *   maxBodyBytes?: number,
 * }} options
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createHandler(options) {
  const trustCheck = options.trustCheck || (() => undefined)
  const maxBodyBytes = options.maxBodyBytes ?? 65536

  return async function handler(req, res) {
    const send = (statusCode, payload) => {
      const body = JSON.stringify(payload)
      res.statusCode = statusCode
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(body)
    }

    let pathname
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname
    } catch {
      send(400, { ok: false, error: { kind: 'bad_request', message: 'Malformed request URL.' } })
      return
    }
    if (pathname !== ROUTE_PATH) {
      send(404, { ok: false, error: { kind: 'not_found', message: 'Only the workbench parse route is served here.' } })
      return
    }

    let rejection
    try {
      rejection = trustCheck(req)
    } catch {
      send(403, { ok: false, error: { kind: 'forbidden', message: 'Request trust check failed.' } })
      return
    }
    if (rejection) {
      send(rejection, {
        ok: false,
        error: {
          kind: 'unauthenticated',
          message: 'The workbench route only accepts authenticated requests from the Harness page.',
        },
      })
      return
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      send(405, { ok: false, error: { kind: 'method_not_allowed', message: 'Use POST.' } })
      return
    }

    let request
    try {
      request = await readJsonBody(req, maxBodyBytes)
    } catch (error) {
      const bridgeError = error instanceof BridgeError ? error : new BridgeError('bad_request', String(error), 400)
      send(bridgeError.statusCode, {
        ok: false,
        error: { kind: bridgeError.kind, message: bridgeError.message, detail: bridgeError.detail },
      })
      return
    }
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      send(400, { ok: false, error: { kind: 'bad_request', message: 'Request body must be a JSON object.' } })
      return
    }

    try {
      const result = await options.runAdapter(request)
      send(200, result)
    } catch (error) {
      const bridgeError =
        error instanceof BridgeError
          ? error
          : new BridgeError('bridge_error', error instanceof Error ? error.message : String(error), 502)
      send(bridgeError.statusCode, {
        ok: false,
        error: { kind: bridgeError.kind, message: bridgeError.message, detail: bridgeError.detail },
      })
    }
  }
}
