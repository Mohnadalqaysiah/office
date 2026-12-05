#!/usr/bin/env python3
"""Virtual Company — desktop attendance agent (MVP, Python).

Transparent by design: it prints every event it sends. It never records keystrokes, screen
contents, camera or microphone. It only knows: clock in/out, breaks, meetings, whether the
computer has had ANY input recently (system idle time), and — only if your company's policy
enables it — the name of the active application.

Usage:
    pip install pynacl
    python vc_agent.py enroll https://office.example.com ABCD234XYZ   # code from "My devices"
    python vc_agent.py run                                              # clock in and start
    python vc_agent.py status

Commands while running:  b = break start/end · m = meeting start/end · q = clock out and quit
Events are queued in a local SQLite file and re-sent when the connection comes back.
"""
import base64
import hashlib
import json
import os
import platform
import queue
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

try:
    from nacl.signing import SigningKey
except ImportError:
    print("Missing dependency: pip install pynacl")
    sys.exit(1)

VERSION = "0.1.0"
HOME = os.path.join(os.path.expanduser("~"), ".vc_agent")
CFG = os.path.join(HOME, "config.json")
DB = os.path.join(HOME, "outbox.sqlite")


# ------------------------------------------------------------------ secret storage
def _protect(data: bytes) -> str:
    """Windows: DPAPI (bound to the current user). Elsewhere: file with 0600 permissions."""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        class BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
        inp = BLOB(len(data), ctypes.create_string_buffer(data, len(data)))
        out = BLOB()
        if ctypes.windll.crypt32.CryptProtectData(ctypes.byref(inp), None, None, None, None, 0, ctypes.byref(out)):
            enc = ctypes.string_at(out.pbData, out.cbData)
            ctypes.windll.kernel32.LocalFree(out.pbData)
            return "dpapi:" + base64.b64encode(enc).decode()
    return "raw:" + base64.b64encode(data).decode()


def _unprotect(s: str) -> bytes:
    kind, b = s.split(":", 1)
    data = base64.b64decode(b)
    if kind == "dpapi":
        import ctypes
        from ctypes import wintypes

        class BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
        inp = BLOB(len(data), ctypes.create_string_buffer(data, len(data)))
        out = BLOB()
        ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(inp), None, None, None, None, 0, ctypes.byref(out))
        raw = ctypes.string_at(out.pbData, out.cbData)
        ctypes.windll.kernel32.LocalFree(out.pbData)
        return raw
    return data


def load_cfg():
    if not os.path.exists(CFG):
        print("Not enrolled. Run: python vc_agent.py enroll <server-url> <code>")
        sys.exit(1)
    with open(CFG) as f:
        return json.load(f)


# ------------------------------------------------------------------ system signals
def idle_seconds() -> float | None:
    """Seconds since the last keyboard/mouse input on this computer (no content is read)."""
    try:
        if os.name == "nt":
            import ctypes

            class LASTINPUTINFO(ctypes.Structure):
                _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
            li = LASTINPUTINFO()
            li.cbSize = ctypes.sizeof(li)
            ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li))
            return (ctypes.windll.kernel32.GetTickCount() - li.dwTime) / 1000.0
        if sys.platform == "darwin":
            out = subprocess.run(["ioreg", "-c", "IOHIDSystem"], capture_output=True, text=True, timeout=3).stdout
            for line in out.splitlines():
                if "HIDIdleTime" in line:
                    return int(line.split("=")[-1].strip()) / 1e9
        out = subprocess.run(["xprintidle"], capture_output=True, text=True, timeout=3)
        if out.returncode == 0:
            return int(out.stdout.strip()) / 1000.0
    except Exception:
        pass
    return None


def active_app() -> str | None:
    """Name of the foreground application only (never window contents). Used only if policy allows."""
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes
            hwnd = ctypes.windll.user32.GetForegroundWindow()
            pid = wintypes.DWORD()
            ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid.value)
            buf = ctypes.create_unicode_buffer(260)
            size = wintypes.DWORD(260)
            ctypes.windll.kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size))
            ctypes.windll.kernel32.CloseHandle(h)
            return os.path.basename(buf.value).replace(".exe", "") or None
        if sys.platform == "darwin":
            out = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of first process whose frontmost is true'],
                                 capture_output=True, text=True, timeout=3)
            return out.stdout.strip() or None
    except Exception:
        pass
    return None


# ------------------------------------------------------------------ transport
class Client:
    def __init__(self, cfg):
        self.server = cfg["server"].rstrip("/")
        self.device_id = cfg["device_id"]
        self.key = SigningKey(_unprotect(cfg["private_key"]))
        os.makedirs(HOME, exist_ok=True)
        self.db = sqlite3.connect(DB, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, body TEXT, created REAL)")
        self.db.commit()
        self.lock = threading.Lock()

    def _signed(self, method, path, body: bytes):
        ts, nonce = str(int(time.time())), secrets.token_hex(12)
        msg = f"{method}\n{path}\n{ts}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()
        sig = base64.b64encode(self.key.sign(msg).signature).decode()
        req = urllib.request.Request(self.server + path, data=body if method != "GET" else None, method=method, headers={
            "X-Device-Id": self.device_id, "X-Timestamp": ts, "X-Nonce": nonce, "X-Signature": sig,
            "content-type": "application/json", "user-agent": f"vc-agent/{VERSION}"})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read() or b"{}")

    def policy(self):
        return self._signed("GET", "/agent/v1/policy", b"")

    def send(self, etype, meta=None):
        ev = {"client_event_id": uuid.uuid4().hex, "type": etype, "client_ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "meta": meta or {}}
        with self.lock:
            self.db.execute("INSERT INTO outbox VALUES (?,?,?)", (ev["client_event_id"], json.dumps(ev), time.time()))
            self.db.commit()
        print(f"  → {time.strftime('%H:%M:%S')} {etype} {json.dumps(meta or {}, ensure_ascii=False)}")
        return self.flush()

    def flush(self):
        with self.lock:
            rows = self.db.execute("SELECT id, body FROM outbox ORDER BY created LIMIT 200").fetchall()
        if not rows:
            return True
        events = [json.loads(b) for _, b in rows]
        if len(events) > 1:
            for e in events:
                e["meta"]["buffered"] = True
        try:
            res = self._signed("POST", "/agent/v1/events", json.dumps({"events": events}).encode())
        except urllib.error.HTTPError as e:
            if e.code in (401, 423):
                print(f"  ! server refused ({e.code}): device revoked or company workspace suspended")
            else:
                print(f"  ! server error {e.code} — events kept locally and will be re-sent")
            return False
        except Exception:
            print("  ! offline — events kept locally and will be re-sent")
            return False
        with self.lock:
            self.db.executemany("DELETE FROM outbox WHERE id = ?", [(r[0],) for r in rows])
            self.db.commit()
        for r in res.get("results", []):
            if r["result"] != "ok":
                print(f"  · server rejected {r.get('code')}")
        return True


# ------------------------------------------------------------------ commands
def enroll(server, code, name=None):
    key = SigningKey.generate()
    body = json.dumps({"code": code, "public_key": base64.b64encode(bytes(key.verify_key)).decode(),
                       "device_name": name or platform.node(), "os": f"{platform.system()} {platform.release()}", "agent_version": VERSION}).encode()
    req = urllib.request.Request(server.rstrip("/") + "/agent/v1/enroll", data=body, headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read())
    except urllib.error.HTTPError as e:
        print("Enrollment failed:", e.code, e.read().decode()[:200])
        sys.exit(1)
    os.makedirs(HOME, exist_ok=True)
    with open(CFG, "w") as f:
        json.dump({"server": server, "device_id": res["device_id"], "organization": res["organization"],
                   "private_key": _protect(bytes(key))}, f)
    try:
        os.chmod(CFG, 0o600)
    except Exception:
        pass
    print(f"Enrolled this device for {res['organization']}.")
    print("Policy (what this agent will send):", json.dumps(res["policy"], ensure_ascii=False))


def run():
    cfg = load_cfg()
    c = Client(cfg)
    pol = c.policy()
    p = pol["policy"]
    print(f"Virtual Company agent {VERSION} — {pol['organization']}")
    print("Monitoring is ACTIVE and visible. Collected:", ", ".join(k for k, v in p.items() if v is True) or "attendance only")
    print("Never collected: keystroke contents, screenshots, camera, microphone.\n")
    c.send("employee.clocked_in")
    c.send("employee.activity_changed", {"activity": "active"})
    state = {"break": False, "meeting": False, "idle": False, "quit": False}
    idle_limit = 60 * int(p.get("idle_minutes", 5))
    cmds: queue.Queue = queue.Queue()

    def reader():
        for line in sys.stdin:
            cmds.put(line.strip().lower())
    threading.Thread(target=reader, daemon=True).start()
    print("Commands: b = break · m = meeting · q = clock out\n")
    last_hb = 0.0
    while not state["quit"]:
        try:
            cmd = cmds.get(timeout=1)
        except queue.Empty:
            cmd = None
        if cmd == "b":
            state["break"] = not state["break"]
            c.send("employee.break_started" if state["break"] else "employee.break_ended", {"kind": "short"} if state["break"] else {})
        elif cmd == "m":
            state["meeting"] = not state["meeting"]
            c.send("employee.meeting_started" if state["meeting"] else "employee.meeting_ended")
        elif cmd == "q":
            c.send("employee.clocked_out")
            state["quit"] = True
            break
        now = time.time()
        if now - last_hb >= 30:
            last_hb = now
            idle = idle_seconds() if p.get("idle_detection", True) else None
            meta = {"input_active": idle is not None and idle < 60}
            if p.get("app_metadata"):
                meta["app"] = active_app()
            if not state["break"] and not state["meeting"] and idle is not None:
                if idle >= idle_limit and not state["idle"]:
                    state["idle"] = True
                    c.send("employee.idle_detected", {"idle_seconds": int(idle)})
                elif idle < 60 and state["idle"]:
                    state["idle"] = False
                    c.send("employee.activity_changed", {"activity": "active"})
            c.send("employee.heartbeat", meta)
    print("Clocked out. Bye.")


def status():
    cfg = load_cfg()
    c = Client(cfg)
    pending = c.db.execute("SELECT count(*) FROM outbox").fetchone()[0]
    print(json.dumps({"server": cfg["server"], "organization": cfg.get("organization"), "device_id": cfg["device_id"],
                      "queued_offline_events": pending, "policy": c.policy()["policy"]}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["enroll"] and len(a) >= 3:
        enroll(a[1], a[2], a[3] if len(a) > 3 else None)
    elif a[:1] == ["run"]:
        run()
    elif a[:1] == ["status"]:
        status()
    else:
        print(__doc__)
