"""Send time-limited account links over configured SMTP."""
from email.message import EmailMessage
from html import escape
import logging
import smtplib
import ssl

from .security import error

logger = logging.getLogger(__name__)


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
        message.set_content(f'{instructions}\n\n{link}\n\n{expiration} {unexpected}')
        message.add_alternative(
            f'<p><a href="{escape(link)}">{escape(action)}</a></p>'
            f'<p>{instructions}</p><p>{expiration} {unexpected}</p>',
            subtype='html',
        )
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
