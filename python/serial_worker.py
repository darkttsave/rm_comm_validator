#!/usr/bin/env python3
"""Persistent serial worker for the RM communication workbench.

One process owns one serial connection at a time. It is started lazily by the
Harness Host half and speaks newline-delimited JSON over stdin/stdout:

    request : {"id": 1, "action": "open", "protocolId": "...", "port": "/dev/...", ...}
    response: {"type": "response", "id": 1, "ok": true, "data": {...}}
    event   : {"type": "frame"|"status"|"error"|"hello", ...}

The worker imports the UNMODIFIED rm_comm_validator modules from a local
checkout and reuses its SerialFramer / Decoder / Validator for every frame, so
no per-frame Python process is spawned. stdout is a JSON channel only: any
library print is redirected to stderr, and all writes are serialized.

The worker never writes to the serial device. It only opens/reads/closes.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import signal
import sys
import threading
import time
from pathlib import Path

WORKER_VERSION = "0.1.0"

# stdout is the JSON-lines channel. Keep a private handle and send library
# prints (ProtocolRegistry warnings, pyserial internals) to stderr instead.
_STDOUT = sys.stdout
sys.stdout = sys.stderr
sys.dont_write_bytecode = True

# The plugin bundles pyserial (vendor/serial, pure Python); make it importable
# before the system environment is consulted.
_VENDOR_DIR = str(Path(__file__).resolve().parents[1] / "vendor")
if Path(_VENDOR_DIR).is_dir() and _VENDOR_DIR not in sys.path:
    sys.path.insert(0, _VENDOR_DIR)

try:  # pyserial is required for the serial mode; fail loudly during startup.
    import serial
    from serial.tools import list_ports
except Exception as _serial_import_error:  # pragma: no cover - environment failure
    sys.stderr.write(
        "rmcv serial worker: pyserial is not available "
        f"({_serial_import_error}). Restore the plugin's vendor/serial directory "
        "or install pyserial.\n"
    )
    sys.stderr.flush()
    raise SystemExit(3)

try:
    _ADAPTER_DIR = str(Path(__file__).resolve().parent)
    if _ADAPTER_DIR not in sys.path:
        sys.path.insert(0, _ADAPTER_DIR)
    import adapter  # noqa: E402  (the workbench's adapter module, same directory)
    import recording  # noqa: E402  (JSONL recorder, same directory)
    import protocol_sources  # noqa: E402  (plugin-side protocol overlay)
except Exception as _adapter_import_error:  # pragma: no cover - deployment failure
    sys.stderr.write(f"rmcv serial worker: could not import adapter.py: {_adapter_import_error}\n")
    sys.stderr.flush()
    raise SystemExit(4)

PARITY_MAP = {
    "none": serial.PARITY_NONE,
    "n": serial.PARITY_NONE,
    "even": serial.PARITY_EVEN,
    "e": serial.PARITY_EVEN,
    "odd": serial.PARITY_ODD,
    "o": serial.PARITY_ODD,
    "mark": serial.PARITY_MARK,
    "space": serial.PARITY_SPACE,
}

BYTESIZE_MAP = {
    5: serial.FIVEBITS,
    6: serial.SIXBITS,
    7: serial.SEVENBITS,
    8: serial.EIGHTBITS,
}

STOPBITS_MAP = {
    1: serial.STOPBITS_ONE,
    1.5: serial.STOPBITS_ONE_POINT_FIVE,
    2: serial.STOPBITS_TWO,
}


class WorkerCommandError(Exception):
    """A command failure that becomes a structured JSON error response."""

    def __init__(self, kind: str, message: str, detail=None):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.detail = detail or {}


class SerialWorker:
    def __init__(self, repo: Path):
        self.repo = Path(repo)
        self.lock = threading.RLock()
        self.write_lock = threading.Lock()
        self.stop_event = threading.Event()
        self.reader = None
        self.seq = 0
        self.serial_port = None
        self.port = None
        self.baudrate = None
        self.protocol_id = None
        self.protocol_name = None
        self.message_name = None
        self.framer = None
        self.decoder = None
        self.validator = None
        self.message_def = None
        self.protocol_info = None
        self.bytes_received = 0
        self.frames_received = 0
        self.error_count = 0
        self.opened_at = None
        self.last_error = None
        self.engine_error = None
        self.api = None
        self.recorder = recording.Recorder(on_event=self._on_recorder_event)
        self._last_record_status_emit = 0.0
        self.repo_info = adapter._engine_meta(self.repo) if self.repo.is_dir() else None
        if not self.repo.is_dir():
            self.engine_error = {
                "kind": "repo_unavailable",
                "message": f"rm_comm_validator checkout not found at {self.repo}.",
                "detail": {"repoPath": str(self.repo)},
            }
        else:
            repo_error = adapter._repo_error(self.repo)
            if repo_error is not None:
                self.engine_error = repo_error
            else:
                try:
                    self.api = adapter._import_repo(self.repo)
                except Exception as exc:  # pragma: no cover - environment failure
                    self.engine_error = {
                        "kind": "repo_import_failed",
                        "message": f"Could not import rm_comm_validator modules: {exc}",
                        "detail": {},
                    }

    # ------------------------------------------------------------------
    # JSON channel
    # ------------------------------------------------------------------

    def _write(self, message: dict) -> bool:
        line = json.dumps(message, ensure_ascii=False, allow_nan=False)
        try:
            with self.write_lock:
                _STDOUT.write(line + "\n")
                _STDOUT.flush()
            return True
        except (BrokenPipeError, OSError, ValueError):
            self.stop_event.set()
            return False

    def _respond(self, request_id, ok: bool, data=None, error=None) -> None:
        message = {"type": "response", "id": request_id, "ok": ok}
        if ok:
            message["data"] = data
        else:
            message["error"] = error
        self._write(message)

    def _emit_status(self) -> None:
        self._write({"type": "status", "status": self.status()})

    def _emit_error(self, kind: str, message: str, detail=None) -> None:
        self._write({"type": "error", "error": {"kind": kind, "message": message, "detail": detail or {}}})

    # ------------------------------------------------------------------
    # Status
    # ------------------------------------------------------------------

    def worker_info(self) -> dict:
        return {
            "version": WORKER_VERSION,
            "python": platform.python_version(),
            "pyserial": getattr(serial, "VERSION", "unknown"),
            "platform": sys.platform,
            "repoPath": str(self.repo),
            "repoExists": self.repo.is_dir(),
            "repoError": self.engine_error,
            "git": (self.repo_info or {}).get("git"),
        }

    def status(self) -> dict:
        with self.lock:
            last_error = self.last_error
            if self.engine_error is not None and last_error is None:
                last_error = self.engine_error
            return {
                "connected": bool(self.serial_port is not None and self.serial_port.is_open),
                "port": self.port,
                "baudrate": self.baudrate,
                "protocolId": self.protocol_id,
                "protocolName": self.protocol_name,
                "messageName": self.message_name,
                "bytesReceived": self.bytes_received,
                "framesReceived": self.frames_received,
                "errorCount": self.error_count,
                "openedAt": self.opened_at,
                "lastError": last_error,
                "recording": self.recorder.status(),
                "worker": self.worker_info(),
            }

    # ------------------------------------------------------------------
    # Port enumeration
    # ------------------------------------------------------------------

    def list_ports(self) -> dict:
        ports = []
        try:
            infos = list(list_ports.comports())
        except Exception as exc:  # pragma: no cover - platform enumeration failure
            raise WorkerCommandError(
                "port_enumeration_failed",
                f"Could not enumerate serial ports: {exc}",
                {"platform": sys.platform},
            ) from exc
        for info in infos:
            ports.append(
                {
                    "device": info.device,
                    "name": getattr(info, "name", None),
                    "description": info.description or "",
                    "hwid": info.hwid or "",
                    "vid": info.vid,
                    "pid": info.pid,
                    "manufacturer": getattr(info, "manufacturer", None),
                    "product": getattr(info, "product", None),
                    "serialNumber": getattr(info, "serial_number", None),
                    "interface": getattr(info, "interface", None),
                }
            )
        ports.sort(key=lambda item: item["device"])
        return {"ports": ports, "platform": sys.platform}

    # ------------------------------------------------------------------
    # Protocol preparation
    # ------------------------------------------------------------------

    def _resolve_serial_protocol(self, protocol_id: str, message_name):
        if not isinstance(protocol_id, str) or not protocol_id.strip():
            raise WorkerCommandError("bad_request", "protocolId is required.")
        if self.api is None:
            raise WorkerCommandError(
                "repo_unavailable",
                "The rm_comm_validator checkout could not be imported.",
                self.engine_error or {"repoPath": str(self.repo)},
            )

        entry = protocol_sources.find(self.api, self.repo, protocol_id.strip())
        if entry is None:
            raise WorkerCommandError(
                "protocol_not_found",
                f"Unknown protocol id: {protocol_id}",
                {"known": protocol_sources.known_ids(self.api, self.repo)},
            )
        protocol = self.api["Protocol"](entry["path"])
        transport = protocol.transport
        if transport.type != "serial":
            raise WorkerCommandError(
                "unsupported_protocol",
                f"Protocol {protocol_id} uses transport {transport.type!r}; serial mode needs a serial protocol.",
                {"protocolId": protocol_id, "transport": transport.type},
            )
        if not transport.header:
            raise WorkerCommandError(
                "missing_header",
                f"Protocol {protocol_id} does not define transport.header, so fixed frames cannot be extracted.",
                {"protocolId": protocol_id},
            )

        candidates = [message for message in protocol.messages if message.frame_length is not None]
        if not candidates:
            raise WorkerCommandError("unsupported_protocol", f"Protocol {protocol_id} has no framed serial message.")
        selected = None
        if isinstance(message_name, str) and message_name.strip():
            selected = protocol.get_message_by_name(message_name.strip())
            if selected is None:
                raise WorkerCommandError(
                    "unknown_message",
                    f"Unknown serial message: {message_name}",
                    {"known": [message.name for message in protocol.messages]},
                )
        else:
            rx = [message for message in candidates if message.direction == "rx"]
            selected = rx[0] if rx else candidates[0]
        if selected.frame_length is None:
            raise WorkerCommandError("unsupported_protocol", f"Message {selected.name} is not a framed serial message.")

        baudrate = getattr(transport, "baudrate", None)
        return {
            "entry": entry,
            "protocol": protocol,
            "transport": transport,
            "message": selected,
            "default_baudrate": baudrate,
        }

    def open(self, request: dict) -> dict:
        try:
            self.recorder.stop("reopen")
        except Exception:
            pass
        protocol_id = request.get("protocolId")
        message_name = request.get("messageName")
        resolved = self._resolve_serial_protocol(protocol_id, message_name)

        port = request.get("port")
        if not isinstance(port, str) or not port.strip():
            raise WorkerCommandError("bad_request", "port is required.")
        port = port.strip()
        if "\x00" in port or "\n" in port or "\r" in port:
            raise WorkerCommandError("bad_request", "port contains invalid characters.")
        if len(port) > 1024:
            raise WorkerCommandError("bad_request", "port path is too long.")

        requested_baud = request.get("baudrate")
        if requested_baud is None:
            requested_baud = resolved["default_baudrate"]
            baud_source = "protocol"
            if requested_baud is None:
                raise WorkerCommandError(
                    "missing_baudrate",
                    "The protocol does not define a baudrate; provide one explicitly.",
                    {"protocolId": protocol_id},
                )
        else:
            baud_source = "request"
        try:
            baudrate = int(requested_baud)
        except (TypeError, ValueError):
            raise WorkerCommandError("bad_request", f"baudrate must be an integer, got {requested_baud!r}.")
        if baudrate < 1 or baudrate > 4_000_000:
            raise WorkerCommandError("bad_request", f"baudrate out of range: {baudrate}.")

        transport = resolved["transport"]
        bytesize = BYTESIZE_MAP.get(getattr(transport, "bytesize", 8) or 8, serial.EIGHTBITS)
        parity = PARITY_MAP.get(str(getattr(transport, "parity", "none") or "none").lower(), serial.PARITY_NONE)
        stopbits = STOPBITS_MAP.get(getattr(transport, "stopbits", 1) or 1, serial.STOPBITS_ONE)
        timeout_ms = getattr(transport, "timeout_ms", None) or 50
        read_timeout = max(0.02, min(0.2, float(timeout_ms) / 1000.0))

        with self.lock:
            if self.serial_port is not None:
                raise WorkerCommandError(
                    "already_open",
                    f"A serial port is already open ({self.port}). Close it before opening another.",
                    {"port": self.port},
                )

        try:
            try:
                serial_port = serial.Serial(
                    port=port,
                    baudrate=baudrate,
                    bytesize=bytesize,
                    parity=parity,
                    stopbits=stopbits,
                    timeout=read_timeout,
                    write_timeout=0,
                    xonxoff=False,
                    rtscts=False,
                    dsrdtr=False,
                    exclusive=True,
                )
            except TypeError:
                # Older pyserial builds do not accept exclusive=.
                serial_port = serial.Serial(
                    port=port,
                    baudrate=baudrate,
                    bytesize=bytesize,
                    parity=parity,
                    stopbits=stopbits,
                    timeout=read_timeout,
                    write_timeout=0,
                )
        except (serial.SerialException, OSError, ValueError) as exc:
            error = self._classify_open_error(exc, port)
            with self.lock:
                self.error_count += 1
                self.last_error = error
            raise WorkerCommandError(error["kind"], error["message"], error["detail"]) from exc

        message = resolved["message"]
        protocol = resolved["protocol"]
        try:
            decoder = self.api["Decoder"](protocol)
            validator = self.api["Validator"](protocol)

            # Strict framing for protocols that opt in (transport.frame_validation):
            # a candidate frame must satisfy every declared validation before it
            # is delivered; rejected candidates trigger byte-wise resync.
            frame_validator = None
            if bool(getattr(transport, "frame_validation", False)):
                message_name = message.name

                def candidate_is_valid(
                    candidate,
                    _decoder=decoder,
                    _validator=validator,
                    _name=message_name,
                ):
                    try:
                        decoded_candidate = _decoder.decode_message(_name, candidate)
                        if decoded_candidate is None:
                            return False
                        return all(
                            result.passed
                            for result in _validator.validate(decoded_candidate)
                        )
                    except Exception:
                        return False

                frame_validator = candidate_is_valid

            framer = self.api["SerialFramer"](
                header=transport.header,
                frame_length=message.frame_length,
                frame_validator=frame_validator,
            )
        except Exception as exc:
            try:
                serial_port.close()
            except Exception:
                pass
            raise WorkerCommandError("protocol_error", f"Could not prepare the protocol pipeline: {exc}") from exc

        with self.lock:
            self.serial_port = serial_port
            self.port = port
            self.baudrate = baudrate
            self.protocol_id = resolved["entry"]["id"]
            self.protocol_name = resolved["entry"]["name"]
            self.message_name = message.name
            self.message_def = message
            self.framer = framer
            self.decoder = decoder
            self.validator = validator
            self.protocol_info = {
                "id": resolved["entry"]["id"],
                "name": resolved["entry"]["name"],
                "transport": "serial",
                "file": f"protocols/{Path(resolved['entry']['path']).name}",
                "messageName": message.name,
                "description": message.description or "",
                "expectedLength": message.frame_length,
                "headerHex": " ".join(f"{byte:02X}" for byte in transport.header),
                "baudrate": baudrate,
                "bytesize": getattr(transport, "bytesize", 8) or 8,
                "parity": str(getattr(transport, "parity", "none") or "none"),
                "stopbits": getattr(transport, "stopbits", 1) or 1,
                "port": port,
            }
            self.bytes_received = 0
            self.frames_received = 0
            self.error_count = 0
            self.opened_at = int(time.time() * 1000)
            self.last_error = None
            self.stop_event = threading.Event()
            self.reader = threading.Thread(target=self._reader_loop, name="rmcv-serial-reader", daemon=True)
            self.reader.start()

        status = self.status()
        self._write(
            {
                "type": "status",
                "status": status,
                "note": {"baudrateSource": baud_source},
            }
        )
        return status

    @staticmethod
    def _classify_open_error(exc: Exception, port: str) -> dict:
        text = str(exc)
        lowered = text.lower()
        kind = "serial_open_failed"
        if isinstance(exc, FileNotFoundError) or "no such file" in lowered or "could not open port" in lowered and "not found" in lowered:
            kind = "port_not_found"
        elif "permission" in lowered or "access is denied" in lowered or "errno 13" in lowered:
            kind = "permission_denied"
        elif "busy" in lowered or "exclusive" in lowered or "errno 16" in lowered or "device or resource busy" in lowered:
            kind = "port_busy"
        return {
            "kind": kind,
            "message": f"Could not open serial port {port!r}: {text}",
            "detail": {"port": port, "exception": type(exc).__name__, "reason": text},
        }

    # ------------------------------------------------------------------
    # Reader thread
    # ------------------------------------------------------------------

    def _reader_loop(self) -> None:
        with self.lock:
            serial_port = self.serial_port
            framer = self.framer
        if serial_port is None or framer is None:
            return
        while not self.stop_event.is_set():
            # Periodic status while recording keeps the UI byte counter live
            # even when the link is temporarily idle between chunks.
            self._maybe_emit_recording_status()
            try:
                waiting = serial_port.in_waiting or 0
            except Exception:
                waiting = 0
            try:
                data = serial_port.read(waiting or 1)
                timestamp_ms = int(time.time() * 1000)
            except Exception as exc:
                # close() intentionally interrupts the blocking read; any
                # closed-port artefact after stop was requested is not an error.
                if self.stop_event.is_set():
                    break
                self._handle_read_error(exc)
                return
            if not data:
                continue
            # Record the raw RX chunk BEFORE SerialFramer discards noise.
            # Recording therefore does not depend on the protocol being correct.
            self.recorder.record(data, timestamp_ms)
            with self.lock:
                self.bytes_received += len(data)
            try:
                frames = framer.feed(data)
            except Exception as exc:  # pragma: no cover - defensive
                self._handle_read_error(exc)
                return
            for frame in frames:
                if not self._process_frame(frame):
                    return

    def _handle_read_error(self, exc: Exception) -> None:
        try:
            self.recorder.stop("serial_disconnected")
        except Exception:
            pass
        error = {
            "kind": "serial_disconnected",
            "message": f"Serial connection lost: {exc}",
            "detail": {"port": self.port, "exception": type(exc).__name__, "reason": str(exc)},
        }
        serial_port = None
        with self.lock:
            serial_port = self.serial_port
            self.serial_port = None
            self.error_count += 1
            self.last_error = error
            self.reader = None
            self.stop_event.set()
        if serial_port is not None:
            try:
                serial_port.close()
            except Exception:
                pass
        self._emit_error(error["kind"], error["message"], error["detail"])
        self._emit_status()

    def _process_frame(self, frame: bytes) -> bool:
        with self.lock:
            self.seq += 1
            seq = self.seq
            decoder = self.decoder
            validator = self.validator
            message_def = self.message_def
            protocol_info = self.protocol_info
            self.frames_received += 1
        timestamp = int(time.time() * 1000)
        record = {
            "seq": seq,
            "ts": timestamp,
            "status": None,
            "error": None,
            "frame": {
                "hex": " ".join(f"{byte:02X}" for byte in frame),
                "byteLength": len(frame),
                "leadingBytes": 0,
                "frameCount": 1,
                "extraFrames": [],
                "trailingBytes": 0,
            },
            "protocol": dict(protocol_info) if protocol_info else {},
            "fields": [],
            "checks": [],
        }
        try:
            decoded = decoder.decode_message(self.message_name, frame)
            validation = validator.validate(decoded)
            record["fields"] = adapter.marshal_fields(decoded, message_def, frame)
            record["checks"] = adapter.marshal_checks(validation)
            record["status"] = adapter.classify_checks(record["checks"])
        except Exception as exc:  # pragma: no cover - protocol definition mismatch
            record["status"] = "unsupported"
            record["error"] = {
                "kind": "decode_failed",
                "message": f"Decoder/validator raised on a produced frame: {exc}",
                "detail": {"messageName": self.message_name},
            }
        return self._write({"type": "frame", "frame": record})

    # ------------------------------------------------------------------
    # Commands
    # ------------------------------------------------------------------

    def close(self) -> dict:
        with self.lock:
            serial_port = self.serial_port
            reader = self.reader
            self.serial_port = None
            self.reader = None
            self.stop_event.set()
        try:
            self.recorder.stop("closed")
        except Exception:
            pass
        if serial_port is not None:
            try:
                serial_port.cancel_read()
            except Exception:
                pass
            try:
                serial_port.close()
            except Exception:
                pass
        if reader is not None and reader is not threading.current_thread():
            reader.join(timeout=2.0)
        status = self.status()
        self._emit_status()
        return status

    def shutdown(self) -> None:
        try:
            self.recorder.stop("shutdown")
        except Exception:
            pass
        try:
            self.close()
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Recording
    # ------------------------------------------------------------------

    def _maybe_emit_recording_status(self) -> None:
        """Push the growing byte/chunk counters while a recording is active."""
        if not self.recorder.active:
            return
        now = time.time()
        if now - self._last_record_status_emit >= 0.5:
            self._last_record_status_emit = now
            self._emit_status()

    def _recording_meta(self) -> dict:
        with self.lock:
            transport = None
            return {
                "port": self.port,
                "baudrate": self.baudrate,
                "protocolId": self.protocol_id,
                "protocolName": self.protocol_name,
                "messageName": self.message_name,
                "bytesize": (self.protocol_info or {}).get("bytesize"),
                "parity": (self.protocol_info or {}).get("parity"),
                "stopbits": (self.protocol_info or {}).get("stopbits"),
            }

    def start_recording(self) -> dict:
        with self.lock:
            if self.serial_port is None:
                raise WorkerCommandError(
                    "not_connected",
                    "Connect a serial port before starting a recording.",
                    {"connected": False},
                )
        try:
            self.recorder.start(self._recording_meta())
        except recording.RecorderError as exc:
            raise WorkerCommandError(exc.kind, exc.message, exc.detail) from exc
        status = self.status()
        self._emit_status()
        return status

    def stop_recording(self) -> dict:
        try:
            self.recorder.stop("user")
        except Exception as exc:  # pragma: no cover - defensive
            raise WorkerCommandError("record_stop_failed", f"Could not stop the recording: {exc}") from exc
        status = self.status()
        self._emit_status()
        return status

    def _on_recorder_event(self, event: dict) -> None:
        if event.get("type") == "recording_error":
            error = event.get("error") or {}
            self._emit_error(
                error.get("kind", "log_write_failed"),
                error.get("message", "Recording failed."),
                error.get("detail"),
            )
        self._emit_status()

    # ------------------------------------------------------------------
    # Main loop
    # ------------------------------------------------------------------

    def handle(self, request: dict):
        action = request.get("action")
        if action == "ping":
            return {"ok": True, "data": {"worker": self.worker_info()}}
        if action == "list_ports":
            return {"ok": True, "data": self.list_ports()}
        if action == "status":
            return {"ok": True, "data": self.status()}
        if action == "open":
            return {"ok": True, "data": self.open(request)}
        if action == "close":
            return {"ok": True, "data": self.close()}
        if action == "record_start":
            return {"ok": True, "data": self.start_recording()}
        if action == "record_stop":
            return {"ok": True, "data": self.stop_recording()}
        if action == "shutdown":
            return {"ok": True, "data": {"shuttingDown": True}}
        raise WorkerCommandError("unknown_action", f"Unknown serial action: {action!r}")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="rm_comm_validator persistent serial worker")
    parser.add_argument("--repo", required=True, help="Path to an rm_comm_validator checkout")
    args = parser.parse_args(argv)

    worker = SerialWorker(Path(args.repo))

    def handle_signal(signum, _frame):
        worker.stop_event.set()
        try:
            worker.shutdown()
        finally:
            os._exit(0)

    for name in ("SIGTERM", "SIGINT"):
        if hasattr(signal, name):
            try:
                signal.signal(getattr(signal, name), handle_signal)
            except (ValueError, OSError):
                pass

    worker._write(
        {
            "type": "hello",
            "data": {
                "worker": worker.worker_info(),
                "protocols": ["serial open/close/status/list_ports"],
            },
        }
    )

    try:
        for line in sys.stdin:
            raw = line.strip()
            if raw == "":
                continue
            request_id = None
            try:
                request = json.loads(raw)
                if not isinstance(request, dict):
                    raise ValueError("request must be a JSON object")
                request_id = request.get("id")
                result = worker.handle(request)
                worker._respond(request_id, True, data=result["data"])
                if request.get("action") == "shutdown":
                    break
            except WorkerCommandError as exc:
                worker._respond(
                    request_id,
                    False,
                    error={"kind": exc.kind, "message": exc.message, "detail": exc.detail},
                )
            except Exception as exc:  # pragma: no cover - defensive
                worker._respond(
                    request_id,
                    False,
                    error={"kind": "worker_error", "message": f"{type(exc).__name__}: {exc}", "detail": {}},
                )
    finally:
        worker.shutdown()
        try:
            _STDOUT.flush()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
