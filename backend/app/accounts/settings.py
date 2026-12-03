"""Authentication configuration. Development HTTP is restricted to loopback."""
from dataclasses import dataclass, field
from functools import lru_cache
import os
from secrets import token_urlsafe
from urllib.parse import urlsplit
from uuid import UUID

from sqlalchemy.engine import URL, make_url


def integer(name, default, minimum, maximum):
    value = int(os.getenv(name, str(default)))
    if not minimum <= value <= maximum:
        raise ValueError(f'{name} must be between {minimum} and {maximum}.')
    return value


def origin(value):
    parts = urlsplit(value)
    if (parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password
            or parts.path not in ('', '/') or parts.query or parts.fragment):
        raise ValueError('Set an exact HTTP or HTTPS application origin.')
    return f'{parts.scheme}://{parts.netloc}'


@dataclass(frozen=True)
class ProviderCredentials:
    client_id: str
    client_secret: str = field(repr=False)
    tenant: str | None = None


@dataclass(frozen=True)
class Settings:
    database_url: URL | None = field(default=None, repr=False)
    public_origin: str = 'http://localhost:4200'
    development: bool = False
    csrf_secret: str = field(default_factory=lambda: token_urlsafe(32), repr=False)
    development_origins: tuple[str, ...] = ()
    development_mail_inbox: str | None = None
    session_hours: int = 12
    idle_minutes: int = 30
    remember_days: int = 30
    remember_idle_days: int = 7
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_security: str = 'starttls'
    smtp_sender: str = 'T360 <accounts@localhost>'
    smtp_user: str | None = None
    smtp_password: str | None = field(default=None, repr=False)
    pwned_passwords: bool = False
    google: ProviderCredentials | None = None
    microsoft: ProviderCredentials | None = None
    terms_version: str | None = None
    terms_url: str | None = None

    @property
    def secure_cookies(self):
        return not self.development or self.public_origin.startswith('https://')

    @property
    def session_cookie(self):
        return '__Host-t360-session' if self.secure_cookies else 't360-session'

    @property
    def browser_cookie(self):
        return '__Host-t360-browser' if self.secure_cookies else 't360-browser'

    @property
    def browser_origins(self):
        allowed = (self.public_origin, *self.development_origins)
        public = urlsplit(self.public_origin)
        if self.development and public.scheme == 'http' and public.hostname in ('localhost', '127.0.0.1'):
            alias = '127.0.0.1' if public.hostname == 'localhost' else 'localhost'
            port = f':{public.port}' if public.port not in (None, 80) else ''
            allowed += (f'http://{alias}{port}',)
        return allowed


def database_url():
    configured = os.getenv('DATABASE_URL')
    if configured:
        url = make_url(configured)
        if url.drivername in ('postgres', 'postgresql'):
            url = url.set(drivername='postgresql+psycopg')
        if url.drivername != 'postgresql+psycopg':
            raise ValueError('DATABASE_URL must use PostgreSQL with psycopg.')
        return url
    host = os.getenv('T360_DB_HOST')
    if not host:
        return None
    password = os.environ['T360_DB_PASSWORD']
    if os.getenv('T360_AUTH_ENV') != 'development' and password == 't360-local-development':
        raise ValueError('Set a non-development database password for production.')
    return URL.create('postgresql+psycopg', username=os.getenv('T360_DB_USER', 't360'), password=password,
                      host=host, port=integer('T360_DB_PORT', 5432, 1, 65535),
                      database=os.getenv('T360_DB_NAME', 't360'))


def credentials(provider):
    prefix = f'T360_{provider.upper()}'
    identity, secret = os.getenv(f'{prefix}_CLIENT_ID'), os.getenv(f'{prefix}_CLIENT_SECRET')
    tenant = os.getenv(f'{prefix}_TENANT_ID') if provider == 'microsoft' else None
    if not (identity or secret or tenant):
        return None
    if not identity or not secret or (provider == 'microsoft' and not tenant):
        raise ValueError(f'Configure the complete {provider} OIDC credentials.')
    return ProviderCredentials(identity, secret, str(UUID(tenant)) if tenant else None)


@lru_cache
def get_settings():
    url = database_url()
    mode = os.getenv('T360_AUTH_ENV', 'production')
    if mode not in ('development', 'production'):
        raise ValueError('T360_AUTH_ENV must be development or production.')
    development = mode == 'development'
    public = origin(os.getenv('T360_PUBLIC_ORIGIN', 'http://localhost:4200'))
    extra = tuple(origin(value.strip()) for value in
                  os.getenv('T360_DEVELOPMENT_ORIGINS', '').split(',') if value.strip())
    loopback = {'localhost', '127.0.0.1', '::1'}
    csrf_secret = os.getenv('T360_CSRF_SECRET')
    if url and not development and (not public.startswith('https://') or len(csrf_secret or '') < 32):
        raise ValueError('Production authentication requires an HTTPS origin and a strong T360_CSRF_SECRET.')
    if url and extra and not development:
        raise ValueError('Additional browser origins are available for loopback development.')
    if url and development and any(urlsplit(item).hostname not in loopback for item in (public, *extra)):
        raise ValueError('Use production authentication settings for a non-loopback origin.')
    inbox = os.getenv('T360_DEVELOPMENT_MAIL_INBOX')
    development_mail_inbox = origin(inbox) if development and inbox else None
    if development_mail_inbox and urlsplit(development_mail_inbox).hostname not in loopback:
        raise ValueError('Use a loopback URL for the development mail inbox.')
    smtp_security = os.getenv('T360_SMTP_SECURITY', 'starttls')
    if smtp_security not in ('plain', 'starttls', 'tls') or (smtp_security == 'plain' and not development):
        raise ValueError('SMTP requires TLS outside loopback development.')
    terms_version = os.getenv('T360_TERMS_VERSION') or None
    terms_url = os.getenv('T360_TERMS_URL') or None
    if bool(terms_version) != bool(terms_url):
        raise ValueError('Configure both the terms version and its public URL.')
    if terms_url:
        terms = urlsplit(terms_url)
        if terms.scheme != 'https' or not terms.hostname or terms.username or terms.password:
            raise ValueError('Set an HTTPS URL for the terms.')
    return Settings(
        database_url=url, public_origin=public, development=development, development_origins=extra,
        development_mail_inbox=development_mail_inbox,
        csrf_secret=csrf_secret or token_urlsafe(32),
        session_hours=integer('T360_SESSION_HOURS', 12, 1, 24),
        idle_minutes=integer('T360_SESSION_IDLE_MINUTES', 30, 1, 240),
        remember_days=integer('T360_REMEMBER_DAYS', 30, 1, 90),
        remember_idle_days=integer('T360_REMEMBER_IDLE_DAYS', 7, 1, 30),
        smtp_host=os.getenv('T360_SMTP_HOST') or None,
        smtp_port=integer('T360_SMTP_PORT', 587, 1, 65535),
        smtp_security=smtp_security, smtp_sender=os.getenv('T360_SMTP_SENDER', 'T360 <accounts@localhost>'),
        smtp_user=os.getenv('T360_SMTP_USER'), smtp_password=os.getenv('T360_SMTP_PASSWORD'),
        pwned_passwords=os.getenv('T360_CHECK_PWNED_PASSWORDS') == '1',
        google=credentials('google'), microsoft=credentials('microsoft'),
        terms_version=terms_version, terms_url=terms_url,
    )
