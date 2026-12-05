"""Where did a clock-in come from? Country + internet provider (ASN) of the client IP.

Data: DB-IP "IP to Country Lite" and "IP to ASN Lite" (CC BY 4.0, attribution: "IP Geolocation by DB-IP",
https://db-ip.com). The server downloads them monthly into DATA_DIR; without them the check falls back to the
address prefix (/24 for IPv4, /48 for IPv6) and no country, and nothing breaks.
"""
import gzip
import ipaddress
import logging
import os
import threading
import time
import urllib.request
from datetime import date

log = logging.getLogger("vc.netinfo")
DATA_DIR = os.environ.get("NETINFO_DIR", "/app/data/netinfo")
_readers: dict = {}
_lock = threading.Lock()


def _open(kind: str):
    path = os.path.join(DATA_DIR, f"dbip-{kind}-lite.mmdb")
    if not os.path.exists(path):
        return None
    try:
        import maxminddb
        st = os.stat(path).st_mtime
        cur = _readers.get(kind)
        if cur and cur[0] == st:
            return cur[1]
        r = maxminddb.open_database(path)
        _readers[kind] = (st, r)
        return r
    except Exception:  # corrupt / missing package: degrade silently
        log.exception("netinfo: cannot open %s", path)
        return None


def is_public(ip: str | None) -> bool:
    try:
        a = ipaddress.ip_address((ip or "").strip())
    except ValueError:
        return False
    return a.is_global


def prefix(ip: str) -> str:
    a = ipaddress.ip_address(ip)
    n = ipaddress.ip_network(f"{ip}/{24 if a.version == 4 else 48}", strict=False)
    return f"NET:{n}"


def lookup(ip: str | None) -> dict | None:
    """{'ip', 'country', 'asn', 'name', 'key'} for a public IP, None for private/unknown addresses."""
    if not is_public(ip):
        return None
    out = {"ip": ip, "country": None, "asn": None, "name": None, "key": prefix(ip)}
    with _lock:
        c, a = _open("country"), _open("asn")
        try:
            if c:
                r = c.get(ip) or {}
                out["country"] = (r.get("country") or {}).get("iso_code")
            if a:
                r = a.get(ip) or {}
                if r.get("autonomous_system_number"):
                    out["asn"] = int(r["autonomous_system_number"])
                    out["name"] = (r.get("autonomous_system_organization") or "")[:120] or None
                    out["key"] = f"AS{out['asn']}"
        except Exception:
            log.exception("netinfo lookup failed")
    return out


def _download(kind: str, month: str) -> bool:
    url = f"https://download.db-ip.com/free/dbip-{kind}-lite-{month}.mmdb.gz"
    tmp = os.path.join(DATA_DIR, f".{kind}.tmp")
    try:
        with urllib.request.urlopen(url, timeout=120) as r, open(tmp, "wb") as f:
            f.write(gzip.decompress(r.read()))
        os.replace(tmp, os.path.join(DATA_DIR, f"dbip-{kind}-lite.mmdb"))
        log.info("netinfo: downloaded %s %s", kind, month)
        return True
    except Exception as ex:
        log.warning("netinfo: %s %s not downloaded (%s)", kind, month, ex)
        return False


def refresh(max_age_days: int = 35):
    """Download this month's files (or last month's) when missing or older than max_age_days."""
    os.makedirs(DATA_DIR, exist_ok=True)
    today = date.today()
    prev = date(today.year - (today.month == 1), (today.month - 2) % 12 + 1, 1)
    for kind in ("country", "asn"):
        path = os.path.join(DATA_DIR, f"dbip-{kind}-lite.mmdb")
        if os.path.exists(path) and time.time() - os.stat(path).st_mtime < max_age_days * 86400:
            continue
        _download(kind, today.strftime("%Y-%m")) or _download(kind, prev.strftime("%Y-%m"))


def start_background_refresh():
    if os.environ.get("NETINFO_DOWNLOAD", "true").lower() != "true":
        return

    def run():
        while True:
            try:
                refresh()
            except Exception:
                log.exception("netinfo refresh")
            time.sleep(86400)
    threading.Thread(target=run, name="netinfo", daemon=True).start()
