# -*- coding: utf-8 -*-
"""极简 HTTP 客户端：stdlib only，带超时、重试、gzip 与证书回退。

刻意不引入 requests：采集器要能在 GitHub Actions 的裸 Python 环境直接跑。
"""

import gzip
import socket
import ssl
import time
import urllib.error
import urllib.request
import zlib

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 StatusPage/1.0"
)

DEFAULT_TIMEOUT = 25
DEFAULT_RETRIES = 2


class FetchError(Exception):
    def __init__(self, message, status=None, transient=False):
        super(FetchError, self).__init__(message)
        self.status = status
        self.transient = transient


class Response(object):
    def __init__(self, status, headers, body, elapsed_ms, url):
        self.status = status
        self.headers = headers
        self.body = body
        self.elapsed_ms = elapsed_ms
        self.url = url

    @property
    def text(self):
        charset = "utf-8"
        ctype = self.headers.get("Content-Type", "") or ""
        for part in ctype.split(";"):
            part = part.strip()
            if part.lower().startswith("charset="):
                charset = part.split("=", 1)[1].strip().strip('"')
        try:
            return self.body.decode(charset, errors="replace")
        except LookupError:
            return self.body.decode("utf-8", errors="replace")

    def json(self):
        import json

        return json.loads(self.text)


def _ssl_contexts():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_REQUIRED
    insecure = ssl.create_default_context()
    insecure.check_hostname = False
    insecure.verify_mode = ssl.CERT_NONE
    return ctx, insecure


def _decode(body, encoding):
    encoding = (encoding or "").lower()
    if encoding == "gzip":
        return gzip.decompress(body)
    if encoding == "deflate":
        try:
            return zlib.decompress(body)
        except zlib.error:
            return zlib.decompress(body, -zlib.MAX_WBITS)
    return body


def fetch(url, accept="application/json, text/html, application/xml, */*",
          timeout=DEFAULT_TIMEOUT, retries=DEFAULT_RETRIES, extra_headers=None):
    """抓取 URL，失败按瞬时错误重试。返回 Response。"""
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": accept,
        "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
        "Accept-Encoding": "gzip, deflate",
        "Cache-Control": "no-cache",
    }
    if extra_headers:
        headers.update(extra_headers)

    ctx, insecure = _ssl_contexts()
    last_error = None
    for attempt in range(retries + 1):
        started = time.time()
        delay = 1.5 * (attempt + 1)
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read()
                body = _decode(raw, resp.headers.get("Content-Encoding"))
                return Response(
                    resp.status,
                    resp.headers,
                    body,
                    int((time.time() - started) * 1000),
                    resp.geturl(),
                )
        except urllib.error.HTTPError as exc:
            body = exc.read() if hasattr(exc, "read") else b""
            transient = exc.code in (408, 425, 429, 500, 502, 503, 504)
            last_error = FetchError(
                "HTTP %s %s" % (exc.code, exc.reason), status=exc.code, transient=transient
            )
            if not transient:
                raise last_error
            retry_after = exc.headers.get("Retry-After") if exc.headers else None
            delay = 2.0
            if retry_after and retry_after.isdigit():
                delay = min(float(retry_after), 15.0)
        except ssl.SSLCertVerificationError as exc:
            last_error = FetchError("TLS 证书校验失败: %s" % exc, transient=False)
            ctx = insecure
        except (urllib.error.URLError, socket.timeout, ConnectionError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            text = str(reason)
            insecure_hint = any(
                k in text for k in ("CERTIFICATE_VERIFY_FAILED", "certificate verify failed")
            )
            if insecure_hint and ctx is not insecure:
                ctx = insecure
                last_error = FetchError("TLS 证书校验失败，已回退", transient=True)
            else:
                last_error = FetchError("连接失败: %s" % text, transient=True)
        if attempt < retries:
            time.sleep(delay)

    raise last_error or FetchError("未知抓取错误")