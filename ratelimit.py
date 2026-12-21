"""Tiny in-memory sliding-window limiter. Fine for one process; use Redis-backed limits if you scale out."""
import time
from collections import defaultdict
from flask import request

_HITS = defaultdict(list)


def limited(kind, limit, window=3600, key=None):
    k = f"{kind}:{key or request.remote_addr}"
    now = time.time()
    _HITS[k] = [t for t in _HITS[k] if now - t < window]
    if len(_HITS[k]) >= limit:
        return True
    _HITS[k].append(now)
    return False


def reset():  # used by tests
    _HITS.clear()
