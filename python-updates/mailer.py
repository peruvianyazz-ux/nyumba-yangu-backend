"""
Sends verification and password-reset codes by email. Standard library only.

Set these on Vercel (never put them in the app you give to users):
    Recommended (HTTPS over port 443 — immune to SMTP port blocks/disconnects):
        BREVO_API_KEY   Brevo transactional API key (with SMTP_FROM = verified sender email)
        RESEND_API_KEY  Resend API key (with SMTP_FROM = verified domain sender or onboarding@resend.dev)

    Or SMTP:
        SMTP_USER       the sending account / relay login
        SMTP_PASSWORD   App Password (Gmail) or SMTP key (Brevo: smtp-relay.brevo.com)
        SMTP_HOST       default smtp.gmail.com   (use smtp-relay.brevo.com for Brevo)
        SMTP_PORT       default 587 (STARTTLS); 465 uses SSL
        SMTP_FROM       default SMTP_USER. Display name is added automatically.
        APP_NAME        default "Home manager"

Modes:
    smtp     BREVO_API_KEY, RESEND_API_KEY, or SMTP_USER+SMTP_PASSWORD is set: real emails.
    console  not set, and not on Vercel: the code is printed in the terminal (for testing).
    off      not set, on Vercel: signing up is refused with a clear message.
"""

import json
import os
import smtplib
import ssl
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr, parseaddr


class MailError(Exception):
    """The email could not be sent."""


def _clean_secret(val: str) -> str:
    return (val or "").strip()


def mode() -> str:
    if (
        _clean_secret(os.environ.get("BREVO_API_KEY", ""))
        or _clean_secret(os.environ.get("RESEND_API_KEY", ""))
        or (_clean_secret(os.environ.get("SMTP_USER", "")) and _clean_secret(os.environ.get("SMTP_PASSWORD", "")))
    ):
        return "smtp"
    return "off" if os.environ.get("VERCEL") else "console"


def _send_https_json(url: str, headers: dict[str, str], payload: dict, provider: str):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", **headers}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            if 200 <= resp.status < 300:
                return
            raise MailError(f"Email API error ({provider} HTTP {resp.status})")
    except urllib.error.HTTPError as exc:
        raise MailError(f"Email API rejected ({provider} HTTP {exc.code})") from exc
    except (urllib.error.URLError, OSError) as exc:
        raise MailError(f"Could not reach {provider} ({type(exc).__name__})") from exc


def _send_via_api(msg: EmailMessage, app: str, sender: str) -> bool:
    brevo_key = _clean_secret(os.environ.get("BREVO_API_KEY", ""))
    resend_key = _clean_secret(os.environ.get("RESEND_API_KEY", ""))
    _, sender_email = parseaddr(sender)
    to_email = str(msg["To"])
    subject = str(msg["Subject"])
    text_body = msg.get_content()

    if brevo_key:
        if not sender_email:
            raise MailError("Set SMTP_FROM to your verified Brevo sender email")
        _send_https_json(
            "https://api.brevo.com/v3/smtp/email",
            {"api-key": brevo_key, "Accept": "application/json"},
            {
                "sender": {"name": app, "email": sender_email},
                "to": [{"email": to_email}],
                "subject": subject,
                "textContent": text_body,
            },
            "Brevo",
        )
        return True

    if resend_key:
        from_email = sender_email or "onboarding@resend.dev"
        _send_https_json(
            "https://api.resend.com/emails",
            {"Authorization": f"Bearer {resend_key}", "Accept": "application/json"},
            {
                "from": f"{app} <{from_email}>",
                "to": [to_email],
                "subject": subject,
                "text": text_body,
            },
            "Resend",
        )
        return True

    return False


def _send_once(host: str, port: int, user: str, password: str, msg: EmailMessage):
    ctx = ssl.create_default_context()
    if port == 465:
        server = smtplib.SMTP_SSL(host, port, timeout=12, context=ctx)
        with server:
            server.ehlo()
            server.login(user, password)
            server.send_message(msg)
    else:
        server = smtplib.SMTP(host, port, timeout=12)
        with server:
            server.ehlo()
            server.starttls(context=ctx)
            server.ehlo()
            server.login(user, password)
            server.send_message(msg)


def _deliver(msg: EmailMessage):
    """The only function that touches the network (tests replace it)."""
    app = (os.environ.get("APP_NAME") or "Home manager").strip()
    sender = _clean_secret(os.environ.get("SMTP_FROM", "")) or _clean_secret(os.environ.get("SMTP_USER", ""))
    if _send_via_api(msg, app, sender):
        return

    host = (os.environ.get("SMTP_HOST") or "smtp.gmail.com").strip()
    raw_port = (os.environ.get("SMTP_PORT") or "587").strip()
    try:
        port = int(raw_port)
    except ValueError:
        port = 587
    user = _clean_secret(os.environ.get("SMTP_USER", ""))
    password = _clean_secret(os.environ.get("SMTP_PASSWORD", ""))
    if "gmail.com" in host.lower() and len(password.replace(" ", "")) == 16:
        password = password.replace(" ", "")

    ports = [port]
    if port == 587:
        ports.append(465)
    elif port == 465:
        ports.append(587)

    last_exc: Exception | None = None
    for idx, p in enumerate(ports):
        try:
            _send_once(host, p, user, password, msg)
            return
        except smtplib.SMTPAuthenticationError as exc:
            raise MailError("Email login failed — check SMTP_USER and App Password") from exc
        except (smtplib.SMTPException, OSError) as exc:
            last_exc = exc
            if idx + 1 < len(ports):
                continue
    raise MailError(f"Could not send email ({type(last_exc).__name__})") from last_exc


def send_code(to_email: str, code: str, username: str, minutes: int = 15):
    app = (os.environ.get("APP_NAME") or "Home manager").strip()
    if mode() == "off":
        raise MailError("Email sending is not set up on this server")
    if mode() == "console":
        print(f"[mailer] verification code for {username} <{to_email}>: {code}")
        return
    sender = _clean_secret(os.environ.get("SMTP_FROM", "")) or _clean_secret(os.environ.get("SMTP_USER", "")) or "onboarding@resend.dev"
    msg = EmailMessage()
    msg["Subject"] = f"{code} is your {app} verification code"
    msg["From"] = formataddr((app, sender))
    msg["To"] = to_email
    msg.set_content(
        f"Hello {username},\n\n"
        f"Your {app} verification code is: {code}\n\n"
        f"It expires in {minutes} minutes. If you did not ask for it, ignore this email.\n"
    )
    _deliver(msg)


def send_reset_code(to_email: str, code: str, username: str, minutes: int = 15):
    app = (os.environ.get("APP_NAME") or "Home manager").strip()
    if mode() == "off":
        raise MailError("Email sending is not set up on this server")
    if mode() == "console":
        print(f"[mailer] password reset code for {username} <{to_email}>: {code}")
        return
    sender = _clean_secret(os.environ.get("SMTP_FROM", "")) or _clean_secret(os.environ.get("SMTP_USER", "")) or "onboarding@resend.dev"
    msg = EmailMessage()
    msg["Subject"] = f"{code} is your {app} password reset code"
    msg["From"] = formataddr((app, sender))
    msg["To"] = to_email
    msg.set_content(
        f"Hello {username},\n\n"
        f"Your {app} password reset code is: {code}\n\n"
        f"It expires in {minutes} minutes. If you did not request a password reset, ignore this email.\n"
    )
    _deliver(msg)
