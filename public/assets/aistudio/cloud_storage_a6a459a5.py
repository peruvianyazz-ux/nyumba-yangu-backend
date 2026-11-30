"""
Online storage for hosted deployments (Upstash Redis over its REST API).

Payloads written to Redis are serialized with compact JSON and compressed with
zlib (level 6) + base64 prefixed with "Z:". Uncompressed legacy JSON loads cleanly.
"""

import base64
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.request
import zlib

KEY_PREFIX = os.environ.get("HOUSEHOLD_KEY_PREFIX", "")
USERS_KEY = KEY_PREFIX + "hh:users"
DATA_KEY_PREFIX = KEY_PREFIX + "hh:data:"
REV_KEY_PREFIX = KEY_PREFIX + "hh:rev:"        # per-household integer revision counter
RATE_KEY_PREFIX = KEY_PREFIX + "hh:rl:"
CODE_KEY_PREFIX = KEY_PREFIX + "hh:code:"
MSG_KEY_PREFIX = KEY_PREFIX + "hh:msg:"
MARK_KEY = KEY_PREFIX + "hh:msgmark"
MARK_PREFIX = KEY_PREFIX + "hh:msgmark:"
MARKET_PRICES_KEY = KEY_PREFIX + "market:prices"
MARKET_REV_KEY = KEY_PREFIX + "market:rev"
MARKET_ADS_KEY = KEY_PREFIX + "market:ads"
POLICIES_KEY = KEY_PREFIX + "app:policies"

_SAVE_IF_UNCHANGED = (
    "local c = redis.call('GET', KEYS[1]) "
    "local h = '' if c then h = redis.sha1hex(c) end "
    "if h ~= ARGV[1] then return 0 end "
    "redis.call('SET', KEYS[1], ARGV[2]) return 1"
)

_COUNT_FAILURE = (
    "local c = redis.call('INCR', KEYS[1]) "
    "if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end "
    "return c"
)


class StorageError(Exception):
    """Online storage could not be read or written."""


class ConflictError(StorageError):
    """Someone else saved first."""


def fingerprint(text: str | None) -> str:
    return "" if text is None else hashlib.sha1(text.encode("utf-8")).hexdigest()


def compress_text(text: str) -> str:
    compressed = zlib.compress(text.encode("utf-8"), level=6)
    return "Z:" + base64.b64encode(compressed).decode("ascii")


def decompress_text(text: str | None) -> str | None:
    if text is None or not text.startswith("Z:"):
        return text
    try:
        raw = zlib.decompress(base64.b64decode(text[2:].encode("ascii")))
        return raw.decode("utf-8")
    except (ValueError, zlib.error, UnicodeDecodeError) as exc:
        raise StorageError("Saved data is damaged and could not be read") from exc


def encode(value, compress: bool = True) -> str:
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return compress_text(text) if compress else text


def decode(text: str | None) -> dict | None:
    """None means nothing saved yet. Reads both 'Z:...' compressed and plain JSON."""
    if text is None:
        return None
    text = decompress_text(text)
    try:
        value = json.loads(text)
    except json.JSONDecodeError as exc:
        raise StorageError("Saved data is damaged and could not be read") from exc
    if not isinstance(value, dict):
        raise StorageError("Saved data has an unexpected format")
    return value


def decode_any(text: str | None):
    """Decode any JSON value (dict, list, etc.) from compressed or plain text."""
    if text is None:
        return None
    text = decompress_text(text)
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise StorageError("Saved data is damaged and could not be read") from exc


class RedisStorage:
    def __init__(self, url: str, token: str):
        self.url = url.rstrip("/")
        self.token = token

    @classmethod
    def from_env(cls):
        for prefix in ("KV_REST_API", "UPSTASH_REDIS_REST"):
            url, token = os.environ.get(f"{prefix}_URL"), os.environ.get(f"{prefix}_TOKEN")
            if url and token:
                return cls(url, token)
        return None

    def _command(self, *parts):
        request = urllib.request.Request(
            self.url,
            data=json.dumps(list(parts)).encode("utf-8"),
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=8) as response:
                reply = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise StorageError(f"Could not reach online storage ({exc})") from exc
        if "error" in reply:
            raise StorageError(f"Online storage refused the request: {reply['error']}")
        return reply.get("result")

    def get(self, key: str) -> str | None:
        return self._command("GET", key)

    def get_many(self, keys: list[str]) -> list[str | None]:
        return self._command("MGET", *keys)

    def save_if_unchanged(self, key: str, expected: str, text: str):
        if self._command("EVAL", _SAVE_IF_UNCHANGED, 1, key, expected, text) != 1:
            raise ConflictError("This was changed on another device")

    def count_failure(self, key: str, window: int) -> int:
        return int(self._command("EVAL", _COUNT_FAILURE, 1, key, window))

    def seconds_left(self, key: str) -> int:
        ttl = self._command("TTL", key)
        return ttl if isinstance(ttl, int) and ttl > 0 else 0

    def delete(self, key: str):
        self._command("DEL", key)

    def set_ex(self, key: str, value: str, ttl: int):
        self._command("SET", key, value, "EX", int(ttl))

    def bump(self, key: str) -> int:
        return int(self._command("INCR", key))


class LocalStorage:
    """File-backed equivalent of RedisStorage for running on one computer and tests."""

    def __init__(self, folder: str):
        self.folder = folder
        self._temp: dict[str, tuple[str, float | None]] = {}
        self._lock = threading.RLock()

    def _path(self, key: str) -> str:
        return os.path.join(self.folder, hashlib.sha256(key.encode("utf-8")).hexdigest()[:40] + ".json")

    def _live(self, key: str):
        item = self._temp.get(key)
        if item and (item[1] is None or item[1] > time.time()):
            return item
        self._temp.pop(key, None)
        return None

    def get(self, key: str) -> str | None:
        with self._lock:
            item = self._live(key)
            if item:
                return item[0]
            try:
                with open(self._path(key), "r", encoding="utf-8") as f:
                    return f.read()
            except OSError:
                return None

    def get_many(self, keys: list[str]) -> list[str | None]:
        return [self.get(k) for k in keys]

    def save_if_unchanged(self, key: str, expected: str, text: str):
        with self._lock:
            if fingerprint(self.get(key)) != expected:
                raise ConflictError("This was changed on another device")
            os.makedirs(self.folder, exist_ok=True)
            path = self._path(key)
            with open(path + ".tmp", "w", encoding="utf-8") as f:
                f.write(text)
            os.replace(path + ".tmp", path)

    def set_ex(self, key: str, value: str, ttl: int):
        with self._lock:
            self._temp[key] = (value, time.time() + ttl)

    def count_failure(self, key: str, window: int) -> int:
        with self._lock:
            item = self._live(key)
            count, expires = (int(item[0]) + 1, item[1]) if item else (1, time.time() + window)
            self._temp[key] = (str(count), expires)
            return count

    def seconds_left(self, key: str) -> int:
        with self._lock:
            item = self._live(key)
            return int(item[1] - time.time()) + 1 if item and item[1] else 0

    def bump(self, key: str) -> int:
        with self._lock:
            item = self._temp.get(key)
            count = (int(item[0]) if item else 0) + 1
            self._temp[key] = (str(count), None)
            return count

    def delete(self, key: str):
        with self._lock:
            self._temp.pop(key, None)
            try:
                os.remove(self._path(key))
            except OSError:
                pass
