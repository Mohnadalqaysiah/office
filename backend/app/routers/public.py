"""Public website endpoints (no login): the contact form."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select

from ..db import platform_session
from ..models import ContactMessage
from ..ratelimit import limit
from ..tenant import err

router = APIRouter(prefix="/api/v1/public", tags=["public"])
TOPICS = ("GENERAL", "SALES", "SUPPORT", "PARTNERSHIP")


class ContactBody(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=40)
    company: str | None = Field(default=None, max_length=160)
    topic: str = "GENERAL"
    message: str = Field(min_length=10, max_length=4000)
    website: str | None = None          # honeypot: real people leave it empty
    consent: bool = False


@router.post("/contact", status_code=201)
def contact(body: ContactBody, request: Request):
    limit(request, "contact", 5, 3600)
    if body.website:                     # bot: pretend success, store nothing
        return {"ok": True}
    if not body.consent:
        err(422, "CONSENT_REQUIRED")
    if body.topic not in TOPICS:
        err(422, "INVALID_TOPIC")
    with platform_session() as db:
        db.add(ContactMessage(name=body.name.strip(), email=str(body.email), phone=(body.phone or "").strip() or None,
                              company=(body.company or "").strip() or None, topic=body.topic, message=body.message.strip(),
                              ip=request.client.host if request.client else None))
    return {"ok": True}
