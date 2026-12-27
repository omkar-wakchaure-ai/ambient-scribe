"""Single-doctor password verification and short-lived bearer tokens."""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional

from fastapi import Header, HTTPException

from app.config import load_env

PASSWORD_HASH_ITERATIONS = 600_000
TOKEN_TTL_SECONDS = 8 * 60 * 60
_VISIT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def normalize_email(email: str) -> str:
    return email.strip().lower()


def normalize_patient_key(first_name: str, last_name: str) -> str:
    first = "_".join(first_name.strip().lower().split())
    last = "_".join(last_name.strip().lower().split())
    if not first or not last:
        raise ValueError("Both first and last name are required.")
    return f"{first}_{last}"


def generate_visit_code() -> str:
    return "-".join(
        "".join(secrets.choice(_VISIT_CODE_ALPHABET) for _ in range(4))
        for _ in range(4)
    )


def hash_visit_code(code: str) -> str:
    normalized = "".join(character for character in code.upper() if character.isalnum())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    if len(password) < 12:
        raise ValueError("Choose a password with at least 12 characters.")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_HASH_ITERATIONS
    )
    return (
        f"pbkdf2_sha256${PASSWORD_HASH_ITERATIONS}"
        f"${_b64encode(salt)}${_b64encode(digest)}"
    )


def verify_password(password: str, encoded_hash: str) -> bool:
    try:
        algorithm, raw_iterations, encoded_salt, encoded_digest = encoded_hash.split("$")
        iterations = int(raw_iterations)
        if algorithm != "pbkdf2_sha256" or not 100_000 <= iterations <= 2_000_000:
            return False
        expected = _b64decode(encoded_digest)
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), _b64decode(encoded_salt), iterations
        )
    except (AttributeError, TypeError, ValueError):
        return False
    return hmac.compare_digest(actual, expected)


def _signing_key() -> Optional[str]:
    load_env()
    signing_key = os.environ.get("AUTH_SECRET_KEY", "")
    return signing_key if len(signing_key) >= 32 else None


def _auth_settings() -> Optional[tuple[str, str, str]]:
    signing_key = _signing_key()
    email = normalize_email(os.environ.get("DOCTOR_EMAIL", ""))
    password_hash = os.environ.get("DOCTOR_PASSWORD_HASH", "")
    if not email or not password_hash or signing_key is None:
        return None
    return email, password_hash, signing_key


def create_access_token(
    subject: str,
    signing_key: str,
    role: str = "doctor",
    patient_key: Optional[str] = None,
    patient_id: Optional[str] = None,
) -> str:
    payload = {
        "sub": normalize_email(subject) if role == "doctor" else subject,
        "role": role,
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    if patient_key:
        payload["patient_key"] = patient_key
    if patient_id:
        payload["patient_id"] = patient_id
    encoded_payload = _b64encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signature = hmac.new(
        signing_key.encode("utf-8"), encoded_payload.encode("ascii"), hashlib.sha256
    ).digest()
    return f"{encoded_payload}.{_b64encode(signature)}"


def _decode_access_token(token: str, signing_key: str) -> Optional[dict]:
    try:
        parts = token.split(".")
        if len(parts) != 2:
            return None
        encoded_payload, encoded_signature = parts
        expected_signature = hmac.new(
            signing_key.encode("utf-8"),
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        if not hmac.compare_digest(_b64decode(encoded_signature), expected_signature):
            return None
        payload = json.loads(_b64decode(encoded_payload))
    except (AttributeError, TypeError, ValueError, json.JSONDecodeError):
        return None

    if (
        not isinstance(payload, dict)
        or payload.get("role") not in {"doctor", "patient"}
        or not isinstance(payload.get("sub"), str)
        or type(payload.get("exp")) is not int
        or payload["exp"] <= int(time.time())
    ):
        return None
    return payload


def _authenticate(authorization: Optional[str]) -> dict:
    if not authorization:
        raise HTTPException(
            status_code=401,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    signing_key = _signing_key()
    if signing_key is None:
        raise HTTPException(status_code=503, detail="Authentication is not configured.")
    payload = _decode_access_token(token.strip(), signing_key)
    if payload is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


def require_doctor(authorization: Optional[str] = Header(default=None)) -> dict:
    payload = _authenticate(authorization)
    if payload["role"] != "doctor":
        raise HTTPException(status_code=403, detail="Clinician access required.")
    settings = _auth_settings()
    if settings is None:
        raise HTTPException(status_code=503, detail="Doctor authentication is not configured.")
    if not hmac.compare_digest(
        payload["sub"].encode("utf-8"), settings[0].encode("utf-8")
    ):
        raise HTTPException(status_code=401, detail="Invalid or expired authentication token.")
    return payload


def require_patient(authorization: Optional[str] = Header(default=None)) -> dict:
    payload = _authenticate(authorization)
    if payload["role"] != "patient" or not isinstance(
        payload.get("patient_key"), str
    ) or not isinstance(payload.get("patient_id"), str):
        raise HTTPException(status_code=403, detail="Patient access required.")
    if payload["sub"] != payload["patient_key"]:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")
    return payload


def require_authenticated_user(
    authorization: Optional[str] = Header(default=None),
) -> dict:
    payload = _authenticate(authorization)
    if payload["role"] == "doctor":
        settings = _auth_settings()
        if settings is None:
            raise HTTPException(
                status_code=503, detail="Doctor authentication is not configured."
            )
        if not hmac.compare_digest(
            payload["sub"].encode("utf-8"), settings[0].encode("utf-8")
        ):
            raise HTTPException(
                status_code=401, detail="Invalid or expired authentication token."
            )
    elif (
        not isinstance(payload.get("patient_key"), str)
        or not isinstance(payload.get("patient_id"), str)
        or payload["sub"] != payload["patient_key"]
    ):
        raise HTTPException(status_code=401, detail="Invalid authentication token.")
    return payload
