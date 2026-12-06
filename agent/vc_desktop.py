#!/usr/bin/env python3
"""Injaz (إنجاز) — attendance app for Windows and macOS (simple window, no command line).

First run: paste the 8-character link code from the website ("My devices") and press Link.
Then: Start work / Break / Meeting / Clock out. It starts with the computer (can be turned off).
It never records keystrokes, screen contents, camera or microphone: only clock events, breaks,
meetings, whether the computer is being used (system idle time) and, only if the company policy
allows it, the name of the active application. Uses the same signed protocol as vc_agent.py.
"""
import base64
import json
import os
import platform
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

from nacl.signing import SigningKey

import vc_agent as core

APP = "Injaz"
VERSION = "0.2.0"
DEFAULT_SERVER = "https://office.moshdev.com"
try:  # written by the build workflow (repository variable VC_SERVER_URL)
    with open(os.path.join(getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__))), "build_config.json")) as f:
        DEFAULT_SERVER = json.load(f).get("server") or DEFAULT_SERVER
except Exception:
    pass

ERR_AR = {
    "CODE_INVALID": "الرمز غير صحيح أو انتهت صلاحيته. أنشئ رمزاً جديداً من الموقع.",
    "DEVICE_LIMIT": "وصلت للحد الأقصى من الأجهزة. احذف جهازاً قديماً من الموقع.",
    "DEVICE_PENDING_APPROVAL": "هذا الكمبيوتر بانتظار موافقة مديرك.",
    "DEVICE_REVOKED": "تم إلغاء اعتماد هذا الكمبيوتر. اربطه من جديد.",
    "NETWORK_NOT_APPROVED": "هذه الشبكة غير معتمدة لك. اطلب من مديرك اعتمادها أو اتصل من شبكتك المعتادة.",
    "COUNTRY_NOT_ALLOWED": "تسجيل الحضور غير مسموح من هذه الدولة.",
    "ORG_SUSPENDED": "حساب الشركة موقوف حالياً.",
    "INVALID_TRANSITION": "الحالة الحالية لا تسمح بهذا الإجراء. حدّث الصفحة على الموقع.",
    "CLOCK_SKEW": "ساعة الكمبيوتر غير مضبوطة. فعّل ضبط الوقت تلقائياً.",
    "OFFLINE": "لا يوجد اتصال بالخادم. تحقق من الإنترنت.",
}


class ServerError(Exception):
    def __init__(self, code, message=""):
        super().__init__(message or code)
        self.code = code

    @property
    def arabic(self):
        return ERR_AR.get(self.code, f"تعذّر الإجراء ({self.code})")


def _http_error(e: urllib.error.HTTPError) -> ServerError:
    try:
        d = json.loads(e.read() or b"{}").get("error", {})
        return ServerError(d.get("code") or f"HTTP_{e.code}", d.get("message", ""))
    except Exception:
        return ServerError(f"HTTP_{e.code}")


# ------------------------------------------------------------------ core (no GUI; tested headless)
class Agent:
    STATES = {"OFFLINE": "خارج الدوام", "CLOCKED_OUT": "خارج الدوام", "CLOCKED_IN": "حاضر", "WORKING": "يعمل", "IDLE": "خامل",
              "ON_BREAK": "استراحة", "IN_MEETING": "اجتماع", "AWAY": "بعيد"}

    def __init__(self, home=None):
        if home:
            core.HOME, core.CFG, core.DB = home, os.path.join(home, "config.json"), os.path.join(home, "outbox.sqlite")
        self.cfg = None
        self.client = None
        self.state = "OFFLINE"
        self.since = None
        self.policy = {}
        self.org = ""
        self.idle = False
        self.lock = threading.Lock()
        if os.path.exists(core.CFG):
            with open(core.CFG) as f:
                self.cfg = json.load(f)
            self.client = core.Client(self.cfg)
            self.org = self.cfg.get("organization", "")

    @property
    def linked(self):
        return self.client is not None

    def link(self, server: str, code: str):
        server = server.strip().rstrip("/")
        key = SigningKey.generate()
        body = json.dumps({"code": code.strip().upper().replace(" ", ""), "public_key": base64.b64encode(bytes(key.verify_key)).decode(),
                           "device_name": platform.node() or "Computer", "os": f"{platform.system()} {platform.release()}"[:60],
                           "agent_version": VERSION}).encode()
        req = urllib.request.Request(server + "/agent/v1/enroll", data=body, headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                res = json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise _http_error(e)
        except Exception:
            raise ServerError("OFFLINE")
        os.makedirs(core.HOME, exist_ok=True)
        self.cfg = {"server": server, "device_id": res["device_id"], "organization": res["organization"],
                    "private_key": core._protect(bytes(key))}
        with open(core.CFG, "w") as f:
            json.dump(self.cfg, f)
        try:
            os.chmod(core.CFG, 0o600)
        except Exception:
            pass
        self.client = core.Client(self.cfg)
        self.org = res["organization"]
        return res.get("status", "ACTIVE")

    def unlink(self):
        for p in (core.CFG, core.DB):
            try:
                os.remove(p)
            except Exception:
                pass
        self.cfg = self.client = None
        self.state = "OFFLINE"

    def _call(self, method, path, body=b""):
        try:
            return self.client._signed(method, path, body)
        except urllib.error.HTTPError as e:
            raise _http_error(e)
        except ServerError:
            raise
        except Exception:
            raise ServerError("OFFLINE")

    def check(self):
        """Approved and reachable? Loads the policy. Raises ServerError (e.g. DEVICE_PENDING_APPROVAL)."""
        r = self._call("GET", "/agent/v1/policy")
        self.policy, self.org = r.get("policy", {}), r.get("organization", self.org)
        with self.lock:   # resume where the employee is (e.g. the computer restarted mid-day)
            if r.get("state") and r["state"] != self.state:
                self.state = r["state"]
                try:
                    from datetime import datetime
                    self.since = datetime.fromisoformat(r["since"]).timestamp()
                except Exception:
                    self.since = time.time()
        return r

    def event(self, etype, meta=None):
        """Send one event now (not queued) and return the new state; raises with the server's reason."""
        ev = {"client_event_id": uuid.uuid4().hex, "type": etype, "client_ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "meta": meta or {}}
        res = self._call("POST", "/agent/v1/events", json.dumps({"events": [ev]}).encode())
        r = res["results"][0]
        if r["result"] != "ok":
            raise ServerError(r.get("code", "REJECTED"))
        with self.lock:
            if r.get("state") and r["state"] != self.state:
                self.state, self.since = r["state"], time.time()
        return self.state

    def queue(self, etype, meta=None):
        """Background signals (heartbeat, idle): kept locally when offline and re-sent later."""
        try:
            self.client.send(etype, meta)
        except Exception:
            pass

    def start_work(self):
        self.check()
        if self.state == "AWAY":   # back after a restart / lost connection
            return self.event("employee.device_reconnected")
        if self.state not in ("OFFLINE", "CLOCKED_OUT"):
            return self.state
        self.event("employee.clocked_in")
        self.idle = False
        return self.event("employee.activity_changed", {"activity": "active"})

    def toggle_break(self):
        return self.event("employee.break_ended" if self.state == "ON_BREAK" else "employee.break_started",
                          {} if self.state == "ON_BREAK" else {"kind": "short"})

    def toggle_meeting(self):
        return self.event("employee.meeting_ended" if self.state == "IN_MEETING" else "employee.meeting_started")

    def clock_out(self):
        return self.event("employee.clocked_out")

    def tick(self):
        """Every 30 s while clocked in: heartbeat + system idle detection."""
        if self.state in ("OFFLINE", "CLOCKED_OUT"):
            return
        idle = core.idle_seconds() if self.policy.get("idle_detection", True) else None
        meta = {"input_active": idle is not None and idle < 60}
        if self.policy.get("app_metadata"):
            meta["app"] = core.active_app()
        limit = 60 * int(self.policy.get("idle_minutes", 5))
        try:
            if self.state == "AWAY":
                self.event("employee.device_reconnected")
            if self.state in ("WORKING", "CLOCKED_IN", "IDLE") and idle is not None:
                if idle >= limit and self.state != "IDLE":
                    self.event("employee.idle_detected", {"idle_seconds": int(idle)})
                elif idle < 60 and self.state == "IDLE":
                    self.event("employee.activity_changed", {"activity": "active"})
            self.event("employee.heartbeat", meta)
        except ServerError as e:
            if e.code == "OFFLINE":
                self.queue("employee.heartbeat", meta)


# ------------------------------------------------------------------ start with the computer
def _exe():
    return sys.executable if getattr(sys, "frozen", False) else f'"{sys.executable}" "{os.path.abspath(__file__)}"'


def autostart(enable: bool):
    try:
        if os.name == "nt":
            import winreg
            k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run", 0, winreg.KEY_SET_VALUE)
            if enable:
                winreg.SetValueEx(k, APP, 0, winreg.REG_SZ, f'"{sys.executable}"' if getattr(sys, "frozen", False) else _exe())
            else:
                try:
                    winreg.DeleteValue(k, APP)
                except FileNotFoundError:
                    pass
            return True
        if sys.platform == "darwin":
            p = os.path.expanduser("~/Library/LaunchAgents/com.injaz.attendance.plist")
            if enable:
                exe = sys.executable if getattr(sys, "frozen", False) else sys.executable
                args = [exe] if getattr(sys, "frozen", False) else [exe, os.path.abspath(__file__)]
                os.makedirs(os.path.dirname(p), exist_ok=True)
                items = "".join(f"<string>{a}</string>" for a in args)
                with open(p, "w") as f:
                    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
                            '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>'
                            f'<key>Label</key><string>com.injaz.attendance</string><key>ProgramArguments</key><array>{items}</array>'
                            '<key>RunAtLoad</key><true/></dict></plist>\n')
            elif os.path.exists(p):
                os.remove(p)
            return True
    except Exception:
        return False
    return False


def autostart_enabled() -> bool:
    try:
        if os.name == "nt":
            import winreg
            k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run")
            winreg.QueryValueEx(k, APP)
            return True
        if sys.platform == "darwin":
            return os.path.exists(os.path.expanduser("~/Library/LaunchAgents/com.injaz.attendance.plist"))
    except Exception:
        return False
    return False


# ------------------------------------------------------------------ window
def gui():
    import tkinter as tk
    from tkinter import messagebox

    try:   # one window per computer
        lock = socket.socket()
        lock.bind(("127.0.0.1", 47831))
    except OSError:
        return

    ag = Agent()
    root = tk.Tk()
    root.title("إنجاز · الحضور")
    root.geometry("380x470")
    root.resizable(False, False)
    # Injaz brand: navy window, vanilla text, red primary action
    BG, FG, MUTED, TEAL, AMBER, RED = "#1E2445", "#F3EEE6", "#A9ADC4", "#2EC4A6", "#F0B23C", "#FF3B3B"
    PRIMARY, FIELD, SOFT = "#FF3B3B", "#2A3158", "#2A3158"
    root.configure(bg=BG)
    F = ("Segoe UI", 11) if os.name == "nt" else ("Helvetica", 13)
    FB = (F[0], F[1] + 4, "bold")
    frame = tk.Frame(root, bg=BG)
    frame.pack(fill="both", expand=True, padx=18, pady=16)
    busy = {"on": False}

    def clear():
        for w in frame.winfo_children():
            w.destroy()

    def label(text, color=FG, font=F, **kw):
        w = tk.Label(frame, text=text, bg=BG, fg=color, font=font, justify="right", anchor="e", wraplength=340, **kw)
        w.pack(fill="x", pady=4)
        return w

    def button(text, cmd, color=PRIMARY, fg="#ffffff"):
        w = tk.Button(frame, text=text, command=cmd, bg=color, fg=fg, activebackground=color, font=(F[0], F[1] + 1, "bold"),
                      relief="flat", bd=0, padx=10, pady=9, cursor="hand2", highlightthickness=0)
        w.pack(fill="x", pady=5)
        return w

    def run_bg(fn, done):
        if busy["on"]:
            return
        busy["on"] = True

        def work():
            try:
                r, err = fn(), None
            except ServerError as e:
                r, err = None, e
            except Exception as e:  # unexpected
                r, err = None, ServerError("ERROR", str(e))
            root.after(0, lambda: (busy.__setitem__("on", False), done(r, err)))
        threading.Thread(target=work, daemon=True).start()

    # ---- screens
    def screen_link(msg=None):
        clear()
        label("ربط هذا الكمبيوتر", font=FB)
        label("١. افتح الموقع ثم صفحة \"أجهزتي وتطبيق الحضور\" واضغط \"إنشاء رمز ربط\".\n٢. انسخ الرمز هنا واضغط ربط.", MUTED)
        label("رمز الربط")
        code = tk.Entry(frame, font=(F[0], F[1] + 6), justify="center", bg=FIELD, fg=FG, insertbackground=FG, relief="flat")
        code.pack(fill="x", ipady=8, pady=4)
        code.focus_set()
        adv = tk.Frame(frame, bg=BG)
        srv = tk.Entry(adv, font=F, justify="left", bg=FIELD, fg=FG, insertbackground=FG, relief="flat")
        srv.insert(0, DEFAULT_SERVER)
        out = label(msg or "", RED if msg else MUTED)

        def go():
            out.config(text="جارٍ الربط…", fg=MUTED)
            run_bg(lambda: ag.link(srv.get(), code.get()), lambda st, e: (
                out.config(text=e.arabic, fg=RED) if e else (autostart(True), screen_pending() if st == "PENDING" else screen_home())))
        button("ربط", go)
        code.bind("<Return>", lambda _: go())
        tog = tk.Label(frame, text="عنوان الخادم ▾", bg=BG, fg=MUTED, font=(F[0], F[1] - 2), cursor="hand2")
        tog.pack(anchor="e", pady=(10, 0))
        tog.bind("<Button-1>", lambda _: (adv.pack(fill="x"), srv.pack(fill="x", ipady=4)))

    def screen_pending():
        clear()
        label("⏳ بانتظار موافقة مديرك", AMBER, FB)
        label("تم ربط الكمبيوتر وأُرسل الطلب لمديرك. ستتحول هذه الشاشة تلقائياً بعد الموافقة.", MUTED)
        st = label("", MUTED)

        def poll():
            if not ag.linked:
                return

            def done(r, e):
                if e is None:
                    screen_home()
                elif e.code == "DEVICE_PENDING_APPROVAL":
                    st.config(text="آخر تحقق: " + time.strftime("%H:%M"))
                    root.after(20000, poll)
                elif e.code == "DEVICE_REVOKED":
                    ag.unlink()
                    screen_link("رفض المدير هذا الجهاز أو ألغاه. يمكنك ربطه من جديد.")
                else:
                    st.config(text=e.arabic)
                    root.after(20000, poll)
            run_bg(ag.check, done)
        button("تحقق الآن", poll, SOFT, FG)
        root.after(1000, poll)

    def screen_home(msg=None):
        clear()
        label(ag.org or "إنجاز", font=FB)
        stl = tk.Label(frame, text="", bg=BG, fg=TEAL, font=(F[0], F[1] + 8, "bold"))
        stl.pack(pady=(8, 0))
        tml = label("", MUTED)
        tml.config(anchor="center", justify="center")
        out = label(msg or "", RED)
        working = ag.state not in ("OFFLINE", "CLOCKED_OUT")

        def act(fn, ok_screen=True):
            run_bg(fn, lambda r, e: screen_home(e.arabic if e else None))

        if not working:
            button("بدء العمل (تسجيل الحضور)", lambda: act(ag.start_work))
        else:
            button("إنهاء الاستراحة" if ag.state == "ON_BREAK" else "استراحة", lambda: act(ag.toggle_break), SOFT, FG)
            button("إنهاء الاجتماع" if ag.state == "IN_MEETING" else "اجتماع", lambda: act(ag.toggle_meeting), SOFT, FG)
            button("تسجيل الانصراف", lambda: act(ag.clock_out), "#C42424", "#ffffff")
        var = tk.BooleanVar(value=autostart_enabled())
        tk.Checkbutton(frame, text="يعمل تلقائياً مع تشغيل الكمبيوتر", variable=var, command=lambda: autostart(var.get()),
                       bg=BG, fg=MUTED, selectcolor=BG, activebackground=BG, activeforeground=FG, font=(F[0], F[1] - 1), anchor="e").pack(fill="x", pady=(12, 0))
        label("لا يسجّل ما تكتبه ولا يلتقط الشاشة ولا يستخدم الكاميرا. يعرف فقط إذا كان الكمبيوتر قيد الاستخدام.", MUTED, (F[0], F[1] - 2))

        def refresh():
            if not stl.winfo_exists():
                return
            stl.config(text=Agent.STATES.get(ag.state, ag.state), fg=AMBER if ag.state in ("IDLE", "ON_BREAK", "AWAY") else TEAL)
            if ag.since and working:
                s = int(time.time() - ag.since)
                tml.config(text=f"منذ {s // 3600:02d}:{s % 3600 // 60:02d}")
            root.after(1000, refresh)
        refresh()

    # ---- background heartbeat
    def heartbeat():
        if ag.linked and ag.state not in ("OFFLINE", "CLOCKED_OUT"):
            threading.Thread(target=ag.tick, daemon=True).start()
        root.after(30000, heartbeat)
    root.after(30000, heartbeat)

    def on_close():
        if ag.linked and ag.state not in ("OFFLINE", "CLOCKED_OUT"):
            if messagebox.askyesno("إنجاز", "هل تريد تسجيل الانصراف؟\n\nاختر \"لا\" لإبقاء التطبيق يعمل في الخلفية."):
                try:
                    ag.clock_out()
                except Exception:
                    pass
                root.destroy()
            else:
                root.iconify()
        else:
            root.destroy()
    root.protocol("WM_DELETE_WINDOW", on_close)

    # ---- first screen
    if not ag.linked:
        screen_link()
    else:
        def first(r, e):
            if e is None:
                screen_home()
            elif e.code == "DEVICE_PENDING_APPROVAL":
                screen_pending()
            elif e.code == "DEVICE_REVOKED":
                ag.unlink()
                screen_link("تم إلغاء اعتماد هذا الكمبيوتر. اربطه من جديد.")
            else:
                screen_home(e.arabic)
        run_bg(ag.check, first)
    root.mainloop()


def selftest(path):
    """CI smoke test of the packaged app: window toolkit, crypto, signing, idle-time reading."""
    import tkinter as tk
    r = tk.Tk()
    r.withdraw()
    tk.Label(r, text="إنجاز").pack()
    r.update()
    r.destroy()
    k = SigningKey.generate()
    k.verify_key.verify(k.sign(b"x"))
    with open(path, "w") as f:
        json.dump({"ok": True, "server": DEFAULT_SERVER, "idle": core.idle_seconds(), "protect": core._protect(b"k")[:6]}, f)


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest(sys.argv[sys.argv.index("--selftest") + 1])
    else:
        gui()
