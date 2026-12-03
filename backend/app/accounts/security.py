"""Session credentials, CSRF protection, password verification, and rate limits."""
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
import hashlib
import hmac
import re
import secrets
from typing import Annotated
from urllib.parse import urlsplit
from unicodedata import normalize

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from email_validator import validate_email
from fastapi import Depends, HTTPException, Request
import httpx
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from .database import Config, Database
from .models import AuditEvent, AuthRateBucket, BrowserSession, User

CSRF_COOKIE = 'XSRF-TOKEN'
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}\Z')
PASSWORD_HASHER = PasswordHasher()
COMMON_PASSWORDS = {
    'correcthorsebatterystaple', 'passwordpassword', 'passwordpasswordpassword',
    'thisisnotapassword', 'qwertyuiopasdfghjkl', '123456789012345', '1234567890123456',
    '12345678901234567890', 'qwerty1234567890', 'letmeinletmeinletmein', 'iloveyouiloveyou',
    'correct horse battery staple', 'administrator123', 'abcdefghijklmnop',
}


def error(status, code, message):
    return HTTPException(status, detail={'code': code, 'message': message})


def now():
    return datetime.now(UTC)


def new_token():
    return secrets.token_urlsafe(32)


def token_hash(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def raw_cookie(request, name):
    value = request.cookies.get(name, '')
    return value if TOKEN.fullmatch(value) else None


def normalize_email(email):
    return validate_email(email.strip(), check_deliverability=False, allow_smtputf8=False).ascii_email.lower()


def hash_password(raw):
    return PASSWORD_HASHER.hash(normalize('NFC', raw))


@lru_cache(maxsize=1)
def dummy_password_hash():
    return hash_password(new_token())


def verify_password(raw, stored):
    try:
        matches = PASSWORD_HASHER.verify(stored or dummy_password_hash(), normalize('NFC', raw))
    except (VerificationError, InvalidHashError):
        return False
    return bool(stored and matches)


def verify_new_password(raw, settings):
    normalized = normalize('NFC', raw)
    weak = normalized.casefold() in COMMON_PASSWORDS or len(set(normalized)) == 1
    if not weak and settings.pwned_passwords:
        # The range service receives only the first five characters of the digest.
        digest = hashlib.sha1(normalized.encode(), usedforsecurity=False).hexdigest().upper()
        try:
            response = httpx.get(f'https://api.pwnedpasswords.com/range/{digest[:5]}',
                                 headers={'Add-Padding': 'true'}, timeout=4)
            response.raise_for_status()
            weak = any(suffix == digest[5:] and count.isdigit() and int(count) > 0
                       for line in response.text.splitlines() if ':' in line
                       for suffix, count in [line.strip().split(':', 1)])
        except httpx.HTTPError:
            raise error(503, 'password_check_unavailable', 'Password screening is temporarily unavailable.') from None
    if weak:
        raise error(422, 'compromised_password', 'Choose a password that is less commonly used.')


def digest_key(settings, value):
    return hmac.new(settings.csrf_secret.encode(), value.encode(), 'sha256').hexdigest()


def request_peer(request):
    return request.client.host if request.client else 'unknown'


def rate_limit(db, settings, request, scope, *, key=None, per_ip=24, per_key=8, minutes=15):
    seconds = 60 * minutes
    bucket = int(now().timestamp()) // seconds
    expires = datetime.fromtimestamp((bucket + 1)*seconds, tz=UTC)
    limits = {digest_key(settings, f'rate:{scope}:ip:{request_peer(request)}:{bucket}'): per_ip}
    if key is not None:
        limits[digest_key(settings, f'rate:{scope}:identity:{key}:{bucket}')] = per_key
    stmt = insert(AuthRateBucket).values([
        {'key': digest, 'hits': 1, 'expires_at': expires} for digest in sorted(limits)
    ])
    counts = db.execute(stmt.on_conflict_do_update(
        index_elements=[AuthRateBucket.key], set_={'hits': AuthRateBucket.hits + 1},
    ).returning(AuthRateBucket.key, AuthRateBucket.hits)).all()
    if secrets.randbelow(64) == 0:
        db.execute(delete(AuthRateBucket).where(AuthRateBucket.expires_at < now()))
    db.commit()
    if any(hits > limits[digest] for digest, hits in counts):
        raise HTTPException(429, detail={'code': 'rate_limited', 'message': 'Try again later.'},
                            headers={'Retry-After': str(max(1, int((expires-now()).total_seconds())+1))})


def audit(db, event, user_id=None, **details):
    db.add(AuditEvent(user_id=user_id, event_type=event, created_at=now(), details=details))


def _binding(session_token, browser_token):
    return 'session:' + token_hash(session_token) if session_token else (
        'browser:' + token_hash(browser_token) if browser_token else None)


def _valid_csrf(settings, csrf, binding):
    if not csrf or not binding or len(csrf) != 108 or not csrf.isascii():
        return False
    nonce, _, signature = csrf.partition('.')
    return bool(TOKEN.fullmatch(nonce) and hmac.compare_digest(
        signature, digest_key(settings, f'csrf:{binding}:{nonce}')))


def issue_csrf(request, response, settings, *, session_token=None, use_current=True, force=False):
    browser = raw_cookie(request, settings.browser_cookie)
    if browser is None:
        browser = new_token()
        response.set_cookie(settings.browser_cookie, browser, httponly=True, secure=settings.secure_cookies,
                            samesite='lax', path='/', max_age=90*86400)
    if use_current:
        session_token = raw_cookie(request, settings.session_cookie)
    binding = _binding(session_token, browser)
    if not force and _valid_csrf(settings, request.cookies.get(CSRF_COOKIE), binding):
        return
    nonce = new_token()
    csrf = f"{nonce}.{digest_key(settings, f'csrf:{binding}:{nonce}')}"
    response.set_cookie(CSRF_COOKIE, csrf, secure=settings.secure_cookies, samesite='lax', path='/')


def browser_origin(request: Request):
    request_origin = request.headers.get('origin')
    if request_origin is None and (referer := request.headers.get('referer')):
        try:
            ref = urlsplit(referer)
            request_origin = f'{ref.scheme}://{ref.netloc}'
        except ValueError:
            request_origin = ''
    return request_origin


def require_csrf(request: Request, settings: Config):
    request_origin = browser_origin(request)
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get('X-XSRF-TOKEN')
    binding = _binding(raw_cookie(request, settings.session_cookie), raw_cookie(request, settings.browser_cookie))
    if (request_origin not in settings.browser_origins or not header or not header.isascii()
            or not _valid_csrf(settings, cookie, binding) or not hmac.compare_digest(cookie, header)):
        raise error(403, 'csrf_failed', 'Refresh the page and try again.')


@dataclass(frozen=True)
class Identity:
    user: User
    session: BrowserSession


def idle_delta(settings, remembered):
    return timedelta(days=settings.remember_idle_days) if remembered else timedelta(minutes=settings.idle_minutes)


def session_identity(token, db, settings, *, touch=True, verified_only=True):
    if token is None:
        return None
    query = select(BrowserSession, User).join(User, User.id == BrowserSession.user_id).where(
        BrowserSession.session_token_hash == token_hash(token),
        BrowserSession.revoked_at.is_(None), User.is_active.is_(True),
        BrowserSession.expires_at > now(),
    )
    if verified_only:
        query = query.where(User.is_email_verified.is_(True))
    row = db.execute(query).first()
    if row is None:
        return None
    session, user = row
    current = now()
    idle_boundary = current - idle_delta(settings, session.remembered)
    if session.last_activity_at <= idle_boundary:
        return None
    if touch and user.is_email_verified and session.last_activity_at < current - timedelta(seconds=15):
        updated = db.execute(update(BrowserSession).where(
            BrowserSession.id == session.id, BrowserSession.revoked_at.is_(None),
            BrowserSession.expires_at > current, BrowserSession.last_activity_at > idle_boundary,
        ).values(last_activity_at=current).returning(BrowserSession.id)).scalar_one_or_none()
        if updated is None:
            return None
    return Identity(user, session)


def require_session_token(request: Request, settings: Config):
    token = raw_cookie(request, settings.session_cookie)
    if token is None:
        raise error(401, 'sign_in_required', 'Sign in to continue.')
    return token


def authenticated(request: Request, token: Annotated[str, Depends(require_session_token)],
                  db: Database, settings: Config):
    identity = session_identity(token, db, settings, verified_only=False)
    if identity is None:
        raise error(401, 'sign_in_required', 'Sign in to continue.')
    check_account(request, identity)
    if not identity.user.is_email_verified:
        raise error(403, 'verification_required', 'Verify your email before accessing this workspace.')
    # Release the connection before potentially long CAD work starts.
    db.commit()
    return identity


def check_account(request, identity):
    expected = request.headers.get('X-T360-Account')
    if expected is not None and (identity is None or expected != str(identity.user.id)):
        raise error(401, 'sign_in_required', 'The browser account changed. Sign in to continue.')


CurrentUser = Annotated[Identity, Depends(authenticated)]


def recent_authentication(identity):
    if identity.session.created_at <= now() - timedelta(minutes=10):
        raise error(403, 'recent_sign_in_required', 'Sign in again before making this account change.')


def revoke_sessions(db, user_id):
    db.execute(update(BrowserSession).where(
        BrowserSession.user_id == user_id, BrowserSession.revoked_at.is_(None),
    ).values(revoked_at=now()))


def start_session(request, response, db, settings, user, remembered):
    old = raw_cookie(request, settings.session_cookie)
    if old:
        db.execute(update(BrowserSession).where(
            BrowserSession.session_token_hash == token_hash(old), BrowserSession.revoked_at.is_(None),
        ).values(revoked_at=now()))
    token, current = new_token(), now()
    lifetime = timedelta(days=settings.remember_days) if remembered else timedelta(hours=settings.session_hours)
    label = ''.join(char for char in request.headers.get('user-agent', '')[:180] if char.isprintable())
    session = BrowserSession(user_id=user.id, session_token_hash=token_hash(token), created_at=current,
                             expires_at=current+lifetime, last_activity_at=current, remembered=remembered,
                             client_label=label)
    user.last_login_at = current
    db.add(session)
    db.flush()
    response.set_cookie(settings.session_cookie, token, secure=settings.secure_cookies, httponly=True,
                        path='/', samesite='lax', max_age=int(lifetime.total_seconds()) if remembered else None)
    issue_csrf(request, response, settings, session_token=token, use_current=False, force=True)
    return session


def clear_session(request, response, settings):
    response.delete_cookie(settings.session_cookie, path='/', samesite='lax',
                           secure=settings.secure_cookies, httponly=True)
    issue_csrf(request, response, settings, use_current=False, force=True)
