#!/usr/bin/env python3
"""rm_comm_validator workbench adapter.

This process is the only place that touches protocol code. It imports the
UNMODIFIED files of a local ``rm_comm_validator`` checkout:

    protocols/*.yaml  (protocol definitions, not code, but still read in place)
    protocol.py       Protocol / Message / Field loader
    protocol_registry.py  ProtocolRegistry
    decoder.py        Decoder (struct-based field decoding)
    validator.py      Validator (enum / range / quaternion / CRC / semantic rules)
    crc_algorithms.py tongji_crc16 (imported by validator.py)
    serial_framer.py  SerialFramer (header + fixed-length frame extraction)

It never writes to the checkout and never re-implements protocol parsing. The
only adapter code is JSON marshalling, frame-envelope status classification,
and presentation formatting of the values returned by Decoder.

Wire protocol: one JSON request on stdin, one JSON response on stdout.
STDOUT MUST STAY PURE JSON; diagnostics go to stderr.
"""

from __future__ import annotations

import argparse
import json
import math
import platform
import re
import struct
import subprocess
import sys
from pathlib import Path

ADAPTER_VERSION = "0.1.0"

# The checkout is read-only: do not create __pycache__ inside it on import.
sys.dont_write_bytecode = True

_PLUGIN_PY_DIR = str(Path(__file__).resolve().parent)
if _PLUGIN_PY_DIR not in sys.path:
    sys.path.insert(0, _PLUGIN_PY_DIR)
# Bundled pure-Python dependencies (PyYAML, pyserial) and the read-only
# rm_comm_validator runtime snapshot; see vendor/README.md.
_VENDOR_DIR = str(Path(__file__).resolve().parents[1] / "vendor")
if Path(_VENDOR_DIR).is_dir() and _VENDOR_DIR not in sys.path:
    sys.path.insert(0, _VENDOR_DIR)
import protocol_sources  # noqa: E402  (plugin-side protocol overlay)

# Field type -> struct format character / size, mirroring decoder.py's mapping.
TYPE_MAP = {
    "uint8": ("B", 1),
    "int8": ("b", 1),
    "uint16": ("H", 2),
    "int16": ("h", 2),
    "uint32": ("I", 4),
    "int32": ("i", 4),
    "float32": ("f", 4),
}

CHECK_CATEGORY = {
    "FRAME_LENGTH": "frame",
    "CAN_ID": "frame",
    "DLC": "frame",
}


def _error(kind: str, message: str, detail=None) -> dict:
    return {"kind": kind, "message": message, "detail": detail or {}}


def _hex_upper(data: bytes) -> str:
    return " ".join(f"{byte:02X}" for byte in data)


def _finite(value):
    """JSON cannot carry NaN/Infinity. Keep the field present, drop the number."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def _float_display(value: float) -> str:
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Inf" if value > 0 else "-Inf"
    return f"{value:.6g}"


def _git_info(repo: Path) -> dict:
    """Best-effort read-only git metadata, used to prove which revision was used."""
    info = {"commit": None, "commitShort": None, "subject": None, "clean": None}
    try:
        head = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if head.returncode == 0:
            info["commit"] = head.stdout.strip()
            info["commitShort"] = info["commit"][:7]
        subject = subprocess.run(
            ["git", "-C", str(repo), "log", "-1", "--format=%s"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if subject.returncode == 0:
            info["subject"] = subject.stdout.strip()
        status = subprocess.run(
            ["git", "-C", str(repo), "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if status.returncode == 0:
            info["clean"] = status.stdout.strip() == ""
    except (OSError, subprocess.SubprocessError):
        pass
    return info


def _import_repo(repo: Path):
    """Import the checkout's own modules; return a namespace-ish dict."""
    repo_str = str(repo)
    if repo_str in sys.path:
        sys.path.remove(repo_str)
    sys.path.insert(0, repo_str)
    # Imported lazily so a missing checkout produces a JSON error, not an import crash.
    from protocol import Protocol  # type: ignore  # noqa: E402
    from protocol_registry import ProtocolRegistry  # type: ignore  # noqa: E402
    from decoder import Decoder  # type: ignore  # noqa: E402
    from validator import Validator  # type: ignore  # noqa: E402
    from serial_framer import SerialFramer  # type: ignore  # noqa: E402

    return {
        "Protocol": Protocol,
        "ProtocolRegistry": ProtocolRegistry,
        "Decoder": Decoder,
        "Validator": Validator,
        "SerialFramer": SerialFramer,
    }


def _repo_error(repo: Path) -> dict | None:
    if not repo.exists():
        return _error(
            "repo_unavailable",
            f"rm_comm_validator checkout not found at {repo}. Set repoPath in the bundle config.",
            {"repoPath": str(repo)},
        )
    for name in ("protocol.py", "decoder.py", "validator.py", "serial_framer.py"):
        if not (repo / name).is_file():
            return _error(
                "repo_unavailable",
                f"{name} is missing under {repo}; repoPath does not look like rm_comm_validator.",
                {"repoPath": str(repo), "missing": name},
            )
    return None


# ---------------------------------------------------------------------------
# Protocol catalog
# ---------------------------------------------------------------------------


def _message_summary(message, transport_type: str) -> dict:
    summary = {
        "name": message.name,
        "direction": message.direction,
        "description": message.description or "",
        "fieldCount": len(message.fields),
        "validatorCount": len(message.validators),
    }
    if transport_type == "serial":
        summary["frameLength"] = message.frame_length
    else:
        summary["id"] = f"0x{message.id:02X}" if message.id is not None else None
        summary["dlc"] = message.dlc
    return summary


def _protocol_summary(protocol, entry: dict) -> dict:
    transport = protocol.transport
    summary = {
        "id": entry["id"],
        "name": entry["name"],
        "transport": transport.type,
        "file": f"protocols/{Path(entry['path']).name}",
        "messages": [_message_summary(m, transport.type) for m in protocol.messages],
    }
    if transport.type == "serial":
        summary["transportConfig"] = {
            "type": "serial",
            "baudrate": transport.baudrate,
            "bytesize": transport.bytesize,
            "parity": transport.parity,
            "stopbits": transport.stopbits,
            "timeoutMs": transport.timeout_ms,
            "headerHex": _hex_upper(transport.header) if transport.header else None,
        }
        framed = [m for m in protocol.messages if m.frame_length is not None]
        summary["frameLength"] = framed[0].frame_length if framed else None
    else:
        summary["transportConfig"] = {"type": transport.type, "interface": transport.interface}
    return summary


def build_catalog(repo: Path) -> dict:
    """List protocols discovered by the repo's own ProtocolRegistry."""
    repo_error = _repo_error(repo)
    if repo_error is not None:
        return {"ok": False, "error": repo_error, "adapter": _adapter_meta(repo)}

    try:
        repo_api = _import_repo(repo)
    except Exception as exc:  # pragma: no cover - environment failure path
        return {
            "ok": False,
            "error": _error("repo_import_failed", f"Could not import rm_comm_validator modules: {exc}"),
            "adapter": _adapter_meta(repo),
        }

    protocols = []
    for entry in protocol_sources.discover(repo_api, repo):
        try:
            protocol = repo_api["Protocol"](entry["path"])
            item = _protocol_summary(protocol, entry)
            item["samples"] = SAMPLES.get(entry["id"], [])
            protocols.append(item)
        except Exception as exc:
            protocols.append(
                {
                    "id": entry["id"],
                    "name": entry["name"],
                    "transport": entry["transport"],
                    "file": f"protocols/{Path(entry['path']).name}",
                    "error": _error("protocol_load_failed", f"Could not load protocol YAML: {exc}"),
                    "samples": [],
                }
            )

    return {
        "ok": True,
        "adapter": _adapter_meta(repo),
        "protocols": protocols,
    }


def _adapter_meta(repo: Path) -> dict:
    meta = {
        "version": ADAPTER_VERSION,
        "python": platform.python_version(),
        "repoPath": str(repo),
        "repoExists": repo.is_dir(),
        "git": _git_info(repo) if repo.is_dir() else None,
    }
    return meta


# ---------------------------------------------------------------------------
# HEX input parsing
# ---------------------------------------------------------------------------

_HEX_SPLIT = re.compile(r"[\s,]+")


def parse_hex(text) -> dict:
    """Parse pasted HEX text. Returns {'bytes': bytes, 'normalized': str} or an error."""
    if not isinstance(text, str):
        return {"error": _error("format_error", "HEX input must be a string.", {"reason": "not_a_string"})}

    stripped = text.strip()
    if stripped == "":
        return {"error": _error("format_error", "HEX input is empty.", {"reason": "empty"})}

    tokens = _HEX_SPLIT.split(stripped)
    digits = []
    for token in tokens:
        if token == "":
            continue
        body = token
        offset = 0
        if body[:2].lower() == "0x":
            body = body[2:]
            offset = 2
        if body == "":
            match = re.search(r"[^0-9A-Fa-f]", token)
            position = stripped.find(token) + (match.start() + 1 if match else 1)
            return {
                "error": _error(
                    "format_error",
                    "Found an empty 0x token.",
                    {"reason": "illegal_char", "position": position, "char": "x"},
                )
            }
        for index, char in enumerate(body):
            if char not in "0123456789abcdefABCDEF":
                # Position is 1-based over the trimmed input for humans.
                position = stripped.find(token) + offset + index + 1
                return {
                    "error": _error(
                        "format_error",
                        f"Illegal HEX character {char!r}.",
                        {"reason": "illegal_char", "position": position, "char": char},
                    )
                }
        digits.append(body)

    combined = "".join(digits)
    if combined == "":
        return {"error": _error("format_error", "HEX input is empty.", {"reason": "empty"})}
    if len(combined) % 2 != 0:
        return {
            "error": _error(
                "format_error",
                "HEX input has an odd number of digits.",
                {"reason": "odd_length", "digits": len(combined)},
            )
        }
    data = bytes.fromhex(combined)
    if len(data) == 0:
        return {"error": _error("format_error", "HEX input is empty.", {"reason": "empty"})}
    return {"bytes": data, "normalized": _hex_upper(data)}


# ---------------------------------------------------------------------------
# Field / check marshalling
# ---------------------------------------------------------------------------


def _field_size(field) -> int:
    """Byte width of one protocol field.

    ``bytes`` fields carry their own ``length`` (protocol.py's Field.length);
    every other supported type is fixed-width and listed in TYPE_MAP.
    """
    if getattr(field, "type", None) == "bytes":
        length = getattr(field, "length", None)
        if length is None:
            raise ValueError(
                f"Field {getattr(field, 'name', field)!r} of type 'bytes' requires 'length'"
            )
        return int(length)
    return TYPE_MAP[field.type][1]


def _field_end(field) -> int:
    return field.offset + _field_size(field)


def _required_bytes(message_def) -> int:
    return max((_field_end(field) for field in message_def.fields), default=0)


def marshal_fields(decoded, message_def, frame: bytes) -> list:
    """Marshal the repo Decoder's field values plus the raw bytes they came from.

    The decoded value in this table is exactly ``DecodedMessage.fields`` from
    decoder.py (the adapter does not decode fields itself). Byte slices and the
    raw integer are presentation metadata derived from the same field offsets.
    """
    fields = []
    for field in message_def.fields:
        size = _field_size(field)
        chunk = frame[field.offset:field.offset + size]
        value = decoded.fields.get(field.name)
        raw_value = None
        enum_label = None
        display = "(incomplete)"

        # Raw byte-block fields (protocol.py ``type: bytes``) are surfaced as
        # the hex string produced by decoder.py; they have no integer/scaled
        # interpretation, so skip the numeric presentation logic.
        if field.type == "bytes":
            if value is not None:
                display = str(value)
            fields.append(
                {
                    "name": field.name,
                    "offset": field.offset,
                    "type": field.type,
                    "endian": field.endian,
                    "scale": field.scale,
                    "size": size,
                    "rawHex": _hex_upper(chunk),
                    "rawValue": None,
                    "value": value,
                    "display": display,
                    "enumLabel": None,
                }
            )
            continue

        if value is not None and field.scale:
            integer = int(round(value / field.scale))
            if field.type != "float32":
                raw_value = integer
            if field.enum is not None:
                enum_label = field.enum.get(integer)
        if value is not None:
            if field.enum is not None and enum_label is not None:
                display = f"{enum_label} ({int(round(value / field.scale))})"
            elif field.type == "float32":
                display = _float_display(float(value))
            elif field.scale == 1.0:
                display = str(int(round(value)))
            else:
                display = _float_display(float(value))
        fields.append(
            {
                "name": field.name,
                "offset": field.offset,
                "type": field.type,
                "endian": field.endian,
                "scale": field.scale,
                "size": size,
                "rawHex": _hex_upper(chunk),
                "rawValue": _finite(raw_value) if field.type != "float32" else _finite(value),
                "value": _finite(value),
                "display": display,
                "enumLabel": enum_label,
            }
        )
    return fields


def _check_category(name: str) -> str:
    if name in CHECK_CATEGORY:
        return CHECK_CATEGORY[name]
    if name.endswith("_ENUM"):
        return "enum"
    if "CRC" in name.upper():
        return "crc"
    if name.endswith("_RANGE"):
        return "range"
    if name == "QUAT_NORM":
        return "numeric"
    if name == "VISION_OBSERVATION":
        return "semantic"
    return "other"


def marshal_checks(results) -> list:
    return [
        {
            "check": result.check,
            "passed": bool(result.passed),
            "message": result.message,
            "category": _check_category(result.check),
        }
        for result in results
    ]


def classify_checks(checks: list) -> str:
    failed = [check for check in checks if not check["passed"]]
    if any(check["category"] == "crc" for check in failed):
        return "crc_error"
    if failed:
        return "validation_error"
    return "ok"


# ---------------------------------------------------------------------------
# Parse
# ---------------------------------------------------------------------------


def _base_parse_response(repo: Path) -> dict:
    return {
        "ok": True,
        "status": None,
        "error": None,
        "input": {},
        "protocol": {},
        "frame": None,
        "fields": [],
        "checks": [],
        "engine": _engine_meta(repo),
    }


def _engine_meta(repo: Path) -> dict:
    return {
        "adapterVersion": ADAPTER_VERSION,
        "python": platform.python_version(),
        "repoPath": str(repo),
        "git": _git_info(repo) if repo.is_dir() else None,
        "reusedFiles": [
            "protocol.py",
            "protocol_registry.py",
            "decoder.py",
            "validator.py",
            "crc_algorithms.py",
            "serial_framer.py",
        ],
    }


def _fail(response: dict, status: str, error: dict) -> dict:
    response["status"] = status
    response["error"] = error
    return response


def run_parse(repo: Path, request: dict) -> dict:
    response = _base_parse_response(repo)

    repo_error = _repo_error(repo)
    if repo_error is not None:
        response["ok"] = False
        return _fail(response, "repo_unavailable", repo_error)

    try:
        repo_api = _import_repo(repo)
    except Exception as exc:  # pragma: no cover - environment failure path
        response["ok"] = False
        return _fail(response, "repo_unavailable", _error("repo_import_failed", f"Could not import rm_comm_validator modules: {exc}"))

    protocol_id = request.get("protocolId")
    if not isinstance(protocol_id, str) or not protocol_id:
        response["ok"] = False
        return _fail(response, "bad_request", _error("bad_request", "protocolId is required."))

    entry = protocol_sources.find(repo_api, repo, protocol_id)
    if entry is None:
        response["ok"] = False
        return _fail(
            response,
            "unknown_protocol",
            _error(
                "unknown_protocol",
                f"Unknown protocol id: {protocol_id}",
                {"protocolId": protocol_id, "known": protocol_sources.known_ids(repo_api, repo)},
            ),
        )

    protocol = repo_api["Protocol"](entry["path"])
    transport_type = protocol.transport.type
    protocol_info = {
        "id": entry["id"],
        "name": entry["name"],
        "transport": transport_type,
        "file": f"protocols/{Path(entry['path']).name}",
    }
    response["protocol"] = protocol_info
    response["input"] = {
        "protocolId": protocol_id,
        "transport": transport_type,
        "hex": request.get("hex") if isinstance(request.get("hex"), str) else "",
    }

    if transport_type == "serial":
        return _parse_serial(repo, repo_api, protocol, protocol_info, response, request)
    return _parse_can(repo, repo_api, protocol, protocol_info, response, request)


def _parse_serial(repo, repo_api, protocol, protocol_info, response, request) -> dict:
    header = protocol.transport.header
    candidates = [m for m in protocol.messages if m.frame_length is not None]
    message_name = request.get("messageName")
    if not isinstance(message_name, str) or not message_name:
        rx = [m for m in protocol.messages if m.direction == "rx" and m.frame_length is not None]
        message_name = (rx[0] if rx else candidates[0]).name if (rx or candidates) else ""
    message_def = protocol.get_message_by_name(message_name)
    if message_def is None:
        response["ok"] = False
        return _fail(
            response,
            "unknown_message",
            _error(
                "unknown_message",
                f"Unknown serial message name: {message_name}",
                {"messageName": message_name, "known": [m.name for m in protocol.messages]},
            ),
        )
    if message_def.frame_length is None:
        response["ok"] = False
        return _fail(
            response,
            "unsupported",
            _error("unsupported_message", f"Message {message_name} is not a framed serial message."),
        )
    if not header:
        response["ok"] = False
        return _fail(
            response,
            "unsupported",
            _error(
                "missing_header",
                "This serial protocol does not define transport.header, so frame extraction is impossible.",
                {"protocolId": protocol_info["id"]},
            ),
        )

    protocol_info.update(
        {
            "messageName": message_def.name,
            "description": message_def.description or "",
            "expectedLength": message_def.frame_length,
            "headerHex": _hex_upper(header),
            "baudrate": protocol.transport.baudrate,
        }
    )
    response["input"]["messageName"] = message_def.name

    parsed = parse_hex(request.get("hex"))
    if "error" in parsed:
        return _fail(response, "format_error", parsed["error"])
    data = parsed["bytes"]
    response["input"]["hex"] = parsed["normalized"]
    response["input"]["byteLength"] = len(data)

    decoder = repo_api["Decoder"](protocol)
    validator = repo_api["Validator"](protocol)

    # Protocols that opt into strict framing (transport.frame_validation) only
    # deliver a candidate frame when every declared validation passes. This is
    # essential for single-byte headers such as RoboMaster's 0xA5, where the
    # header byte may legally appear inside the payload.
    strict_framing = bool(getattr(protocol.transport, "frame_validation", False))
    frame_validator = None
    if strict_framing:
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
                    result.passed for result in _validator.validate(decoded_candidate)
                )
            except Exception:
                # A malformed candidate must not crash the manual parse.
                return False

        frame_validator = candidate_is_valid

    framer = repo_api["SerialFramer"](
        header=header,
        frame_length=message_def.frame_length,
        frame_validator=frame_validator,
    )
    frames = framer.feed(data)

    framing_mode = "strict" if strict_framing else "header_scan"
    framing_note = None
    if not frames and strict_framing:
        # Manual HEX input is often a single frame that is intentionally
        # corrupt (bad CRC, wrong command id). Strict framing rejects it, but
        # the UI should still show decoded fields and the failing checks, so
        # fall back to a loose header scan and mark the result.
        loose = repo_api["SerialFramer"](header=header, frame_length=message_def.frame_length)
        loose_frames = loose.feed(data)
        if loose_frames:
            frames = loose_frames
            framing_mode = "header_scan_fallback"
            framing_note = (
                "Strict framing rejected the candidate frame (a declared check "
                "failed); showing the loose header-scan frame so the check "
                "results stay visible."
            )

    if not frames:
        buffered = bytes(framer.buffer)
        # An empty buffer means the framer discarded every byte (e.g. a 1-byte
        # header such as AWAKENING's 0x02 was not found); that is no_frame, not
        # an incomplete header.
        if buffered and len(buffered) < len(header) and header.startswith(buffered):
            return _fail(
                response,
                "incomplete",
                _error(
                    "incomplete_header",
                    "Input is shorter than the frame header.",
                    {
                        "receivedBytes": len(data),
                        "headerHex": _hex_upper(header),
                        "haveHeaderBytes": len(buffered),
                        "needHeaderBytes": len(header),
                    },
                ),
            )
        if buffered.startswith(header):
            missing = message_def.frame_length - len(buffered)
            return _fail(
                response,
                "incomplete",
                _error(
                    "incomplete_frame",
                    f"Frame header found but the frame is incomplete: {len(data)} of {message_def.frame_length} bytes.",
                    {
                        "receivedBytes": len(data),
                        "frameLength": message_def.frame_length,
                        "bufferedBytes": len(buffered),
                        "missingBytes": missing,
                        "headerHex": _hex_upper(header),
                        "partialHex": _hex_upper(buffered),
                    },
                ),
            )
        return _fail(
            response,
            "no_frame",
            _error(
                "frame_header_not_found",
                "Frame header not found in the input.",
                {"headerHex": _hex_upper(header), "inputBytes": len(data)},
            ),
        )

    frame = frames[0]
    # Locate the emitted frame itself: with a single-byte header (and strict
    # resync) the first header byte may belong to a rejected candidate, so the
    # frame's own offset is the accurate "leading bytes" figure.
    leading = data.find(frame)
    leading = leading if leading >= 0 else data.find(header)
    leading = leading if leading >= 0 else 0
    consumed = leading + len(frames) * message_def.frame_length
    response["frame"] = {
        "hex": _hex_upper(frame),
        "byteLength": len(frame),
        "leadingBytes": leading,
        "frameCount": len(frames),
        "extraFrames": [_hex_upper(item) for item in frames[1:]],
        "trailingBytes": max(0, len(data) - consumed),
        "framing": framing_mode,
    }
    if framing_note:
        response["frame"]["framingNote"] = framing_note

    try:
        decoded = decoder.decode_message(message_name, frame)
        validation = validator.validate(decoded)
    except Exception as exc:
        response["ok"] = False
        return _fail(
            response,
            "unsupported",
            _error("decoder_failed", f"The repo decoder/validator raised: {exc}", {"messageName": message_name}),
        )

    response["fields"] = marshal_fields(decoded, message_def, frame)
    response["checks"] = marshal_checks(validation)
    response["status"] = classify_checks(response["checks"])
    return response


def _parse_can(repo, repo_api, protocol, protocol_info, response, request) -> dict:
    can_id_text = request.get("canId")
    can_id = None
    if isinstance(can_id_text, (int, float)) and not isinstance(can_id_text, bool):
        can_id = int(can_id_text)
    elif isinstance(can_id_text, str) and can_id_text.strip():
        body = can_id_text.strip()
        if body[:2].lower() == "0x":
            body = body[2:]
        try:
            can_id = int(body, 16)
        except ValueError:
            response["input"]["canId"] = can_id_text
            return _fail(
                response,
                "format_error",
                _error(
                    "format_error",
                    "CAN ID is not a valid hexadecimal number.",
                    {"field": "canId", "value": can_id_text},
                ),
            )
    if can_id is None:
        response["ok"] = False
        return _fail(response, "bad_request", _error("bad_request", "canId is required for CAN protocols."))

    message_def = protocol.get_message_by_id(can_id)
    if message_def is None:
        response["ok"] = False
        known = [
            {"id": f"0x{message.id:02X}", "name": message.name, "dlc": message.dlc}
            for message in protocol.messages
            if message.id is not None
        ]
        return _fail(
            response,
            "unknown_message",
            _error(
                "unknown_can_id",
                f"Unknown CAN ID: 0x{can_id:X}",
                {"canId": f"0x{can_id:X}", "known": known},
            ),
        )

    protocol_info.update(
        {
            "messageName": message_def.name,
            "description": message_def.description or "",
            "canId": f"0x{can_id:02X}",
            "expectedDlc": message_def.dlc,
        }
    )
    response["input"]["canId"] = f"0x{can_id:02X}"

    parsed = parse_hex(request.get("hex"))
    if "error" in parsed:
        return _fail(response, "format_error", parsed["error"])
    data = parsed["bytes"]
    response["input"]["hex"] = parsed["normalized"]
    response["input"]["byteLength"] = len(data)

    required = _required_bytes(message_def)
    response["frame"] = {
        "hex": _hex_upper(data),
        "byteLength": len(data),
        "leadingBytes": 0,
        "frameCount": 1,
        "extraFrames": [],
        "trailingBytes": 0,
    }
    if len(data) < required:
        return _fail(
            response,
            "incomplete",
            _error(
                "incomplete_payload",
                f"Payload is shorter than the fields of {message_def.name}: {len(data)} of {required} bytes.",
                {
                    "receivedBytes": len(data),
                    "requiredFieldBytes": required,
                    "expectedDlc": message_def.dlc,
                },
            ),
        )

    try:
        decoded = repo_api["Decoder"](protocol).decode(can_id, data)
        validation = repo_api["Validator"](protocol).validate(decoded)
    except Exception as exc:
        response["ok"] = False
        return _fail(
            response,
            "unsupported",
            _error("decoder_failed", f"The repo decoder/validator raised: {exc}", {"canId": f"0x{can_id:X}"}),
        )

    response["fields"] = marshal_fields(decoded, message_def, data)
    response["checks"] = marshal_checks(validation)
    response["status"] = classify_checks(response["checks"])
    return response


# ---------------------------------------------------------------------------
# Sample data
# ---------------------------------------------------------------------------
# Every entry below is copied or derived from the repository itself; the
# "source" and "note" fields are shown in the UI so nothing is presented as a
# hardware capture. 43-byte Tongji frames were generated by importing
# tools/mock_serial_node/mock_gimbal.py and calling its build_frame() with the
# same arguments the repository's own run_mock() uses.

_TONGJI_NORMAL = (
    "53 50 01 00 00 80 3F 00 00 00 00 00 00 00 00 00 00 00 00 CD CC CC 3D "
    "CD CC 4C 3E CD CC 4C BD 8F C2 F5 3C 00 00 E4 41 64 00 D3 2C"
)
_TONGJI_BAD_CRC = (
    "53 50 01 00 00 80 3F 00 00 00 00 00 00 00 00 00 00 00 00 CD CC CC 3D "
    "CD CC 4C 3E CD CC 4C BD 8F C2 F5 3C 00 00 E4 41 7B 00 FF FF"
)
_TONGJI_BAD_MODE = (
    "53 50 63 00 00 80 3F 00 00 00 00 00 00 00 00 00 00 00 00 CD CC CC 3D "
    "CD CC 4C 3E CD CC 4C BD 8F C2 F5 3C 00 00 E4 41 7B 00 BD 90"
)
_TONGJI_BAD_QUAT = (
    "53 50 01 00 00 00 3F 00 00 00 00 00 00 00 00 00 00 00 00 CD CC CC 3D "
    "CD CC 4C 3E CD CC 4C BD 8F C2 F5 3C 00 00 E4 41 7B 00 1E B8"
)

SAMPLES = {
    "dart_openmv_v1": [
        {
            "id": "dart_valid",
            "label": {"zh": "有效视觉状态帧（SEARCH）", "en": "Valid visual state (SEARCH)"},
            "note": {
                "zh": "由 tests/test_dart_openmv_v1.py 的 make_frame(2, 1, 15, -10) 构造的测试向量，非实机采集。",
                "en": "Test vector built by tests/test_dart_openmv_v1.py make_frame(2, 1, 15, -10); not a hardware capture.",
            },
            "source": "tests/test_dart_openmv_v1.py::make_frame(2, 1, 15, -10)",
            "hex": "FF 01 02 01 00 0F FF F6",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "dart_invalid_observation",
            "label": {"zh": "语义异常：IDLE 却 valid=1", "en": "Semantic error: IDLE with valid=1"},
            "note": {
                "zh": "取自 tests/test_dart_openmv_v1.py 的参数化用例 (0, 1, 0, 0)，预期 VISION_OBSERVATION 失败。",
                "en": "Param case (0, 1, 0, 0) from tests/test_dart_openmv_v1.py; expects VISION_OBSERVATION to fail.",
            },
            "source": "tests/test_dart_openmv_v1.py::test_rejects_illegal_observations[(0,1,0,0)]",
            "hex": "FF 01 00 01 00 00 00 00",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "VISION_OBSERVATION",
        },
        {
            "id": "dart_invalid_state_enum",
            "label": {"zh": "枚举异常：非法状态 4", "en": "Enum error: invalid state 4"},
            "note": {
                "zh": "取自 tests/test_dart_openmv_v1.py 的参数化用例 (4, 0, 0, 0)，预期 STATE_ENUM 失败。",
                "en": "Param case (4, 0, 0, 0) from tests/test_dart_openmv_v1.py; expects STATE_ENUM to fail.",
            },
            "source": "tests/test_dart_openmv_v1.py::test_rejects_illegal_observations[(4,0,0,0)]",
            "hex": "FF 01 04 00 00 00 00 00",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "STATE_ENUM",
        },
        {
            "id": "dart_invalid_dx_range",
            "label": {"zh": "范围异常：dx=160 越界", "en": "Range error: dx=160 out of bounds"},
            "note": {
                "zh": "取自 tests/test_dart_openmv_v1.py 的参数化用例 (2, 1, 160, 0)，预期 DX_RANGE 失败。",
                "en": "Param case (2, 1, 160, 0) from tests/test_dart_openmv_v1.py; expects DX_RANGE to fail.",
            },
            "source": "tests/test_dart_openmv_v1.py::test_rejects_illegal_observations[(2,1,160,0)]",
            "hex": "FF 01 02 01 00 A0 00 00",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "DX_RANGE",
        },
        {
            "id": "dart_incomplete",
            "label": {"zh": "不完整帧（4/8 字节）", "en": "Incomplete frame (4/8 bytes)"},
            "note": {
                "zh": "取自已接受的分片输入测试：帧被拆成 FF、01 02 01、00 0F FF F6 三段；此处只给前 4 字节。",
                "en": "Based on the split-frame test in tests/test_dart_openmv_v1.py; only the first 4 bytes are supplied.",
            },
            "source": "tests/test_dart_openmv_v1.py::test_ready_banner_and_split_frame_do_not_collide",
            "hex": "FF 01 02 01",
            "expectedStatus": "incomplete",
            "expectedFailedCheck": None,
        },
        {
            "id": "dart_ready_banner",
            "label": {"zh": "非帧数据：H750 就绪横幅", "en": "Non-frame data: H750 ready banner"},
            "note": {
                "zh": "取自 tests/test_dart_openmv_v1.py 中的 FF + \"RPDART\" 就绪横幅；仓库测试确认它不会被识别为视觉帧。",
                "en": "The FF + \"RPDART\" ready banner used in tests/test_dart_openmv_v1.py; the repo test confirms it is not a visual frame.",
            },
            "source": "tests/test_dart_openmv_v1.py::test_ready_banner_and_split_frame_do_not_collide",
            "hex": "FF 52 50 44 41 52 54",
            "expectedStatus": "no_frame",
            "expectedFailedCheck": None,
        },
    ],
    "tongji_gimbal_serial": [
        {
            "id": "tongji_normal",
            "label": {"zh": "有效帧（CRC 通过）", "en": "Valid frame (CRC passes)"},
            "note": {
                "zh": "由仓库 tools/mock_serial_node/mock_gimbal.py 的 build_frame() 按 run_mock() normal 模式参数生成，非实机采集。",
                "en": "Generated by the repo's tools/mock_serial_node/mock_gimbal.py build_frame() with run_mock() normal-mode arguments; not a hardware capture.",
            },
            "source": "tools/mock_serial_node/mock_gimbal.py::run_mock(mode='normal')",
            "hex": _TONGJI_NORMAL,
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "tongji_bad_crc",
            "label": {"zh": "校验和异常（CRC16 被破坏）", "en": "Checksum error (corrupted CRC16)"},
            "note": {
                "zh": "由 build_frame() 生成后将最后 2 字节替换为 FF FF，复现 mock_gimbal.py bad_crc 模式；预期 CRC16 失败。",
                "en": "build_frame() output with the final 2 bytes replaced by FF FF, mirroring mock_gimbal.py bad_crc; expects CRC16 to fail.",
            },
            "source": "tools/mock_serial_node/mock_gimbal.py::run_mock(mode='bad_crc')",
            "hex": _TONGJI_BAD_CRC,
            "expectedStatus": "crc_error",
            "expectedFailedCheck": "CRC16",
        },
        {
            "id": "tongji_bad_mode",
            "label": {"zh": "枚举异常：mode=99", "en": "Enum error: mode=99"},
            "note": {
                "zh": "由 build_frame() 按 mock_gimbal.py invalid_mode 模式参数生成；CRC 仍然正确，预期 MODE_ENUM 失败。",
                "en": "build_frame() output using mock_gimbal.py invalid_mode arguments; CRC stays valid, expects MODE_ENUM to fail.",
            },
            "source": "tools/mock_serial_node/mock_gimbal.py::run_mock(mode='invalid_mode')",
            "hex": _TONGJI_BAD_MODE,
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "MODE_ENUM",
        },
        {
            "id": "tongji_bad_quaternion",
            "label": {"zh": "数值异常：四元数未归一化", "en": "Numeric error: non-normalized quaternion"},
            "note": {
                "zh": "由 build_frame() 按 mock_gimbal.py invalid_quaternion 模式参数生成；预期 QUAT_NORM 失败。",
                "en": "build_frame() output using mock_gimbal.py invalid_quaternion arguments; expects QUAT_NORM to fail.",
            },
            "source": "tools/mock_serial_node/mock_gimbal.py::run_mock(mode='invalid_quaternion')",
            "hex": _TONGJI_BAD_QUAT,
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "QUAT_NORM",
        },
        {
            "id": "tongji_incomplete",
            "label": {"zh": "不完整帧（前 20/43 字节）", "en": "Incomplete frame (first 20/43 bytes)"},
            "note": {
                "zh": "有效帧的前 20 字节；预期报告缺少 23 字节。",
                "en": "First 20 bytes of the valid frame; expects a 23-byte shortfall.",
            },
            "source": "tools/mock_serial_node/mock_gimbal.py::build_frame() truncated",
            "hex": "53 50 01 00 00 80 3F 00 00 00 00 00 00 00 00 00 00 00 00 CD",
            "expectedStatus": "incomplete",
            "expectedFailedCheck": None,
        },
    ],
    "tongji_sentry": [
        {
            "id": "sentry_valid_quaternion",
            "label": {"zh": "有效帧：四元数 0x01", "en": "Valid frame: quaternion 0x01"},
            "note": {
                "zh": "取自 tests/test_golden_vectors.py 的 Golden Vector A 与 tests/test_validator.py 的 test_valid_quaternion。",
                "en": "Golden Vector A from tests/test_golden_vectors.py and test_valid_quaternion from tests/test_validator.py.",
            },
            "source": "tests/test_golden_vectors.py::test_golden_vector_a_quaternion",
            "hex": "00 00 00 00 00 00 27 10",
            "canId": "0x01",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "sentry_invalid_quaternion",
            "label": {"zh": "数值异常：四元数范数", "en": "Numeric error: quaternion norm"},
            "note": {
                "zh": "取自 tests/test_validator.py 的 test_invalid_quaternion；预期 QUAT_NORM 失败。",
                "en": "From tests/test_validator.py test_invalid_quaternion; expects QUAT_NORM to fail.",
            },
            "source": "tests/test_validator.py::test_invalid_quaternion",
            "hex": "13 88 13 88 00 00 00 00",
            "canId": "0x01",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "QUAT_NORM",
        },
        {
            "id": "sentry_invalid_mode",
            "label": {"zh": "枚举异常：mode=7", "en": "Enum error: mode=7"},
            "note": {
                "zh": "取自 tests/test_validator.py 的 test_invalid_enum；预期 MODE_ENUM 失败。",
                "en": "From tests/test_validator.py test_invalid_enum; expects MODE_ENUM to fail.",
            },
            "source": "tests/test_validator.py::test_invalid_enum",
            "hex": "0B 22 07 02 04 E2 00 00",
            "canId": "0x110",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "MODE_ENUM",
        },
        {
            "id": "sentry_unknown_id",
            "label": {"zh": "未知 CAN ID：0x123", "en": "Unknown CAN ID: 0x123"},
            "note": {
                "zh": "取自 tests/test_validator.py 的 test_unknown_can_id；仓库 decoder 对该 ID 返回 None。",
                "en": "From tests/test_validator.py test_unknown_can_id; the repo decoder returns None for this ID.",
            },
            "source": "tests/test_validator.py::test_unknown_can_id",
            "hex": "01 02 03 04",
            "canId": "0x123",
            "expectedStatus": "unknown_message",
            "expectedFailedCheck": None,
        },
        {
            "id": "sentry_short_payload",
            "label": {"zh": "不完整载荷：6/8 字节", "en": "Incomplete payload: 6/8 bytes"},
            "note": {
                "zh": "取自 tests/test_validator.py 的 test_wrong_dlc 的 6 字节输入；字段不足 8 字节，适配层报告数据不完整。",
                "en": "The 6-byte input from tests/test_validator.py test_wrong_dlc; fields need 8 bytes, so the adapter reports incomplete data.",
            },
            "source": "tests/test_validator.py::test_wrong_dlc",
            "hex": "00 00 00 00 00 00",
            "canId": "0x01",
            "expectedStatus": "incomplete",
            "expectedFailedCheck": None,
        },
    ],
    "rm_legacy_controller_0302": [
        {
            "id": "legacy_controller_valid",
            "label": {"zh": "有效 0x0302 帧（全部校验通过）", "en": "Valid 0x0302 frame (all checks pass)"},
            "note": {
                "zh": "取自 tests/test_legacy_controller_0302.py 的独立黄金向量 KNOWN_FRAME（payload 为 0x00-0x1D），非实机采集。",
                "en": "The independent golden vector KNOWN_FRAME from tests/test_legacy_controller_0302.py (payload 0x00-0x1D); not a hardware capture.",
            },
            "source": "tests/test_legacy_controller_0302.py::KNOWN_FRAME_HEX",
            "hex": "A5 1E 00 42 87 02 03 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 6D AE",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "legacy_controller_bad_crc16",
            "label": {"zh": "CRC16 坏帧（末字节被改）", "en": "Bad CRC16 (last byte corrupt)"},
            "note": {
                "zh": "KNOWN_FRAME 的最后一字节 0xAE 改为 0xAF，复现 test_crc16_error_is_reported_as_failure；严格拆帧会拒绝它，适配层回退到宽松扫描以展示失败的 CRC16。",
                "en": "KNOWN_FRAME with the final byte 0xAE changed to 0xAF, mirroring test_crc16_error_is_reported_as_failure; strict framing rejects it, so the adapter falls back to a loose scan to surface the failing CRC16.",
            },
            "source": "tests/test_legacy_controller_0302.py::test_crc16_error_is_reported_as_failure",
            "hex": "A5 1E 00 42 87 02 03 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 6D AF",
            "expectedStatus": "crc_error",
            "expectedFailedCheck": "CRC16",
        },
        {
            "id": "legacy_controller_false_header_resync",
            "label": {"zh": "噪声中假 0xA5 头后重同步", "en": "Resync after a false 0xA5 header in noise"},
            "note": {
                "zh": "取自 test_false_header_in_noise_resynchronizes：假帧头 A5 01 02 后紧跟真实帧；严格拆帧丢弃假候选并逐字节重同步到真帧。",
                "en": "From test_false_header_in_noise_resynchronizes: a false A5 01 02 header followed by the genuine frame; strict framing rejects the false candidate and resyncs byte by byte.",
            },
            "source": "tests/test_legacy_controller_0302.py::test_false_header_in_noise_resynchronizes",
            "hex": "A5 01 02 A5 1E 00 42 87 02 03 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 6D AE",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
    ],
    "dart_comm_t071": [
        {
            "id": "dart_comm_t071_vector_a",
            "label": {"zh": "有效 0x5B 帧 A：Yaw=-135.5°", "en": "Valid 0x5B frame A: Yaw=-135.5°"},
            "note": {
                "zh": "取自 DART-COMM-T0.71 讨论稿 2.3 节示例 A：Yaw=-135.5°、编码器=18432960、valid_flags=0x03、READY(2)，CRC=0x0D27。",
                "en": "Example A from the DART-COMM-T0.71 draft §2.3: Yaw=-135.5°, encoder=18432960, valid_flags=0x03, READY(2), CRC=0x0D27.",
            },
            "source": "tests/test_dart_comm_t071.py::VECTOR_A",
            "hex": "5B 00 80 07 C3 C0 43 19 01 03 02 27 0D",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "dart_comm_t071_vector_b",
            "label": {"zh": "有效 0x5B 帧 B：Yaw=-180° 边界", "en": "Valid 0x5B frame B: Yaw=-180° boundary"},
            "note": {
                "zh": "取自讨论稿 2.3 节示例 B：Yaw=-180°（合法下边界）、编码器=20000000、CRC=0x035B。",
                "en": "Example B from the draft §2.3: Yaw=-180° (lower bound), encoder=20000000, CRC=0x035B.",
            },
            "source": "tests/test_dart_comm_t071.py::VECTOR_B",
            "hex": "5B 00 00 34 C3 00 2D 31 01 03 02 5B 03",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
        {
            "id": "dart_comm_t071_bad_crc16",
            "label": {"zh": "CRC16 坏帧（末字节被改）", "en": "Bad CRC16 (last byte corrupt)"},
            "note": {
                "zh": "示例 A 的末字节 0x0D 改为 0x0C，复现 test_crc16_failure；CRC16 失败但其余字段仍可读。",
                "en": "Example A with the final byte 0x0D changed to 0x0C, mirroring test_crc16_failure; CRC16 fails while other fields stay readable.",
            },
            "source": "tests/test_dart_comm_t071.py::TestVectorsDecodeAndValidate::test_crc16_failure",
            "hex": "5B 00 80 07 C3 C0 43 19 01 03 02 27 0C",
            "expectedStatus": "crc_error",
            "expectedFailedCheck": "CRC16",
        },
        {
            "id": "dart_comm_t071_yaw_out_of_range",
            "label": {"zh": "数值异常：Yaw=200° 超出范围", "en": "Numeric error: Yaw=200° out of range"},
            "note": {
                "zh": "Yaw=200°（CRC 已按 T0.71 重新计算）；预期 CURRENT_YAW_DEG_RANGE 失败。",
                "en": "Yaw=200° with a recomputed T0.71 CRC; expects CURRENT_YAW_DEG_RANGE to fail.",
            },
            "source": "tests/test_dart_comm_t071.py::TestVectorsDecodeAndValidate::test_yaw_out_of_range",
            "hex": "5B 00 00 48 43 C0 43 19 01 03 02 AE 9B",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "CURRENT_YAW_DEG_RANGE",
        },
        {
            "id": "dart_comm_t071_reserved_valid_flags",
            "label": {"zh": "枚举异常：valid_flags=0x07（保留位非 0）", "en": "Enum error: valid_flags=0x07 (reserved bits set)"},
            "note": {
                "zh": "valid_flags=0x07（CRC 已重新计算）；预期 VALID_FLAGS_ENUM 失败，检查 bit2-7 保留位规则。",
                "en": "valid_flags=0x07 with a recomputed CRC; expects VALID_FLAGS_ENUM to fail (bit2-7 must be 0).",
            },
            "source": "tests/test_dart_comm_t071.py::TestVectorsDecodeAndValidate::test_valid_flags_reserved_bits_rejected",
            "hex": "5B 00 80 07 C3 C0 43 19 01 07 02 47 6A",
            "expectedStatus": "validation_error",
            "expectedFailedCheck": "VALID_FLAGS_ENUM",
        },
    ],
    "awakening_rx_robot_data": [
        {
            "id": "awakening_robot_data_constructed",
            "label": {"zh": "构造帧：自瞄 RX RobotData（59 B，无 CRC）", "en": "Constructed frame: auto-aim RX RobotData (59 B, no CRC)"},
            "note": {
                "zh": "按 rm_AWAKENING 的 ReceiveRobotData（packed，0x02，59 字节）逐字段构造的测试向量，非实机采集；源协议无帧头/长度/CRC。",
                "en": "Test vector built field-by-field from rm_AWAKENING ReceiveRobotData (packed, ID 0x02, 59 bytes); not a hardware capture. The source link has no header/length/CRC.",
            },
            "source": "/home/lzy/opensource/rm_AWAKENING/src/tasks/base/packet_typedef_receive.hpp::ReceiveRobotData (constructed)",
            "hex": "02 15 CD 5B 07 40 42 0F 00 28 46 0F 00 CD CC CC 3D CD CC 4C BD 00 00 00 00 CD CC 4C 3E 8F C2 F5 3C 00 00 00 00 00 00 C0 3F 00 00 00 BF 00 00 00 00 00 00 B8 41 01 00 0A 00 00 00",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
    ],
    "awakening_rx_sentry_joint_state": [
        {
            "id": "awakening_joint_state_constructed",
            "label": {"zh": "构造帧：哨兵 RX JointState（6 B，无 CRC）", "en": "Constructed frame: sentry RX JointState (6 B, no CRC)"},
            "note": {
                "zh": "按 rm_AWAKENING 的 SentryJointState（packed，0x04，6 字节）构造的测试向量，非实机采集；无 CRC。",
                "en": "Test vector built from rm_AWAKENING SentryJointState (packed, ID 0x04, 6 bytes); not a hardware capture; no CRC.",
            },
            "source": "/home/lzy/opensource/rm_AWAKENING/src/tasks/base/packet_typedef_receive.hpp::SentryJointState (constructed)",
            "hex": "04 00 00 A0 3F 01",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
    ],
    "awakening_rx_sentry_referee": [
        {
            "id": "awakening_referee_constructed",
            "label": {"zh": "构造帧：哨兵 RX Referee（46 B，无 CRC）", "en": "Constructed frame: sentry RX Referee (46 B, no CRC)"},
            "note": {
                "zh": "按 rm_AWAKENING 的 SentryRefereeReceive（packed，0x05，46 字节）构造的测试向量，非实机采集；无 CRC。",
                "en": "Test vector built from rm_AWAKENING SentryRefereeReceive (packed, ID 0x05, 46 bytes); not a hardware capture; no CRC.",
            },
            "source": "/home/lzy/opensource/rm_AWAKENING/src/tasks/base/packet_typedef_receive.hpp::SentryRefereeReceive (constructed)",
            "hex": "05 07 FA 00 FA 00 32 00 0A 00 01 78 00 00 00 2C 01 88 13 01 02 01 64 00 C8 00 2C 01 90 01 F4 01 58 02 BC 02 20 03 84 03 E8 03 4C 04 B0 04",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
    ],
    "awakening_rx_hero_mode": [
        {
            "id": "awakening_hero_mode_constructed",
            "label": {"zh": "构造帧：英雄 RX HeroMode（2 B，无 CRC）", "en": "Constructed frame: hero RX HeroMode (2 B, no CRC)"},
            "note": {
                "zh": "按 rm_AWAKENING 的 HeroMode（packed，0x07，2 字节）构造的测试向量，非实机采集；无 CRC。",
                "en": "Test vector built from rm_AWAKENING HeroMode (packed, ID 0x07, 2 bytes); not a hardware capture; no CRC.",
            },
            "source": "/home/lzy/opensource/rm_AWAKENING/src/tasks/base/packet_typedef_receive.hpp::HeroMode (constructed)",
            "hex": "07 00",
            "expectedStatus": "ok",
            "expectedFailedCheck": None,
        },
    ],
}

# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def handle_request(repo: Path, request: dict) -> dict:
    if not isinstance(request, dict):
        return {"ok": False, "error": _error("bad_request", "Request must be a JSON object.")}
    action = request.get("action")
    if action == "ping":
        return {
            "ok": True,
            "adapter": _adapter_meta(repo),
            "python": platform.python_version(),
        }
    if action == "catalog":
        return build_catalog(repo)
    if action == "parse":
        return run_parse(repo, request)
    if action in ("log_list", "log_replay"):
        return _run_log_action(repo, action, request)
    return {
        "ok": False,
        "error": _error("bad_request", f"Unknown action: {action!r}", {"action": action}),
    }


def _run_log_action(repo: Path, action: str, request: dict) -> dict:
    """Log listing/replay delegates to log_tools and keeps errors structured."""
    try:
        import log_tools  # same directory; kept lazy so manual parsing never depends on it
    except Exception as exc:  # pragma: no cover - deployment failure
        return {"ok": False, "error": _error("log_tools_unavailable", f"Could not import log_tools: {exc}")}
    try:
        if action == "log_list":
            return log_tools.list_logs(repo=repo)
        return log_tools.replay_page(repo, request)
    except log_tools.LogError as exc:
        return {"ok": False, "error": {"kind": exc.kind, "message": exc.message, "detail": exc.detail}}
    except Exception as exc:  # pragma: no cover - defensive
        return {"ok": False, "error": _error("log_action_failed", f"{type(exc).__name__}: {exc}")}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="rm_comm_validator workbench adapter")
    parser.add_argument("--repo", required=True, help="Path to an rm_comm_validator checkout")
    args = parser.parse_args(argv)

    try:
        raw = sys.stdin.read()
        request = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError as exc:
        json.dump(
            {"ok": False, "error": _error("bad_request", f"Request is not valid JSON: {exc}")},
            sys.stdout,
            ensure_ascii=False,
        )
        return 0

    try:
        response = handle_request(Path(args.repo), request)
    except Exception as exc:  # never leak a traceback as stdout garbage
        response = {
            "ok": False,
            "error": _error("adapter_crashed", f"{type(exc).__name__}: {exc}"),
        }
    json.dump(response, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
