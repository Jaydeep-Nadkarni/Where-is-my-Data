"""SSRF-safe fetcher for privacy policy documents (untrusted URLs).

Rules: http/https only, default ports only (80/443), every resolved address must be public, the TCP
connection goes to the address that was checked (no second DNS lookup, so no DNS rebinding), redirects are
followed manually (max 3) and each hop is re-checked, responses are capped at 2 MB and 10 s, and only
text/html, text/plain and application/xhtml+xml are accepted.
"""
import http.client
import ipaddress
import socket
import ssl
from urllib.parse import urljoin, urlsplit

MAX_BYTES = 2 * 1024 * 1024
TIMEOUT = 10
MAX_REDIRECTS = 3
ALLOWED_TYPES = ("text/html", "text/plain", "application/xhtml+xml")
USER_AGENT = "WhereIsMyData-policy-reader/0.1"


class FetchError(Exception):
    pass


def is_public(ip: str) -> bool:
    a = ipaddress.ip_address(ip)
    if isinstance(a, ipaddress.IPv6Address) and a.ipv4_mapped:
        a = a.ipv4_mapped
    return a.is_global and not (a.is_multicast or a.is_reserved or a.is_loopback or a.is_link_local or a.is_private)


def resolve_public(host: str, port: int, resolver=socket.getaddrinfo) -> str:
    try:
        infos = resolver(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as e:
        raise FetchError(f"cannot resolve {host}") from e
    ips = sorted({i[4][0] for i in infos})
    if not ips:
        raise FetchError(f"cannot resolve {host}")
    bad = [ip for ip in ips if not is_public(ip)]
    if bad:
        raise FetchError(f"{host} resolves to a non-public address")
    return ips[0]


def check_url(url: str):
    u = urlsplit(url)
    if u.scheme not in ("http", "https"):
        raise FetchError("only http and https URLs are allowed")
    if not u.hostname or u.username or u.password:
        raise FetchError("URL must have a host and no credentials")
    default = 443 if u.scheme == "https" else 80
    if (u.port or default) != default:
        raise FetchError("only default ports are allowed")
    return u, default


class _PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, ip, **kw):
        super().__init__(host, **kw)
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


class _PinnedHTTP(http.client.HTTPConnection):
    def __init__(self, host, ip, **kw):
        super().__init__(host, **kw)
        self._ip = ip

    def connect(self):
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


def fetch(url: str, resolver=socket.getaddrinfo, opener=None):
    """Returns (final_url, content_type, text). `opener` is for tests."""
    for _ in range(MAX_REDIRECTS + 1):
        u, port = check_url(url)
        ip = resolve_public(u.hostname, port, resolver)
        if opener:
            status, headers, body = opener(url, ip)
        else:
            cls = _PinnedHTTPS if u.scheme == "https" else _PinnedHTTP
            kw = {"timeout": TIMEOUT, "port": port}
            if u.scheme == "https":
                kw["context"] = ssl.create_default_context()
            conn = cls(u.hostname, ip, **kw)
            try:
                path = (u.path or "/") + (f"?{u.query}" if u.query else "")
                conn.request("GET", path, headers={"User-Agent": USER_AGENT, "Accept": "text/html,text/plain"})
                r = conn.getresponse()
                status, headers = r.status, {k.lower(): v for k, v in r.getheaders()}
                body = r.read(MAX_BYTES + 1) if status == 200 else b""
            except (OSError, http.client.HTTPException) as e:
                raise FetchError(f"could not fetch: {e.__class__.__name__}") from e
            finally:
                conn.close()
        if status in (301, 302, 303, 307, 308):
            loc = headers.get("location")
            if not loc:
                raise FetchError("redirect without location")
            url = urljoin(url, loc)
            continue
        if status != 200:
            raise FetchError(f"server answered {status}")
        ctype = headers.get("content-type", "").split(";")[0].strip().lower()
        if ctype not in ALLOWED_TYPES:
            raise FetchError(f"unsupported content type {ctype or 'none'}")
        if len(body) > MAX_BYTES:
            raise FetchError("document larger than 2 MB")
        return url, ctype, body.decode(_charset(headers.get("content-type", "")), errors="replace")
    raise FetchError("too many redirects")


def _charset(ct: str) -> str:
    for part in ct.split(";")[1:]:
        k, _, v = part.strip().partition("=")
        if k.lower() == "charset" and v:
            try:
                "".encode(v.strip('"'))
                return v.strip('"')
            except LookupError:
                pass
    return "utf-8"
