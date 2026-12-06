import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from . import background, netinfo
from .config import settings
from .db import platform_session
from .models import PlatformStaff, SubscriptionPlan, User
from .presence import hub
from .routers import agent, attendance, auth, avatar, comm, office, org, people, platform, public, security, ws
from .security import hash_password


def bootstrap_platform_admin():
    with platform_session() as db:
        email = settings.platform_admin_email.lower()
        u = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if not u:
            u = User(email=email, full_name="Platform Admin", password_hash=hash_password(settings.platform_admin_password))
            db.add(u)
            db.flush()
        if not db.get(PlatformStaff, u.id):
            db.add(PlatformStaff(user_id=u.id, role="PLATFORM_SUPER_ADMIN"))


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.public_url.startswith("https") and settings.jwt_secret.startswith("dev-only"):
        raise RuntimeError("Refusing to start: set a strong JWT_SECRET for production")
    hub.loop = asyncio.get_running_loop()
    await asyncio.to_thread(bootstrap_platform_admin)
    task = asyncio.create_task(background.loop()) if settings.run_background else None
    if settings.run_background:
        netinfo.start_background_refresh()
    yield
    if task:
        task.cancel()


app = FastAPI(title="Injaz API", version="0.1.0", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/v1/openapi.json")


@app.exception_handler(HTTPException)
async def http_err(request: Request, exc: HTTPException):
    d = exc.detail if isinstance(exc.detail, dict) else {"code": str(exc.detail), "message": str(exc.detail)}
    return JSONResponse({"error": d}, status_code=exc.status_code, headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def val_err(request: Request, exc: RequestValidationError):
    return JSONResponse({"error": {"code": "VALIDATION_ERROR", "message": "Invalid input",
                                   "details": [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]}}, status_code=422)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    r = await call_next(request)
    r.headers.setdefault("X-Content-Type-Options", "nosniff")
    r.headers.setdefault("Referrer-Policy", "same-origin")
    r.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return r


for r in (auth, people, org, office, attendance, security, comm, avatar, agent, ws, platform, public):
    app.include_router(r.router)


@app.get("/api/v1/health")
def health():
    return {"ok": True}


@app.get("/api/v1/plans/public")
def public_plans():
    with platform_session() as db:
        return {"items": [{"key": p.key, "name_ar": p.name_ar, "name_en": p.name_en, "price_monthly": p.price_monthly,
                           "currency": p.currency, "unit": p.unit, "entitlements": p.entitlements}
                          for p in db.execute(select(SubscriptionPlan).where(SubscriptionPlan.is_public.is_(True),
                                                                             SubscriptionPlan.is_active.is_(True))
                                              .order_by(SubscriptionPlan.sort)).scalars()]}


@app.get("/api/v1/demo/accounts")
def demo_accounts():
    """Only clearly-declared demo companies (settings.demo = true) and only when enabled by config."""
    if not settings.show_demo_accounts:
        return {"accounts": []}
    from .models import Membership, Organization, Role
    with platform_session() as db:
        rows = db.execute(select(Organization, User, Role).join(Membership, Membership.organization_id == Organization.id)
                          .join(User, User.id == Membership.user_id).join(Role, Role.id == Membership.role_id)
                          .where(User.is_demo.is_(True), Membership.status == "ACTIVE").order_by(Organization.created_at, Role.rank.desc())).all()
        out = [{"company": o.name, "email": u.email, "name": u.full_name, "role": r.name_ar}
               for o, u, r in rows if (o.settings or {}).get("demo")]
    return {"accounts": out, "password_hint": settings.demo_password_hint}


# ------------------------------------------------------------------ front-end (built SPA) + 3D assets
import mimetypes  # noqa: E402
mimetypes.add_type("application/manifest+json", ".webmanifest")
static = settings.static_dir
if os.path.isdir(static):
    if os.path.isdir(os.path.join(static, "assets")):
        app.mount("/assets", StaticFiles(directory=os.path.join(static, "assets")), name="assets")
    if os.path.isdir(os.path.join(static, "models")):
        app.mount("/models", StaticFiles(directory=os.path.join(static, "models")), name="models")
    if os.path.isdir(os.path.join(static, "downloads")):
        app.mount("/downloads", StaticFiles(directory=os.path.join(static, "downloads")), name="downloads")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith(("api/", "platform/v1", "agent/", "ws")):
            raise HTTPException(404, {"code": "NOT_FOUND"})
        f = os.path.join(static, path)
        if path and os.path.isfile(f) and os.path.realpath(f).startswith(os.path.realpath(static)):
            return FileResponse(f)
        return FileResponse(os.path.join(static, "index.html"), headers={"Cache-Control": "no-cache"})
