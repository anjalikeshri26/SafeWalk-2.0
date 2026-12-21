"""Optional SMTP mail. Without SMTP_HOST the message is written to the server log instead (development only)."""
import logging, os, smtplib
from email.message import EmailMessage

log = logging.getLogger("safewalk.mail")


def smtp_configured():
    return bool(os.environ.get("SMTP_HOST"))


def send_mail(to, subject, body):
    """Returns 'sent', 'console' (not configured, logged) or 'error'."""
    if not smtp_configured():
        log.warning("SMTP not configured. Would send to %s | %s\n%s", to, subject, body)
        print(f"\n[SafeWalk mail - SMTP not configured]\nTo: {to}\nSubject: {subject}\n{body}\n")
        return "console"
    msg = EmailMessage()
    msg["From"] = os.environ.get("SMTP_FROM") or os.environ.get("SMTP_USER", "no-reply@safewalk.local")
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", 587)), timeout=15) as s:
            s.starttls()
            if os.environ.get("SMTP_USER"):
                s.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASSWORD", ""))
            s.send_message(msg)
        return "sent"
    except Exception:
        log.exception("SMTP send failed")
        return "error"
