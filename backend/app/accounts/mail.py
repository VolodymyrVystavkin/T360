"""Send time-limited account links over configured SMTP."""
from email.message import EmailMessage
from email.utils import make_msgid
from html import escape
import logging
from pathlib import Path
import smtplib
import ssl

from .security import error

logger = logging.getLogger(__name__)


def _read_brand_mark() -> bytes | None:
    packaged = Path(__file__).resolve().with_name('t360-mark.png')
    # An unpackaged checkout uses the same asset as the browser.
    checkout = packaged.parents[3] / 'frontend/public/favicon-32x32.png'
    for path in (packaged, checkout):
        try:
            return path.read_bytes()
        except OSError:
            continue
    return None


def require_email(settings):
    if not settings.smtp_host:
        raise error(503, 'email_unavailable', 'Account email is temporarily unavailable.')


def send_account_email(settings, recipient, purpose, raw_token):
    route = 'verify-email' if purpose == 'verify' else 'reset-password'
    action = 'Verify your email' if purpose == 'verify' else 'Reset your password'
    message = EmailMessage()
    try:
        message['Subject'] = f'{action} for T360'
        message['From'] = settings.smtp_sender
        message['To'] = recipient
        link = f'{settings.public_origin}/#/{route}?token={raw_token}'
        expires = '24 hours' if purpose == 'verify' else '30 minutes'
        instructions = ('Open the link and select Verify email in T360.' if purpose == 'verify'
                        else 'Open the link to choose a new password in T360.')
        expiration = f'This link expires in {expires} and can be used once.'
        unexpected = 'If you did not request it, you can ignore this email.'
        mark = _read_brand_mark()
        mark_id = make_msgid(domain='t360') if mark else None
        image = (f'<img src="cid:{mark_id[1:-1]}" alt="" width="32" height="32" '
                 'style="vertical-align:middle;margin-right:8px">' if mark_id else '')
        message.set_content(f'Tolerance 360\n\n{instructions}\n\n{link}\n\n{expiration} {unexpected}')
        message.add_alternative(
            f'<p>{image}<strong>Tolerance 360</strong></p>'
            f'<p><a href="{escape(link)}">{escape(action)}</a></p>'
            f'<p>{instructions}</p><p>{expiration} {unexpected}</p>',
            subtype='html',
        )
        if mark and mark_id:
            message.get_payload()[-1].add_related(mark, maintype='image', subtype='png', cid=mark_id)
        tls = ssl.create_default_context()
        smtp = (smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=8, context=tls)
                if settings.smtp_security == 'tls' else
                smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=8))
        with smtp as connection:
            if settings.smtp_security == 'starttls':
                connection.starttls(context=tls)
            if settings.smtp_user:
                connection.login(settings.smtp_user, settings.smtp_password or '')
            connection.send_message(message)
    except (OSError, ValueError, smtplib.SMTPException):
        logger.warning('Account email delivery failed. Check SMTP configuration.')
