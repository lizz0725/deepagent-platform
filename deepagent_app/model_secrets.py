"""Encrypted storage for model provider credentials.

Provider API keys are entered through the admin UI and stored in the database
as Fernet ciphertext.  A single application-level key is kept outside the
database: deployments may provide ``DEEPAGENT_MODEL_SECRET_KEY`` or, for the
local demo, the service creates ``.runtime/model-secret.key`` with mode 0600.
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken


ENCRYPTED_PREFIX = "enc:v1:"
SECRET_ENV = "DEEPAGENT_MODEL_SECRET_KEY"
SECRET_FILE_NAME = "model-secret.key"


def _secret_file(project_root: Path | None = None) -> Path:
    root = project_root or Path(__file__).resolve().parent.parent
    return root / ".runtime" / SECRET_FILE_NAME


def _fernet(project_root: Path | None = None) -> Fernet:
    configured = os.getenv(SECRET_ENV, "").strip()
    if configured:
        key = configured.encode()
    else:
        path = _secret_file(project_root)
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            key = path.read_bytes().strip()
        else:
            key = Fernet.generate_key()
            path.write_bytes(key + b"\n")
            os.chmod(path, 0o600)
    try:
        return Fernet(key)
    except (ValueError, TypeError) as exc:
        raise RuntimeError(
            f"{SECRET_ENV} 不是有效的 Fernet 密钥；请重新生成一段 Fernet key"
        ) from exc


def is_encrypted(value: str | None) -> bool:
    return bool(value and value.startswith(ENCRYPTED_PREFIX))


def encrypt_secret(value: str, project_root: Path | None = None) -> str:
    normalized = value.strip()
    if not normalized:
        raise ValueError("API Key 不能为空")
    if is_encrypted(normalized):
        return normalized
    token = _fernet(project_root).encrypt(normalized.encode()).decode()
    return f"{ENCRYPTED_PREFIX}{token}"


def decrypt_secret(value: str, project_root: Path | None = None) -> str:
    if not is_encrypted(value):
        # Existing installations may still have a legacy plaintext value. The
        # repository startup migration rewrites it; this fallback keeps old
        # records usable if a request races with that migration.
        return value
    token = value.removeprefix(ENCRYPTED_PREFIX)
    try:
        return _fernet(project_root).decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise RuntimeError(
            "模型 API Key 无法解密：应用密钥已变化或密钥文件损坏"
        ) from exc


def mask_secret_ref(value: str | None) -> str | None:
    if not value:
        return None
    if value.startswith("env:"):
        return value
    return "已配置 API Key"


__all__ = [
    "ENCRYPTED_PREFIX",
    "SECRET_ENV",
    "decrypt_secret",
    "encrypt_secret",
    "is_encrypted",
    "mask_secret_ref",
]
