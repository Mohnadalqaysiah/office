"""Database engines and sessions.

* app_engine     -> role vc_app, RLS enforced. Every tenant transaction runs
                    SET LOCAL app.current_org = <org> before any query.
* platform_engine-> role vc_platform (BYPASSRLS). Only used by explicitly privileged,
                    audited code paths: login/identity lookups, invitation token lookup,
                    device signature lookup, background sweeps, platform admin.
"""
from contextlib import contextmanager
import uuid

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from .config import settings

app_engine = create_engine(settings.database_url_app, pool_pre_ping=True, pool_size=10, max_overflow=20)
platform_engine = create_engine(settings.database_url_platform, pool_pre_ping=True, pool_size=5, max_overflow=10)

AppSession = sessionmaker(app_engine, expire_on_commit=False)
PlatformSession = sessionmaker(platform_engine, expire_on_commit=False)


def set_tenant(db: Session, org_id: uuid.UUID | str):
    # transaction-local; a pooled connection can never leak it to the next request
    db.execute(text("SELECT set_config('app.current_org', :v, true)"), {"v": str(org_id)})


@contextmanager
def tenant_session(org_id):
    db = AppSession()
    try:
        db.begin()
        set_tenant(db, org_id)
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@contextmanager
def platform_session():
    db = PlatformSession()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
