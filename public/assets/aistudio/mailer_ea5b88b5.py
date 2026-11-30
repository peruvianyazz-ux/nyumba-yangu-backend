"""
Sends the verification code by email. Standard library only.

Set these on Vercel (never put them in the app you give to users):
    SMTP_USER       the sending account, e.g. yourapp.verify@gmail.com
    SMTP_PASSWORD   its App Password (Gmail: Google Account > Security > App passwords)
    SMTP_HOST       default smtp.gmail.com   (use smtp-relay.brevo.com for Brevo later)
    SMTP_PORT       default 587 (STARTTLS); 465 uses SSL
    SMTP_FROM       default SMTP_USER. Display name is added automatically.
    APP_NAME        default "Home manager"

Modes:
    smtp     SMTP_USER and SMTP_PASSWORD are set: real emails.
    console  not set, and not on Vercel: the code is printed in the terminal (for testing).
    off      not set, on Vercel: signing up is refused with a clear message.
"""

import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr


class MailError(Exception):
    """The email could not be sent."""


def mode() -> str:
    if os.environ.get("SMTP_USER") and os.environ.get("SMTP_PASSWORD"):
        return "smtp"
    return "off" if os.environ.get("VERCEL") else "console"


def _deliver(msg: EmailMessage):
    """The only function that touches the network (tests replace it)."""
    host = os.environ.get("SMTP_HOST") or "smtp.gmail.com"
    port = int(os.environ.get("SMTP_PORT") or 587)
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(host, port, timeout=10, context=ssl.create_default_context())
        else:
            server = smtplib.SMTP(host, port, timeout=10)
        with server:
            if port != 465:
                server.starttls(context=ssl.create_default_context())
            server.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
            server.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(f"Could not send email ({type(exc).__name__})") from exc


def send_code(to_email: str, code: str, username: str, minutes: int = 15):
    app = os.environ.get("APP_NAME") or "Home manager"
    if mode() == "off":
        raise MailError("Email sending is not set up on this server")
    if mode() == "console":
        print(f"[mailer] verification code for {username} <{to_email}>: {code}")
        return
    sender = os.environ.get("SMTP_FROM") or os.environ["SMTP_USER"]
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
