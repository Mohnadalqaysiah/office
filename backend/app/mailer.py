"""Optional SMTP sender. With no SMTP configured, invitations still work: the admin UI shows
the acceptance link to copy and share (returns False = not emailed)."""
import smtplib
import ssl
from email.message import EmailMessage

from .config import settings


def send_invitation(to: str, org_name: str, link: str) -> bool:
    if not settings.smtp_host or to.endswith(".demo"):
        return False
    msg = EmailMessage()
    msg["Subject"] = f"دعوة للانضمام إلى {org_name} — Virtual Company"
    msg["From"] = settings.smtp_from or settings.smtp_user
    msg["To"] = to
    msg.set_content(f"تمت دعوتك للانضمام إلى مساحة عمل {org_name}.\n\nلقبول الدعوة افتح الرابط التالي (صالح 7 أيام):\n{link}\n\n"
                    f"You have been invited to join {org_name}. Accept here (valid 7 days):\n{link}\n")
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as s:
            s.starttls(context=ssl.create_default_context())
            if settings.smtp_user:
                s.login(settings.smtp_user, settings.smtp_password)
            s.send_message(msg)
        return True
    except Exception:
        return False
