from email import message_from_bytes, policy
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.accounts import mail
from app.accounts.settings import Settings


@pytest.mark.parametrize(('purpose', 'route', 'action'), [
    ('verify', 'verify-email', 'Verify your email'),
    ('reset', 'reset-password', 'Reset your password'),
])
def test_account_email_uses_the_browser_brand_mark(monkeypatch, purpose, route, action):
    smtp = MagicMock()
    monkeypatch.setattr(mail.smtplib, 'SMTP', smtp)
    settings = Settings(public_origin='https://app.example.com', smtp_host='fake.example.com')
    mail.send_account_email(settings, 'engineer@example.com', purpose, 'test-token')

    connection = smtp.return_value.__enter__.return_value
    connection.starttls.assert_called_once()
    connection.send_message.assert_called_once()
    wire_message = connection.send_message.call_args.args[0].as_bytes()
    message = message_from_bytes(wire_message, policy=policy.default)
    assert message['Subject'] == f'{action} for T360'
    link = f'https://app.example.com/#/{route}?token=test-token'
    plain = message.get_body(('plain',)).get_content()
    html = message.get_body(('html',)).get_content()
    assert 'Tolerance 360' in plain and link in plain
    assert '<strong>Tolerance 360</strong>' in html and f'href="{link}"' in html
    image = next(part for part in message.walk() if part.get_content_type() == 'image/png')
    assert image.get_content_disposition() == 'inline'
    assert f'src="cid:{image["Content-ID"][1:-1]}"' in html
    public_icon = Path(__file__).resolve().parents[2] / 'frontend/public/favicon-32x32.png'
    assert image.get_payload(decode=True) == public_icon.read_bytes()


def test_account_email_can_be_delivered_when_the_mark_is_unavailable(monkeypatch):
    smtp = MagicMock()
    monkeypatch.setattr(mail.smtplib, 'SMTP', smtp)
    monkeypatch.setattr(mail, '_read_brand_mark', lambda: None)
    settings = Settings(public_origin='https://app.example.com', smtp_host='fake.example.com')
    mail.send_account_email(settings, 'engineer@example.com', 'verify', 'test-token')

    connection = smtp.return_value.__enter__.return_value
    connection.send_message.assert_called_once()
    message = connection.send_message.call_args.args[0]
    html = message.get_body(('html',)).get_content()
    assert '<strong>Tolerance 360</strong>' in html
    assert 'href="https://app.example.com/#/verify-email?token=test-token"' in html
    assert all(part.get_content_maintype() != 'image' for part in message.walk())
