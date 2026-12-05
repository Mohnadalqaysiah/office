"""Tiny in-memory fixed-window rate limiter (single process). Swap for Redis when scaling out."""
import time
from collections import defaultdict
from threading import Lock

from fastapi import Request

from .tenant import err

_hits: dict[str, list] = defaultdict(lambda: [0, 0.0])
_lock = Lock()
ENABLED = True


def limit(request: Request, key: str, n: int, window: int, by_ip=True):
    if not ENABLED:
        return
    ip = request.client.host if request.client else "-"
    k = f"{key}:{ip}" if by_ip else key
    with _lock:
        c = _hits[k]
        t = time.time()
        if t - c[1] > window:
            c[0], c[1] = 0, t
        c[0] += 1
        if c[0] > n:
            err(429, "RATE_LIMITED", "Too many attempts, try again shortly")
