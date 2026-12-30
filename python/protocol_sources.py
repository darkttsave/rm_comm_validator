#!/usr/bin/env python3
"""Protocol catalog overlay for the workbench.

The rm_comm_validator checkout remains read-only. Additional protocol YAMLs
shipped with this plugin live in the plugin's own ``protocols/`` directory and
are merged with the repository's ``protocols/`` directory at lookup time.

The repository's ProtocolRegistry/Protocol loader is reused unchanged; this
module only decides which YAML directories are visible and resolves IDs.
Repository protocol IDs win on collision (overlay files with the same stem are
ignored, so stock definitions cannot be silently shadowed).

Default overlay directory: <plugin root>/protocols
Override (e.g. for tests):  RMCV_PROTOCOL_DIRS = dir1:dir2 (os.pathsep separated)
"""

from __future__ import annotations

import os
from pathlib import Path

ENV_KEY = "RMCV_PROTOCOL_DIRS"


def plugin_protocol_dir() -> Path:
    return Path(__file__).resolve().parents[1] / "protocols"


def extra_protocol_dirs() -> list[Path]:
    env = os.environ.get(ENV_KEY, "").strip()
    if env:
        return [Path(part).expanduser() for part in env.split(os.pathsep) if part.strip()]
    directory = plugin_protocol_dir()
    return [directory] if directory.is_dir() else []


def _registry_entries(api, directory: Path) -> list[dict]:
    if not directory.is_dir():
        return []
    try:
        registry = api["ProtocolRegistry"](str(directory))
    except Exception:
        return []
    return [dict(entry) for entry in registry.get_all()]


def discover(api, repo: Path, dirs=None) -> list[dict]:
    """Return repo protocols first, then overlay protocols with unique IDs."""
    entries = _registry_entries(api, Path(repo) / "protocols")
    seen = {entry["id"] for entry in entries}
    for directory in dirs if dirs is not None else extra_protocol_dirs():
        for entry in _registry_entries(api, Path(directory)):
            if entry["id"] in seen:
                continue
            seen.add(entry["id"])
            entries.append(entry)
    return entries


def find(api, repo: Path, protocol_id, dirs=None):
    for entry in discover(api, repo, dirs):
        if entry["id"] == protocol_id:
            return entry
    return None


def known_ids(api, repo: Path, dirs=None) -> list[str]:
    return [entry["id"] for entry in discover(api, repo, dirs)]
