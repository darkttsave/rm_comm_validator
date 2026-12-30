/**
 * Host half of the RM communication protocol workbench.
 *
 * Resources owned here:
 *   - the authenticated manual-parse route, which spawns a one-shot
 *     python/adapter.py per request;
 *   - the authenticated serial command + SSE routes, backed by ONE long-lived
 *     python/serial_worker.py process;
 *   - the worker's lifecycle (lazy start, clean stop on plugin unload).
 *
 * The Client half (client.js) is the only UI.
 */

import { fileURLToPath } from 'node:url'
import { createAdapterRunner, createHandler, ROUTE_PATH } from './bridge.js'
import { createSerialHandlers, SERIAL_ROUTE_PATH, SERIAL_STREAM_ROUTE_PATH } from './serial_host.js'
import { createLogHandlers, LOG_DOWNLOAD_PATH, LOG_ROUTE_PATH, resolveLogDir } from './log_host.js'
import { SerialWorker } from './worker.js'

export const inject = ['webServer']

/** Absolute path of the bundled adapter (works for pnpm link installs too). */
function defaultAdapterPath() {
  return fileURLToPath(new URL('./python/adapter.py', import.meta.url))
}

/** Absolute path of the long-lived serial worker. */
function defaultWorkerPath() {
  return fileURLToPath(new URL('./python/serial_worker.py', import.meta.url))
}

/**
 * Absolute path of the read-only rm_comm_validator snapshot shipped in this
 * bundle. It makes a single `dsh plugin add` sufficient: no separate checkout
 * or pip install is required. Override with config.repoPath or
 * RM_COMM_VALIDATOR_REPO to use another checkout.
 */
export function bundledRepoPath() {
  return fileURLToPath(new URL('./vendor/rm_comm_validator', import.meta.url))
}

/**
 * Resolve the parser runtime: explicit config wins, then the environment
 * override, then the bundled read-only snapshot.
 * @param {{repoPath?: string}} [settings]
 * @returns {string}
 */
export function resolveRepoPath(settings = {}) {
  return settings.repoPath || process.env.RM_COMM_VALIDATOR_REPO || bundledRepoPath()
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{
 *   repoPath?: string,
 *   pythonPath?: string,
 *   adapterPath?: string,
 *   workerPath?: string,
 *   timeoutMs?: number,
 *   maxBodyBytes?: number,
 *   trustFence?: boolean,
 *   serial?: boolean,
 *   serialRequestTimeoutMs?: number,
 *   serialStartupTimeoutMs?: number,
 *   serialHeartbeatMs?: number,
 *   logDir?: string,
 * }} [config]
 */
export function apply(ctx, config) {
  const settings = config || {}
  const repoPath = resolveRepoPath(settings)
  const pythonPath = settings.pythonPath || process.env.RM_COMM_VALIDATOR_PYTHON || 'python3'
  const adapterPath = settings.adapterPath || defaultAdapterPath()
  const workerPath = settings.workerPath || defaultWorkerPath()
  const logDir = resolveLogDir(settings)
  // Python reads RMCV_LOG_DIR, so worker, adapter and Host share one directory.
  const pythonEnv = { RMCV_LOG_DIR: logDir }

  const trustCheck =
    settings.trustFence === false
      ? () => undefined
      : (req) => {
          // Same connection trust fence the shipped /api routes use: cookie +
          // trusted Host only. Without the connection service (headless
          // compositions) the routes stay unauthenticated but loopback-bound.
          const connection = ctx.get('connection')
          if (connection === undefined || connection === null) return undefined
          // DSH <= 0.2 exposed requestRejection on the connection service.
          // DSH >= 0.4 delegates source/cookie admission to WebServer route
          // auth (handlers default to auth: 'required') and removed the method.
          // Feature-detect so old and new runtimes both stay fenced.
          if (typeof connection.requestRejection === 'function') {
            return connection.requestRejection(req)
          }
          return undefined
        }

  const runAdapter = createAdapterRunner({
    repoPath,
    pythonPath,
    adapterPath,
    timeoutMs: settings.timeoutMs ?? 20000,
    env: pythonEnv,
  })

  const manualHandler = createHandler({
    runAdapter,
    maxBodyBytes: settings.maxBodyBytes ?? 65536,
    trustCheck,
  })
  const logHandlers = createLogHandlers({
    runAdapter,
    trustCheck,
    logDir,
    maxBodyBytes: settings.maxBodyBytes ?? 65536,
  })

  // The serial worker is lazy: no Python process and no serial device is
  // touched until the UI sends list_ports/open. It is stopped on unload.
  const serialWorker = new SerialWorker({
    pythonPath,
    workerPath,
    repoPath,
    cwd: process.cwd(),
    logger: ctx.logger,
    requestTimeoutMs: settings.serialRequestTimeoutMs ?? 20000,
    startupTimeoutMs: settings.serialStartupTimeoutMs ?? 15000,
    env: pythonEnv,
  })
  const serialHandlers =
    settings.serial === false ? null : createSerialHandlers({ worker: serialWorker, trustCheck })
  const serialReady = serialHandlers !== null

  const dispose = ctx.effect(() => {
    const disposers = []
    disposers.push(ctx.webServer.register({ kind: 'exact', path: ROUTE_PATH, handler: manualHandler }))
    disposers.push(ctx.webServer.register({ kind: 'exact', path: LOG_ROUTE_PATH, handler: logHandlers.commandHandler }))
    disposers.push(ctx.webServer.register({ kind: 'exact', path: LOG_DOWNLOAD_PATH, handler: logHandlers.downloadHandler }))
    if (serialReady) {
      disposers.push(ctx.webServer.register({ kind: 'exact', path: SERIAL_ROUTE_PATH, handler: serialHandlers.commandHandler }))
      disposers.push(
        ctx.webServer.register({ kind: 'exact', path: SERIAL_STREAM_ROUTE_PATH, handler: serialHandlers.streamHandler }),
      )
    }
    return () => {
      for (const disposeRoute of disposers) {
        try {
          disposeRoute()
        } catch {
          /* already disposed */
        }
      }
      if (serialHandlers !== null) serialHandlers.dispose()
      serialWorker.dispose()
    }
  }, 'rm-comm-validator: http + serial')

  ctx.logger?.info?.(
    `[rm-comm-validator] routes ready (repo=${repoPath || '(unset)'}, python=${pythonPath}, serial=${serialReady}, logDir=${logDir})`,
  )
  return dispose
}
