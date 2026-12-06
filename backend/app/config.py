from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # three DB roles: owner (migrations), app (RLS enforced), platform (BYPASSRLS, privileged + audited)
    database_url_owner: str = "postgresql+psycopg://vc_owner:vc_owner@localhost:5432/vc"
    database_url_app: str = "postgresql+psycopg://vc_app:vc_app@localhost:5432/vc"
    database_url_platform: str = "postgresql+psycopg://vc_platform:vc_platform@localhost:5432/vc"

    jwt_secret: str = "dev-only-change-me-0123456789abcdef0123456789abcdef"
    access_minutes: int = 30
    refresh_days: int = 14
    public_url: str = "http://localhost:8000"
    cookie_secure: bool = False

    platform_admin_email: str = "admin@vcompany.app"
    platform_admin_password: str = "ChangeMe-Admin-2026"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""

    heartbeat_expiry_seconds: int = 90
    # voice: TURN relay (coturn, docker compose profile "voice"); empty = STUN only
    turn_urls: str = ""          # e.g. "stun:office.example.com:3478,turn:office.example.com:3478?transport=udp,turn:office.example.com:3478?transport=tcp"
    turn_secret: str = ""
    static_dir: str = "static"
    run_background: bool = True
    show_demo_accounts: bool = True   # lists demo (.demo) accounts on the landing page; set false in production
    demo_password_hint: str = "Demo-2026!"


settings = Settings()
