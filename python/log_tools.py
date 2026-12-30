#!/usr/bin/env python3
"""Read, list and replay JSONL serial logs produced by recording.py.

Replay is deliberately stateless between pages: each request supplies a byte
offset into the JSONL file plus a small parser state (the SerialFramer buffer
and counters), and returns the next page of frames with a new state. This keeps
memory bounded for large logs while still reassembling frames that span chunk
boundaries.

Replay re-parses RAW RX chunks with the protocol selected by the user now, so a
log recorded under a wrong protocol can be replayed with the correct one.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

import recording
import protocol_sources

MAX_LOG_BYTES = 512 * 1024 * 1024
MAX_PAGE_CHUNKS = 500
DEFAULT_PAGE_CHUNKS = 100
MAX_PAGE_FRAMES = 1000
MAX_BUFFER_HEX = 64 * 1024
LIST_LIMIT = 200
_LOG_NAME_RE = re.compile(recording.LOG_FILE_PATTERN)


class LogError(Exception):
    def __init__(self, kind: str, message: str, detail=None):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.detail = detail or {}


def _log_dir(log_dir=None) -> Path:
    return recording.resolve_log_dir(log_dir)


def _safe_path(directory: Path, name) -> Path:
    if not isinstance(name, str) or not _LOG_NAME_RE.match(name):
        raise LogError("bad_log_name", "Invalid log file name.", {"name": name})
    path = (directory / name).resolve()
    directory_resolved = directory.resolve()
    if directory_resolved not in path.parents:
        raise LogError("bad_log_name", "Log file path escapes the log directory.", {"name": name})
    if not path.is_file():
        raise LogError("log_not_found", f"Log file not found: {name}", {"name": name})
    size = path.stat().st_size
    if size > MAX_LOG_BYTES:
        raise LogError("log_too_large", f"Log file is too large to open ({size} bytes).", {"size": size, "maxBytes": MAX_LOG_BYTES})
    return path


def _read_last_nonempty_line(path: Path, max_tail: int = 64 * 1024):
    size = path.stat().st_size
    with open(path, "rb") as handle:
        start = max(0, size - max_tail)
        handle.seek(start)
        data = handle.read()
    lines = [line for line in data.splitlines() if line.strip()]
    if not lines:
        return None
    return lines[-1]


def _read_first_line(path: Path):
    with open(path, "rb") as handle:
        return handle.readline()


def _parse_json_line(raw: bytes, where: str):
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise LogError("corrupt_log", f"Invalid JSON line in {where}: {exc}", {"line": where}) from exc
    if not isinstance(value, dict):
        raise LogError("corrupt_log", f"Log line in {where} is not a JSON object.", {"line": where})
    return value


def list_logs(log_dir=None, repo=None) -> dict:
    directory = _log_dir(log_dir)
    if not directory.exists():
        return {"ok": True, "logDir": str(directory), "logs": []}
    try:
        paths = [path for path in directory.glob("rmcv-*.jsonl") if path.is_file()]
    except OSError as exc:
        raise LogError("log_list_failed", f"Could not list the log directory: {exc}", {"logDir": str(directory)}) from exc
    paths.sort(key=lambda item: item.stat().st_mtime, reverse=True)
    logs = []
    for path in paths[:LIST_LIMIT]:
        try:
            first = _read_first_line(path)
            session = _parse_json_line(first, path.name) if first.strip() else {}
            if session.get("type") != "session":
                raise LogError("corrupt_log", "Log does not start with a session line.", {"name": path.name})
            last = _read_last_nonempty_line(path)
            end = None
            if last is not None and last.strip():
                candidate = _parse_json_line(last, path.name)
                if candidate.get("type") == "end":
                    end = candidate
            stat = path.stat()
            logs.append(
                {
                    "name": path.name,
                    "size": stat.st_size,
                    "mtime": int(stat.st_mtime * 1000),
                    "session": session,
                    "end": end,
                    "complete": end is not None and not end.get("incomplete", False),
                }
            )
        except LogError as exc:
            logs.append(
                {
                    "name": path.name,
                    "size": path.stat().st_size,
                    "mtime": int(path.stat().st_mtime * 1000),
                    "error": {"kind": exc.kind, "message": exc.message, "detail": exc.detail},
                    "session": None,
                    "end": None,
                    "complete": False,
                }
            )
    return {"ok": True, "logDir": str(directory), "logs": logs, "total": len(logs)}


def _read_session(path: Path) -> dict:
    first = _read_first_line(path)
    session = _parse_json_line(first, path.name) if first.strip() else {}
    if session.get("type") != "session" or session.get("format") != recording.LOG_FORMAT:
        raise LogError("unsupported_log", "Not an rmcv serial log file.", {"name": path.name})
    if int(session.get("version", 0)) != recording.LOG_FORMAT_VERSION:
        raise LogError(
            "unsupported_log_version",
            f"Unsupported log format version: {session.get('version')}",
            {"version": session.get("version"), "supported": recording.LOG_FORMAT_VERSION},
        )
    return session


def _resolve_replay_protocol(repo: Path, protocol_id, message_name):
    import adapter

    if not isinstance(protocol_id, str) or not protocol_id.strip():
        raise LogError("bad_request", "protocolId is required for replay.")
    if not repo.is_dir():
        raise LogError("repo_unavailable", f"rm_comm_validator checkout not found at {repo}.", {"repoPath": str(repo)})
    try:
        api = adapter._import_repo(repo)
    except Exception as exc:  # pragma: no cover - environment failure
        raise LogError("repo_import_failed", f"Could not import rm_comm_validator modules: {exc}") from exc

    entry = protocol_sources.find(api, repo, protocol_id.strip())
    if entry is None:
        raise LogError("protocol_not_found", f"Unknown protocol id: {protocol_id}", {"known": protocol_sources.known_ids(api, repo)})
    protocol = api["Protocol"](entry["path"])
    transport = protocol.transport
    if transport.type != "serial":
        raise LogError(
            "unsupported_protocol",
            f"Protocol {protocol_id} is not a serial protocol.",
            {"protocolId": protocol_id, "transport": transport.type},
        )
    if not transport.header:
        raise LogError("missing_header", f"Protocol {protocol_id} does not define transport.header.")
    framed = [message for message in protocol.messages if message.frame_length is not None]
    if not framed:
        raise LogError("unsupported_protocol", f"Protocol {protocol_id} has no framed serial message.")
    selected = None
    if isinstance(message_name, str) and message_name.strip():
        selected = protocol.get_message_by_name(message_name.strip())
        if selected is None:
            raise LogError("unknown_message", f"Unknown serial message: {message_name}")
    else:
        rx = [message for message in framed if message.direction == "rx"]
        selected = rx[0] if rx else framed[0]
    if selected.frame_length is None:
        raise LogError("unsupported_protocol", f"Message {selected.name} is not a framed serial message.")
    return {
        "api": api,
        "entry": entry,
        "protocol": protocol,
        "message": selected,
        "header": transport.header,
        "baudrate": getattr(transport, "baudrate", None),
    }


def _normalize_state(raw, frame_length: int) -> dict:
    state = raw if isinstance(raw, dict) else {}

    def number(name, default=0, limit=None):
        try:
            value = int(state.get(name, default))
        except (TypeError, ValueError):
            value = default
        value = max(0, value)
        if limit is not None:
            value = min(value, limit)
        return value

    buffer_hex = state.get("bufferHex")
    buffer = b""
    if isinstance(buffer_hex, str) and buffer_hex.strip():
        compact = buffer_hex.replace(" ", "")
        if not re.fullmatch(r"[0-9A-Fa-f]*", compact) or len(compact) > MAX_BUFFER_HEX:
            raise LogError("bad_replay_state", "Invalid framer buffer state.")
        try:
            buffer = bytes.fromhex(compact)
        except ValueError as exc:
            raise LogError("bad_replay_state", "Invalid framer buffer state.") from exc
        if len(buffer) >= frame_length:
            raise LogError("bad_replay_state", "Framer buffer is longer than a frame.")
    return {
        "buffer": buffer,
        "frameSeq": number("frameSeq"),
        "rxBytes": number("rxBytes"),
        "rxChunks": number("rxChunks"),
        "frames": number("frames"),
        "passed": number("passed"),
        "failed": number("failed"),
    }


def replay_page(repo: Path, request: dict, log_dir=None) -> dict:
    """Return one bounded page of re-parsed frames from a log file."""
    import adapter

    directory = _log_dir(log_dir)
    name = request.get("file")
    path = _safe_path(directory, name)
    session = _read_session(path)
    protocol_id = request.get("protocolId") or session.get("protocolId")
    resolved = _resolve_replay_protocol(repo, protocol_id, request.get("messageName"))
    message = resolved["message"]
    protocol = resolved["protocol"]
    transport = resolved["header"]

    try:
        offset = int(request.get("offset") or 0)
    except (TypeError, ValueError) as exc:
        raise LogError("bad_request", "offset must be an integer.") from exc
    offset = max(0, offset)
    try:
        max_chunks = int(request.get("maxChunks") or DEFAULT_PAGE_CHUNKS)
    except (TypeError, ValueError):
        max_chunks = DEFAULT_PAGE_CHUNKS
    max_chunks = max(1, min(MAX_PAGE_CHUNKS, max_chunks))

    state = _normalize_state(request.get("state"), message.frame_length)
    api = resolved["api"]
    decoder = api["Decoder"](protocol)
    validator = api["Validator"](protocol)

    # Replayed protocols can opt into strict framing too; a recorded byte stream
    # may contain noise, so rejected candidates must resync the framer state.
    frame_validator = None
    if bool(getattr(protocol.transport, "frame_validation", False)):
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

    framer = api["SerialFramer"](
        header=resolved["header"],
        frame_length=message.frame_length,
        frame_validator=frame_validator,
    )
    framer.buffer = bytearray(state["buffer"])

    protocol_info = {
        "id": resolved["entry"]["id"],
        "name": resolved["entry"]["name"],
        "transport": "serial",
        "file": f"protocols/{Path(resolved['entry']['path']).name}",
        "messageName": message.name,
        "description": message.description or "",
        "expectedLength": message.frame_length,
        "headerHex": " ".join(f"{byte:02X}" for byte in transport),
        "baudrate": resolved["baudrate"],
        "logFile": path.name,
    }

    frames = []
    processed = 0
    next_offset = offset
    done = False
    end_event = None
    last_ts = None
    frames_page_limit = MAX_PAGE_FRAMES
    with open(path, "rb") as handle:
        if offset > 0:
            handle.seek(min(offset, path.stat().st_size))
        while processed < max_chunks:
            line = handle.readline()
            if not line:
                done = True
                break
            next_offset = handle.tell()
            event = _parse_json_line(line, path.name)
            kind = event.get("type")
            if kind == "end":
                end_event = event
                continue
            if kind != "rx":
                continue
            chunk_hex = event.get("hex")
            if not isinstance(chunk_hex, str):
                raise LogError("corrupt_log", "RX event without a hex payload.", {"name": path.name})
            try:
                chunk = bytes.fromhex(chunk_hex.replace(" ", ""))
            except ValueError as exc:
                raise LogError("corrupt_log", f"Invalid hex in RX event: {exc}", {"name": path.name}) from exc
            timestamp = event.get("ts")
            try:
                timestamp = int(timestamp)
            except (TypeError, ValueError):
                timestamp = None
            last_ts = timestamp
            state["rxChunks"] += 1
            state["rxBytes"] += len(chunk)
            processed += 1
            for frame in framer.feed(chunk):
                state["frameSeq"] += 1
                state["frames"] += 1
                record = {
                    "seq": state["frameSeq"],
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
                    "protocol": dict(protocol_info),
                    "fields": [],
                    "checks": [],
                }
                try:
                    decoded = decoder.decode_message(message.name, frame)
                    validation = validator.validate(decoded)
                    record["fields"] = adapter.marshal_fields(decoded, message, frame)
                    record["checks"] = adapter.marshal_checks(validation)
                    record["status"] = adapter.classify_checks(record["checks"])
                except Exception as exc:  # pragma: no cover - protocol mismatch
                    record["status"] = "unsupported"
                    record["error"] = {"kind": "decode_failed", "message": str(exc), "detail": {}}
                if record["status"] == "ok":
                    state["passed"] += 1
                else:
                    state["failed"] += 1
                frames.append(record)
            if len(frames) >= frames_page_limit:
                break

    new_state = {
        "bufferHex": bytes(framer.buffer).hex().upper(),
        "frameSeq": state["frameSeq"],
        "rxBytes": state["rxBytes"],
        "rxChunks": state["rxChunks"],
        "frames": state["frames"],
        "passed": state["passed"],
        "failed": state["failed"],
    }
    return {
        "ok": True,
        "log": {
            "name": path.name,
            "size": path.stat().st_size,
            "session": session,
            "end": end_event,
            "complete": bool(end_event is not None and not end_event.get("incomplete", False)),
        },
        "protocol": protocol_info,
        "frames": frames,
        "nextOffset": next_offset,
        "done": done,
        "state": new_state,
        "stats": {
            "rxBytes": state["rxBytes"],
            "rxChunks": state["rxChunks"],
            "frames": state["frames"],
            "passed": state["passed"],
            "failed": state["failed"],
            "residualBufferBytes": len(framer.buffer),
        },
    }
