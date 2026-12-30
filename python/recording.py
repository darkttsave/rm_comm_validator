#!/usr/bin/env python3
"""JSONL recording of raw serial RX chunks.

The recorder is independent of protocol parsing: it stores exactly the bytes
returned by the serial read, before SerialFramer sees them. It never writes to
the serial device. One background writer thread keeps disk I/O off the reader
thread; the queue is bounded, and queue/disk failures stop the recording with a
structured error instead of silently dropping data.

Log layout (one JSON object per line, UTF-8):
    {"type":"session", ...}        first line of every file/part
    {"type":"rx","seq":1,"ts":...,"hex":"..."}
    ...
    {"type":"end","reason":"...", ...}      last line (normal stop/rotate/error)

Multiple parts are used when RMCV_LOG_MAX_BYTES would be exceeded. Every part
repeats the session header with the same sessionId and an increasing `part`.
"""

from __future__ import annotations

import json
import os
import queue
import secrets
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

RECORDER_VERSION = "0.1.0"
LOG_FORMAT = "rmcv-serial-log"
LOG_FORMAT_VERSION = 1
DEFAULT_MAX_BYTES = 64 * 1024 * 1024
DEFAULT_QUEUE_MAX = 4096
MAX_CHUNK_BYTES = 256 * 1024
LOG_FILE_PATTERN = r"^rmcv-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}(-part[0-9]{3})?\.jsonl$"


class RecorderError(Exception):
    def __init__(self, kind: str, message: str, detail=None):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.detail = detail or {}


def resolve_log_dir(override: str | None = None) -> Path:
    """Resolve the dedicated log directory shared by Host, adapter and worker."""
    if override:
        return Path(override).expanduser().resolve()
    env_dir = os.environ.get("RMCV_LOG_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    home = os.environ.get("DSH_HOME")
    if not home:
        home = str(Path.home() / ".dsh")
    return (Path(home) / "rm-comm-validator-logs").resolve()


def _iso_now(epoch_ms: int) -> str:
    return datetime.fromtimestamp(epoch_ms / 1000.0, tz=timezone.utc).astimezone().isoformat(timespec="milliseconds")


def _classify_write_error(exc: Exception) -> dict:
    errno = getattr(exc, "errno", None)
    import errno as errno_module

    if errno == errno_module.ENOSPC:
        kind = "disk_full"
        message = f"Disk is full while writing the log: {exc}"
    elif errno in (errno_module.EACCES, errno_module.EPERM):
        kind = "log_write_denied"
        message = f"Permission denied while writing the log: {exc}"
    else:
        kind = "log_write_failed"
        message = f"Could not write the log file: {exc}"
    return {"kind": kind, "message": message, "detail": {"exception": type(exc).__name__, "reason": str(exc)}}


class Recorder:
    """Bounded, background-written JSONL recorder for one serial connection."""

    def __init__(self, log_dir=None, max_bytes=None, queue_max=None, on_event=None):
        self.log_dir = resolve_log_dir(log_dir)
        self.max_bytes = int(max_bytes or os.environ.get("RMCV_LOG_MAX_BYTES") or DEFAULT_MAX_BYTES)
        self.queue_max = int(queue_max or os.environ.get("RMCV_LOG_QUEUE_MAX") or DEFAULT_QUEUE_MAX)
        self.on_event = on_event
        self.lock = threading.RLock()
        self.queue = queue.Queue(maxsize=self.queue_max)
        self.thread = None
        self.active = False
        self.stopping = False
        self.error = None
        self.session_id = None
        self.started_at = None
        self.stopped_at = None
        self.stop_reason = None
        self._stop_reason = None
        self.part = 0
        self.seq = 0
        self.bytes = 0
        self.chunks = 0
        self.files = []
        self._file = None
        self._file_name = None
        self._file_bytes = 0
        self._base_name = None
        self._meta = {}

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------

    def start(self, meta: dict) -> dict:
        with self.lock:
            if self.active or (self.thread is not None and self.thread.is_alive()):
                raise RecorderError("already_recording", "A recording is already running.", self.status())
            try:
                self.log_dir.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise RecorderError("log_dir_unavailable", f"Could not create the log directory {self.log_dir}: {exc}", {"logDir": str(self.log_dir)}) from exc
            if not self.log_dir.is_dir():
                raise RecorderError("log_dir_unavailable", f"Log path is not a directory: {self.log_dir}", {"logDir": str(self.log_dir)})

            self.session_id = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(4)
            self._base_name = f"rmcv-{self.session_id}"
            self.started_at = int(time.time() * 1000)
            self.stopped_at = None
            self.stop_reason = None
            self._stop_reason = None
            self.error = None
            self.seq = 0
            self.bytes = 0
            self.chunks = 0
            self.files = []
            self.part = 0
            self._meta = dict(meta or {})
            self.active = True
            self.stopping = False
            try:
                self._open_part()
            except RecorderError:
                self.active = False
                raise
            self.thread = threading.Thread(target=self._writer_loop, name="rmcv-log-writer", daemon=True)
            self.thread.start()
            return self.status()

    def record(self, data: bytes, timestamp_ms: int) -> None:
        """Queue one raw RX chunk. Called from the serial reader thread; never blocks."""
        if not data:
            return
        with self.lock:
            if not self.active or self.stopping:
                return
        chunk = bytes(data)
        if len(chunk) > MAX_CHUNK_BYTES:
            chunk = chunk[:MAX_CHUNK_BYTES]
        try:
            self.queue.put_nowait((int(timestamp_ms), chunk))
        except queue.Full:
            self._fail_queue_full()

    def stop(self, reason: str = "user") -> dict:
        with self.lock:
            thread = self.thread
            if thread is None and not self.active:
                return self.status()
            self.stopping = True
            self._stop_reason = reason
            self.active = False
        if thread is not None:
            thread.join(timeout=15.0)
            if thread.is_alive():
                with self.lock:
                    if self.error is None:
                        self.error = {
                            "kind": "log_writer_stalled",
                            "message": "The log writer did not finish in time; the last part may be incomplete.",
                            "detail": {"queueSize": self.queue.qsize()},
                        }
                    self._close_file(reason="log_writer_stalled", incomplete=True)
                thread.join(timeout=2.0)
        with self.lock:
            self.thread = None
            self.stopping = False
            self.active = False
            if self.stopped_at is None:
                self.stopped_at = int(time.time() * 1000)
            result = self.status()
        return result

    def _fail_queue_full(self) -> None:
        with self.lock:
            if self.error is not None or self.stopping:
                return
            self.error = {
                "kind": "record_queue_full",
                "message": (
                    f"The recording queue is full ({self.queue_max} chunks): disk writing "
                    "cannot keep up. Recording stopped; the log is marked incomplete."
                ),
                "detail": {"queueMax": self.queue_max, "unsavedChunks": self.queue.qsize()},
            }
            self.active = False
            self.stopping = True
            self._stop_reason = "queue_full"
        self._emit_error()

    # ------------------------------------------------------------------
    # Writer thread
    # ------------------------------------------------------------------

    def _writer_loop(self) -> None:
        try:
            while True:
                with self.lock:
                    if self.stopping and self.queue.empty():
                        break
                try:
                    timestamp_ms, data = self.queue.get(timeout=0.05)
                except queue.Empty:
                    continue
                line = json.dumps(
                    {"type": "rx", "seq": self.seq + 1, "ts": int(timestamp_ms), "hex": data.hex().upper()},
                    ensure_ascii=False,
                ) + "\n"
                encoded = line.encode("utf-8")
                with self.lock:
                    if self._file is None:
                        break
                    if self.chunks > 0 and self._file_bytes + len(encoded) > self.max_bytes:
                        self._rotate()
                    self._file.write(line)
                    self._file.flush()
                    self._file_bytes += len(encoded)
                    self.seq += 1
                    self.bytes += len(data)
                    self.chunks += 1
        except Exception as exc:  # disk full, permission, closed file, ...
            with self.lock:
                if self.error is None:
                    self.error = _classify_write_error(exc)
                self.active = False
                self.stopping = True
                self._stop_reason = "write_error"
                self._close_file(reason="write_error", incomplete=True)
            self._emit_error()
        finally:
            with self.lock:
                self._close_file(reason=self._stop_reason or "stopped", incomplete=self.error is not None)
                self.active = False
                self.stopping = False
                if self.stopped_at is None:
                    self.stopped_at = int(time.time() * 1000)
                status = self.status()
            if self.on_event is not None:
                try:
                    self.on_event({"type": "recording", "recording": status})
                except Exception:
                    pass

    def _open_part(self) -> None:
        self.part += 1
        suffix = "" if self.part == 1 else f"-part{self.part:03d}"
        name = f"{self._base_name}{suffix}.jsonl"
        path = self.log_dir / name
        try:
            handle = open(path, "x", encoding="utf-8", newline="\n")
        except FileExistsError as exc:
            raise RecorderError("log_conflict", f"Log file already exists: {path}", {"file": str(path)}) from exc
        except OSError as exc:
            raise RecorderError("log_open_failed", f"Could not create the log file {path}: {exc}", {"file": str(path)}) from exc

        self._file = handle
        self._file_name = name
        session = {
            "type": "session",
            "format": LOG_FORMAT,
            "version": LOG_FORMAT_VERSION,
            "recorder": RECORDER_VERSION,
            "sessionId": self.session_id,
            "part": self.part,
            "startedAt": _iso_now(self.started_at),
            "startedAtMs": self.started_at,
            "port": self._meta.get("port"),
            "baudrate": self._meta.get("baudrate"),
            "bytesize": self._meta.get("bytesize"),
            "parity": self._meta.get("parity"),
            "stopbits": self._meta.get("stopbits"),
            "protocolId": self._meta.get("protocolId"),
            "protocolName": self._meta.get("protocolName"),
            "messageName": self._meta.get("messageName"),
            "maxBytes": self.max_bytes,
        }
        line = json.dumps(session, ensure_ascii=False) + "\n"
        try:
            handle.write(line)
            handle.flush()
        except Exception as exc:
            try:
                handle.close()
            except OSError:
                pass
            self._file = None
            raise RecorderError("log_write_failed", f"Could not write the session header: {exc}", {"file": str(path)}) from exc
        self._file_bytes = len(line.encode("utf-8"))
        self.files.append({"name": name, "part": self.part, "bytes": self._file_bytes})

    def _rotate(self) -> None:
        self._close_file(reason="part_complete", incomplete=False, next_part=True)
        self._open_part()

    def _close_file(self, reason: str, incomplete: bool, next_part: bool = False) -> None:
        handle = self._file
        if handle is None:
            return
        end = {
            "type": "end",
            "sessionId": self.session_id,
            "part": self.part,
            "stoppedAt": _iso_now(int(time.time() * 1000)),
            "stoppedAtMs": int(time.time() * 1000),
            "reason": reason,
            "incomplete": bool(incomplete),
            "bytes": self.bytes,
            "chunks": self.chunks,
            "nextPart": bool(next_part),
        }
        try:
            handle.write(json.dumps(end, ensure_ascii=False) + "\n")
            handle.flush()
        except Exception:
            pass
        try:
            handle.close()
        except Exception:
            pass
        if self.files:
            self.files[-1]["bytes"] = self._file_bytes
        self._file = None
        self._file_name = None
        self._file_bytes = 0

    def _emit_error(self) -> None:
        if self.on_event is None:
            return
        try:
            self.on_event(
                {
                    "type": "recording_error",
                    "error": self.error,
                    "recording": self.status(),
                }
            )
        except Exception:
            pass

    # ------------------------------------------------------------------
    # State
    # ------------------------------------------------------------------

    def status(self) -> dict:
        with self.lock:
            return {
                "active": bool(self.active),
                "sessionId": self.session_id,
                "startedAt": self.started_at,
                "startedAtIso": _iso_now(self.started_at) if self.started_at else None,
                "stoppedAt": self.stopped_at,
                "stopReason": self.stop_reason,
                "file": self._file_name,
                "part": self.part,
                "files": [dict(item) for item in self.files],
                "bytes": self.bytes,
                "chunks": self.chunks,
                "queueSize": self.queue.qsize(),
                "queueMax": self.queue_max,
                "maxBytes": self.max_bytes,
                "logDir": str(self.log_dir),
                "error": self.error,
            }
