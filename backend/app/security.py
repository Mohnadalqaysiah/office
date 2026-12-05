import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError

from .config import settings

_ph = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=1)


def now():
    return datetime.now(timezone.utc)


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, h: str | None) -> bool:
    if not h:
        _ph.hash("timing-equaliser")
        return False
    try:
        return _ph.verify(h, pw)
    except (VerifyMismatchError, InvalidHashError):
        return False


def random_token(nbytes=32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256(s: str) -> bytes:
    return hashlib.sha256(s.encode()).digest()


def make_access_token(user_id: uuid.UUID, session_id: uuid.UUID, audience: str = "tenant") -> str:
    t = now()
    return jwt.encode({"sub": str(user_id), "sid": str(session_id), "aud": audience, "iat": t,
                       "exp": t + timedelta(minutes=settings.access_minutes)}, settings.jwt_secret, algorithm="HS256")


def decode_access_token(token: str, audience: str = "tenant") -> dict:
    return jwt.decode(token, settings.jwt_secret, algorithms=["HS256"], audience=audience)
