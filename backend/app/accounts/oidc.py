"""Optional browser sign-in with fixed OpenID Connect provider endpoints."""
from base64 import urlsafe_b64encode
from dataclasses import dataclass
from datetime import timedelta
from hashlib import sha256
from typing import Literal
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.dxf.models import StrictModel
from .api import CSRF, locked_account, queue_link
from .database import Config, Database
from .mail import require_email
from .models import ExternalIdentity, OAuthAttempt, User
from .schemas import Provider
from .security import (
    TOKEN, audit, browser_origin, check_account, error, new_token, normalize_email, now, rate_limit,
    raw_cookie, recent_authentication, session_identity, start_session, token_hash,
)

router = APIRouter(prefix='/api/auth/oauth', tags=['External sign-in'])


class OAuthStart(StrictModel):
    action: Literal['sign_in', 'link'] = 'sign_in'
    remember_me: bool = False
    accept_terms: bool = False


class Authorization(StrictModel):
    authorization_url: str


@dataclass(frozen=True)
class Endpoints:
    authorization: str
    token: str
    jwks: str
    issuer: str


def endpoints(provider, credentials):
    if provider == 'google':
        return Endpoints('https://accounts.google.com/o/oauth2/v2/auth',
                         'https://oauth2.googleapis.com/token', 'https://www.googleapis.com/oauth2/v3/certs',
                         'https://accounts.google.com')
    base = f'https://login.microsoftonline.com/{credentials.tenant}'
    return Endpoints(f'{base}/oauth2/v2.0/authorize', f'{base}/oauth2/v2.0/token',
                     f'{base}/discovery/v2.0/keys', f'{base}/v2.0')


def redirect_uri(settings, provider):
    return f'{settings.public_origin}/api/auth/oauth/{provider}/callback'


@router.post('/{provider}/start', response_model=Authorization, dependencies=CSRF)
def begin(provider: Provider, body: OAuthStart, request: Request, db: Database, settings: Config):
    credentials = getattr(settings, provider)
    browser = raw_cookie(request, settings.browser_cookie)
    if credentials is None or browser is None:
        raise error(404, 'provider_unavailable', 'This sign-in provider is unavailable.')
    if browser_origin(request) != settings.public_origin:
        raise error(400, 'provider_origin', f'Open T360 at {settings.public_origin} to use this sign-in provider.')
    rate_limit(db, settings, request, 'oidc-start', key=token_hash(browser), per_ip=30, per_key=10)
    current = session_identity(raw_cookie(request, settings.session_cookie), db, settings, touch=False)
    if body.action == 'link':
        check_account(request, current)
        if current is None:
            raise error(401, 'sign_in_required', 'Sign in to link this provider.')
        recent_authentication(current)
    elif current is not None:
        raise error(409, 'already_signed_in', 'Sign out before switching accounts.')
    elif settings.terms_version and not body.accept_terms:
        raise error(422, 'terms_required', 'Accept the terms before continuing.')
    state, nonce, verifier = new_token(), new_token(), new_token()
    challenge = urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip('=')
    db.execute(delete(OAuthAttempt).where(OAuthAttempt.expires_at <= now()))
    db.add(OAuthAttempt(state_hash=token_hash(state), browser_hash=token_hash(browser), provider=provider,
                        nonce_hash=token_hash(nonce), verifier=verifier,
                        expires_at=now()+timedelta(minutes=10), remembered=body.remember_me,
                        session_id=current.session.id if current else None))
    db.commit()
    query = urlencode({'client_id': credentials.client_id, 'response_type': 'code',
                       'redirect_uri': redirect_uri(settings, provider), 'scope': 'openid email profile',
                       'state': state, 'nonce': nonce, 'code_challenge': challenge,
                       'code_challenge_method': 'S256', 'prompt': 'select_account'})
    return Authorization(authorization_url=f'{endpoints(provider, credentials).authorization}?{query}')


def exchange_claims(provider, credentials, code, verifier, callback, nonce_digest):
    remote = endpoints(provider, credentials)
    with httpx.Client(timeout=5, follow_redirects=False) as client:
        response = client.post(remote.token, data={'grant_type': 'authorization_code', 'code': code,
                                                   'client_id': credentials.client_id,
                                                   'client_secret': credentials.client_secret,
                                                   'redirect_uri': callback, 'code_verifier': verifier})
        response.raise_for_status()
        id_token = response.json()['id_token']
        header = jwt.get_unverified_header(id_token)
        if header.get('alg') != 'RS256' or not isinstance(header.get('kid'), str):
            raise ValueError('Unsupported signing key.')
        response = client.get(remote.jwks)
        response.raise_for_status()
        key = next((key for key in response.json()['keys'] if key.get('kid') == header['kid']
                    and key.get('use', 'sig') == 'sig' and key.get('kty') == 'RSA'), None)
        if key is None:
            raise ValueError('Unknown signing key.')
    claims = jwt.decode(id_token, jwt.PyJWK.from_dict(key, algorithm='RS256').key, algorithms=['RS256'],
                        audience=credentials.client_id, issuer=remote.issuer, leeway=30,
                        options={'require': ['exp', 'iat', 'iss', 'aud', 'sub', 'nonce']})
    nonce, subject, audience = claims['nonce'], claims['sub'], claims['aud']
    if (not isinstance(nonce, str) or token_hash(nonce) != nonce_digest
            or not isinstance(subject, str) or not 1 <= len(subject) <= 255 or '\x00' in subject
            or ('azp' in claims and claims['azp'] != credentials.client_id)
            or (isinstance(audience, list) and len(audience) > 1 and claims.get('azp') != credentials.client_id)
            or (provider == 'microsoft' and claims.get('tid') != credentials.tenant)):
        raise ValueError('Invalid provider identity.')
    return claims


def mailbox(provider, claims):
    if provider == 'google' and claims.get('email_verified') is not True:
        raise ValueError('Provider email unavailable.')
    email = claims.get('email') or (claims.get('preferred_username') if provider == 'microsoft' else None)
    if not isinstance(email, str):
        raise ValueError('Provider email unavailable.')
    return normalize_email(email)


def name(claims, field, fallback):
    value = claims.get(field)
    if not isinstance(value, str):
        return fallback
    return ''.join(char for char in value if char.isprintable()).strip()[:100] or fallback


def finish(provider, claims, attempt, request, tasks, db, settings):
    current = session_identity(raw_cookie(request, settings.session_cookie), db, settings, touch=False)
    identity_query = select(ExternalIdentity).where(
        ExternalIdentity.provider == provider, ExternalIdentity.provider_subject == claims['sub'],
    )
    if attempt.session_id is not None:
        if current is None or current.session.id != attempt.session_id:
            raise ValueError('Browser session changed.')
        recent_authentication(current)
        user = locked_account(db, current)
        identity = db.scalar(identity_query)
        if identity is None:
            db.add(ExternalIdentity(user_id=user.id, provider=provider,
                                    provider_subject=claims['sub'], created_at=now()))
            audit(db, 'identity_linked', user.id, provider=provider)
        elif identity.user_id != user.id:
            raise ValueError('Identity unavailable.')
        db.commit()
        return RedirectResponse('/#/settings/account?status=linked', status_code=303)
    if current is not None:
        raise ValueError('Browser session changed.')
    identity = db.scalar(identity_query)
    user_id = identity.user_id if identity else None
    known = db.get(User, user_id) if user_id else None
    email = known.email if known else mailbox(provider, claims)
    if not known or not known.is_email_verified:
        require_email(settings)
        rate_limit(db, settings, request, 'oidc-verification', key=email, per_ip=18, per_key=4, minutes=60)
    user = None
    if user_id:
        user = db.scalar(select(User).where(User.id == user_id).with_for_update()
                         .execution_options(populate_existing=True))
        if user is None or not user.is_active or db.scalar(identity_query.where(ExternalIdentity.user_id == user_id)) is None:
            raise ValueError('Account unavailable.')
    if user is None or not user.is_email_verified:
        if user is None:
            if db.scalar(select(User.id).where(User.email == email)) is not None:
                raise ValueError('Link the provider from the existing account.')
            instant = now()
            user = User(email=email, first_name=name(claims, 'given_name', 'T360'),
                        last_name=name(claims, 'family_name', 'User'), created_at=instant, updated_at=instant)
            db.add(user)
            db.flush()
            db.add(ExternalIdentity(user_id=user.id, provider=provider,
                                    provider_subject=claims['sub'], created_at=instant))
            db.flush()
            audit(db, 'registration', user.id, terms_version=settings.terms_version, provider=provider)
        user.pending_email_browser_hash = token_hash(raw_cookie(request, settings.browser_cookie))
        queue_link(db, tasks, settings, user.id, user.email, 'verify')
        db.commit()
        return RedirectResponse('/#/verify-email?status=sent', status_code=303, background=tasks)
    response = RedirectResponse('/login?status=provider-success', status_code=303)
    session = start_session(request, response, db, settings, user, attempt.remembered)
    audit(db, 'sign_in', user.id, method=provider, session_id=str(session.id))
    db.commit()
    return response


@router.get('/{provider}/callback', status_code=303, response_class=RedirectResponse)
def callback(provider: Provider, request: Request, tasks: BackgroundTasks, db: Database, settings: Config):
    invalid = '/#/login?status=provider-error'
    credentials = getattr(settings, provider)
    params = request.query_params
    state, code = params.get('state', ''), params.get('code', '')
    browser = raw_cookie(request, settings.browser_cookie)
    if credentials is None or browser is None or not TOKEN.fullmatch(state) or len(params.getlist('state')) != 1:
        return RedirectResponse(invalid, status_code=303)
    rate_limit(db, settings, request, 'oidc-callback', key=token_hash(browser), per_ip=35, per_key=14)
    attempt = db.execute(delete(OAuthAttempt).where(
        OAuthAttempt.state_hash == token_hash(state), OAuthAttempt.browser_hash == token_hash(browser),
        OAuthAttempt.provider == provider, OAuthAttempt.expires_at > now(),
    ).returning(OAuthAttempt)).scalar_one_or_none()
    db.commit()
    if attempt is None:
        return RedirectResponse(invalid, status_code=303)
    if attempt.session_id is not None:
        invalid = '/#/settings/account?status=provider-error'
    if not 1 <= len(code) <= 4096 or len(params.getlist('code')) != 1 or 'error' in params:
        return RedirectResponse(invalid, status_code=303)
    try:
        claims = exchange_claims(provider, credentials, code, attempt.verifier,
                                 redirect_uri(settings, provider), attempt.nonce_hash)
        return finish(provider, claims, attempt, request, tasks, db, settings)
    except (ValueError, TypeError, KeyError, AttributeError, httpx.HTTPError, jwt.PyJWTError,
            IntegrityError, HTTPException):
        db.rollback()
        audit(db, 'external_sign_in_failed', provider=provider)
        db.commit()
        return RedirectResponse(invalid, status_code=303)
