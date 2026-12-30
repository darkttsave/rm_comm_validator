/**
 * Host-side owner of the persistent Python serial worker.
 *
 * One child process is started on demand and kept alive across UI actions.
 * Commands are newline-delimited JSON requests correlated by numeric id; frame,
 * status and error notifications arrive as unsolicited JSON lines and are
 * fanned out to subscribed SSE clients.
 *
 * This module contains no protocol logic and never opens a serial device itself.
 */

import { spawn } from 'node:child_process'
import readline from 'node:readline'

/** Structured worker failure surfaced to the HTTP layer. */
export class WorkerError extends Error {
  constructor(kind, message, detail = {}) {
    super(message)
    this.name = 'WorkerError'
    this.kind = kind
    this.detail = detail
  }
}

const RESTARTABLE_KINDS = new Set([
  'worker_start_timeout',
  'worker_start_failed',
  'worker_exited',
  'worker_disposed',
  'spawn_failed',
  'timeout',
])

/** Whether a WorkerError means the worker itself is unavailable. */
export function isWorkerFailure(kind) {
  return RESTARTABLE_KINDS.has(kind)
}

export class SerialWorker {
  /**
   * @param {{pythonPath?: string, workerPath: string, repoPath: string, cwd?: string, logger?: {warn?: Function}, requestTimeoutMs?: number, startupTimeoutMs?: number, stderrTailBytes?: number}} options
   */
  constructor(options) {
    this.pythonPath = options.pythonPath || 'python3'
    this.workerPath = options.workerPath
    this.repoPath = options.repoPath
    this.cwd = options.cwd || process.cwd()
    this.logger = options.logger
    this.requestTimeoutMs = options.requestTimeoutMs ?? 20000
    this.startupTimeoutMs = options.startupTimeoutMs ?? 15000
    this.stderrTailBytes = options.stderrTailBytes ?? 8192
    this.extraEnv = options.env || {}

    this.child = null
    this.readline = null
    this.startState = 'idle'
    this.ready = false
    this.disposed = false
    this.hello = null
    this.stderrTail = ''
    this.pending = new Map()
    this.listeners = new Set()
    this.nextId = 0
    this.startPromise = null
    this.startResolve = null
    this.startReject = null
    this.startTimer = null
    this.startFailureHandled = false
  }

  get pid() {
    return this.child ? this.child.pid : undefined
  }

  get alive() {
    return this.ready && this.child !== null
  }

  /** Start the child if needed and resolve once its `hello` line arrived. */
  ensureStarted() {
    if (this.disposed) {
      return Promise.reject(new WorkerError('worker_disposed', 'The serial worker has been disposed.'))
    }
    if (this.ready && this.child) return Promise.resolve()
    if (this.startPromise) return this.startPromise
    return this._start()
  }

  _start() {
    this.startState = 'starting'
    this.startPromise = new Promise((resolve, reject) => {
      this.startResolve = resolve
      this.startReject = reject
    })

    let child
    try {
      child = spawn(this.pythonPath, [this.workerPath, '--repo', this.repoPath], {
        cwd: this.cwd,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...this.extraEnv },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      this._failStart(new WorkerError('spawn_failed', `Could not start the serial worker: ${error.message}`, { pythonPath: this.pythonPath }))
      return this.startPromise
    }

    this.child = child
    this.stderrTail = ''
    this.startTimer = setTimeout(() => {
      this._failStart(
        new WorkerError('worker_start_timeout', `The serial worker did not become ready within ${this.startupTimeoutMs} ms.`, {
          stderr: this.stderrTail,
        }),
      )
    }, this.startupTimeoutMs)

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-this.stderrTailBytes)
    })
    child.on('error', (error) => {
      this.logger?.warn?.(`[rm-comm-validator] serial worker process error: ${error.message}`)
      this._failStart(new WorkerError('spawn_failed', `Could not start the serial worker: ${error.message}`, { stderr: this.stderrTail }))
    })
    child.on('exit', (code, signal) => this._onExit(code, signal))

    child.stdin.on('error', () => {
      /* EPIPE is reported by the exit handler */
    })

    this.readline = readline.createInterface({ input: child.stdout })
    this.readline.on('line', (line) => this._onLine(line))
    return this.startPromise
  }

  _finishStart(error) {
    if (this.startTimer) {
      clearTimeout(this.startTimer)
      this.startTimer = null
    }
    const resolve = this.startResolve
    const reject = this.startReject
    this.startResolve = null
    this.startReject = null
    this.startPromise = null
    if (error) {
      this.startState = 'idle'
      if (reject) reject(error)
    } else {
      this.startState = 'ready'
      if (resolve) resolve()
    }
  }

  _failStart(error) {
    if (this.ready) return
    this.startFailureHandled = true
    const child = this.child
    this.child = null
    this.ready = false
    if (this.readline) {
      this.readline.close()
      this.readline = null
    }
    this._finishStart(error)
    if (child) {
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }
  }

  _onExit(code, signal) {
    const wasReady = this.ready
    this.ready = false
    this.child = null
    if (this.readline) {
      this.readline.close()
      this.readline = null
    }
    this.startState = 'idle'
    if (!wasReady && this.startFailureHandled) {
      this.startFailureHandled = false
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer)
        entry.reject(new WorkerError('worker_start_failed', 'The serial worker failed to start.'))
      }
      this.pending.clear()
      return
    }
    const error = new WorkerError(
      wasReady ? 'worker_exited' : 'worker_start_failed',
      `The serial worker exited (code=${code}, signal=${signal || 'none'}).`,
      { exitCode: code, signal, stderr: this.stderrTail },
    )
    if (this.startReject) this._finishStart(error)
    else if (this.startTimer) this._finishStart(error)
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
    if (this.disposed) return
    this._emit({
      type: 'status',
      status: {
        connected: false,
        workerAlive: false,
        lastError: { kind: error.kind, message: error.message, detail: error.detail },
      },
    })
    this._emit({ type: 'error', error: { kind: error.kind, message: error.message, detail: error.detail } })
  }

  _onLine(line) {
    const text = line.trim()
    if (text === '') return
    let message
    try {
      message = JSON.parse(text)
    } catch (error) {
      this.logger?.warn?.(`[rm-comm-validator] serial worker produced a non-JSON line: ${text.slice(0, 200)}`)
      return
    }
    if (message === null || typeof message !== 'object') return

    switch (message.type) {
      case 'hello': {
        this.hello = message.data && message.data.worker ? message.data.worker : message.data
        this.ready = true
        this._finishStart(null)
        return
      }
      case 'response': {
        const entry = this.pending.get(message.id)
        if (!entry) return
        this.pending.delete(message.id)
        clearTimeout(entry.timer)
        if (message.ok) {
          entry.resolve(message.data)
        } else {
          const error = message.error || {}
          entry.reject(new WorkerError(error.kind || 'worker_error', error.message || 'Serial worker command failed.', error.detail || {}))
        }
        return
      }
      case 'status':
        this._emit({ type: 'status', status: message.status })
        return
      case 'frame':
        this._emit({ type: 'frame', frame: message.frame })
        return
      case 'error':
        this._emit({ type: 'error', error: message.error })
        return
      default:
        return
    }
  }

  /**
   * Send one command and await its correlated response.
   * @param {string} action
   * @param {object} [params]
   * @param {number} [timeoutMs]
   */
  call(action, params = {}, timeoutMs = this.requestTimeoutMs) {
    return this.ensureStarted().then(
      () =>
        new Promise((resolve, reject) => {
          const child = this.child
          if (!child || !child.stdin.writable) {
            reject(new WorkerError('worker_exited', 'The serial worker is not writable.'))
            return
          }
          const id = ++this.nextId
          const timer = setTimeout(() => {
            this.pending.delete(id)
            reject(new WorkerError('timeout', `Serial worker action ${action} timed out after ${timeoutMs} ms.`))
          }, timeoutMs)
          this.pending.set(id, { resolve, reject, timer })
          try {
            child.stdin.write(JSON.stringify({ id, action, ...params }) + '\n')
          } catch (error) {
            this.pending.delete(id)
            clearTimeout(timer)
            reject(new WorkerError('worker_exited', `Could not write to the serial worker: ${error.message}`))
          }
        }),
    )
  }

  onEvent(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  _emit(event) {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch (error) {
        this.logger?.warn?.(`[rm-comm-validator] serial event listener failed: ${error.message}`)
      }
    }
  }

  /** Stop the child and release any serial device it owns. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new WorkerError('worker_disposed', 'The serial worker is shutting down.'))
    }
    this.pending.clear()
    this.listeners.clear()
    const child = this.child
    if (!child) return
    try {
      child.stdin.write(JSON.stringify({ id: ++this.nextId, action: 'shutdown' }) + '\n')
      child.stdin.end()
    } catch {
      /* already gone */
    }
    const term = setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {
        /* already gone */
      }
    }, 700)
    term.unref?.()
    const kill = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }, 2500)
    kill.unref?.()
  }
}
