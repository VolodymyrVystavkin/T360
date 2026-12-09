"""Same-origin browser account and session API."""
from dataclasses import replace
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert

from .database import Config, Database
from .mail import require_email, send_account_email
from .models import BrowserSession, EmailVerification, ExternalIdentity, PasswordReset, User
from .schemas import (
    Accepted, Account, ChangePassword, DeleteAccount, EmailRequest, Login, PublicConfig, Register,
    ResetPassword, SessionView, UpdateProfile, VerifyEmail,
)
from .security import (
    CurrentUser, PASSWORD_HASHER, audit, authenticated, browser_origin, check_account, clear_session, error, hash_password, issue_csrf,
    new_token, now, rate_limit, raw_cookie, recent_authentication, require_csrf, revoke_sessions,
    session_identity, start_session, token_hash, verify_new_password, verify_password,
)

auth = APIRouter(prefix='/api/auth', tags=['Browser authentication'])
users = APIRouter(prefix='/api/users/me', tags=['Your account'])
CSRF = [Depends(require_csrf)]
EMAIL_ACCEPTED = Accepted(message='If the request is eligible, T360 will send an email with next steps.')


def account(db, user):
    providers = list(db.scalars(select(ExternalIdentity.provider).where(
        ExternalIdentity.user_id == user.id,
    ).order_by(ExternalIdentity.provider)))
    return Account.model_validate({**{field: getattr(user, field) for field in (
        'id', 'email', 'first_name', 'last_name', 'avatar_url', 'role', 'is_email_verified',
        'created_at', 'updated_at', 'last_login_at',
    )}, 'has_password': user.password_hash is not None, 'providers': providers})


def queue_link(db, tasks, settings, user_id, email, purpose, request=None):
    raw = new_token()
    cls, lifetime = ((EmailVerification, timedelta(hours=24)) if purpose == 'verify'
                     else (PasswordReset, timedelta(minutes=30)))
    db.add(cls(user_id=user_id, token_hash=token_hash(raw), expires_at=now()+lifetime))
    if settings.development and request is not None:
        origin = browser_origin(request)
        if origin in settings.browser_origins:
            settings = replace(settings, public_origin=origin)
    tasks.add_task(send_account_email, settings, email, purpose, raw)


@auth.get('/config', response_model=PublicConfig)
def configuration(request: Request, response: Response, settings: Config):
    enabled = settings.database_url is not None
    email_enabled = enabled and bool(settings.smtp_host)
    if enabled:
        issue_csrf(request, response, settings)
    return PublicConfig(enabled=enabled, principal_work_planes=enabled, email_enabled=email_enabled,
                        development_mail_inbox=settings.development_mail_inbox if email_enabled else None,
                        providers=[p for p in ('google', 'microsoft') if enabled and getattr(settings, p)],
                        terms_version=settings.terms_version, terms_url=settings.terms_url)


@auth.post('/register', status_code=202, response_model=Accepted, dependencies=CSRF)
def register(body: Register, request: Request, tasks: BackgroundTasks, db: Database, settings: Config):
    require_email(settings)
    browser = raw_cookie(request, settings.browser_cookie)
    if browser is None:
        raise error(403, 'csrf_failed', 'Refresh the page and try again.')
    rate_limit(db, settings, request, 'register', key=body.email, per_ip=12, per_key=4, minutes=60)
    if settings.terms_version and not body.accept_terms:
        raise error(422, 'terms_required', 'Accept the terms to create an account.')
    password = body.password.get_secret_value()
    verify_new_password(password, settings)
    current = now()
    user_id = db.execute(insert(User).values(
        email=body.email, first_name=body.first_name, last_name=body.last_name,
        password_hash=hash_password(password), created_at=current, updated_at=current,
        pending_email_browser_hash=token_hash(browser),
    ).on_conflict_do_nothing(index_elements=[User.email]).returning(User.id)).scalar_one_or_none()
    if user_id:
        queue_link(db, tasks, settings, user_id, body.email, 'verify', request)
        audit(db, 'registration', user_id, terms_version=settings.terms_version)
    db.commit()
    return EMAIL_ACCEPTED


@auth.post('/login', response_model=Account, dependencies=CSRF)
def login(body: Login, request: Request, response: Response, db: Database, settings: Config):
    rate_limit(db, settings, request, 'login', key=body.email, per_ip=35)
    user = db.scalar(select(User).where(User.email == body.email).with_for_update())
    password = body.password.get_secret_value()
    verified_password = verify_password(password, user.password_hash if user else None)
    if not verified_password or not user or not user.is_active:
        audit(db, 'sign_in_failed', user.id if user else None, method='password')
        db.commit()
        raise error(401, 'invalid_credentials', 'Email or password is incorrect.')
    if not user.is_email_verified:
        raise error(403, 'verification_required', 'Verify your email before signing in.')
    if PASSWORD_HASHER.check_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    session = start_session(request, response, db, settings, user, body.remember_me)
    audit(db, 'sign_in', user.id, method='password', session_id=str(session.id))
    db.commit()
    return account(db, user)


@auth.get('/me', response_model=Account)
def me(request: Request, response: Response, current: CurrentUser, db: Database, settings: Config):
    issue_csrf(request, response, settings)
    return account(db, current.user)


@auth.post('/logout', status_code=204, dependencies=CSRF)
def logout(request: Request, response: Response, db: Database, settings: Config):
    token = raw_cookie(request, settings.session_cookie)
    if request.headers.get('X-T360-Account'):
        identity = session_identity(token, db, settings, touch=False, verified_only=False)
        if identity is not None:
            check_account(request, identity)
    if token:
        row = db.execute(update(BrowserSession).where(
            BrowserSession.session_token_hash == token_hash(token), BrowserSession.revoked_at.is_(None),
        ).values(revoked_at=now()).returning(BrowserSession.user_id)).scalar_one_or_none()
        if row:
            audit(db, 'sign_out', row)
        db.commit()
    clear_session(request, response, settings)


def locked_account(db, current):
    user = db.scalar(select(User).where(User.id == current.user.id, User.is_active.is_(True),
                                      User.is_email_verified.is_(True))
                     .with_for_update().execution_options(populate_existing=True))
    live = db.scalar(select(BrowserSession.id).where(
        BrowserSession.id == current.session.id, BrowserSession.revoked_at.is_(None),
        BrowserSession.expires_at > now(),
    ))
    if user is None or live is None:
        raise error(401, 'sign_in_required', 'Sign in to continue.')
    return user


@auth.post('/logout-all', status_code=204, dependencies=[Depends(authenticated), *CSRF])
def logout_all(request: Request, response: Response, db: Database, settings: Config, current: CurrentUser):
    user = locked_account(db, current)
    revoke_sessions(db, user.id)
    audit(db, 'sign_out_all', user.id)
    db.commit()
    clear_session(request, response, settings)


def request_link(body, request, tasks, db, settings, purpose):
    require_email(settings)
    rate_limit(db, settings, request, purpose+'-request', key=body.email, per_ip=18, per_key=4, minutes=60)
    query = select(User).where(User.email == body.email, User.is_active.is_(True))
    if purpose == 'verify':
        query = query.where(User.is_email_verified.is_(False))
    user = db.scalar(query.with_for_update())
    if user:
        queue_link(db, tasks, settings, user.id, user.email, purpose, request)
        audit(db, purpose+'_email_requested', user.id)
    db.commit()
    return EMAIL_ACCEPTED


@auth.post('/forgot-password', status_code=202, response_model=Accepted, dependencies=CSRF)
def forgot_password(body: EmailRequest, request: Request, tasks: BackgroundTasks, db: Database, settings: Config):
    return request_link(body, request, tasks, db, settings, 'reset')


@auth.post('/resend-verification', status_code=202, response_model=Accepted, dependencies=CSRF)
def resend_verification(body: EmailRequest, request: Request, tasks: BackgroundTasks, db: Database, settings: Config):
    return request_link(body, request, tasks, db, settings, 'verify')


def consume_link(db, model, raw, *, browser=None, password=None):
    digest, current = token_hash(raw), now()
    pending = db.scalar(select(model.user_id).where(
        model.token_hash == digest, model.used_at.is_(None), model.expires_at > current,
    ))
    user = None
    if pending is not None:
        user = db.scalar(select(User).where(User.id == pending, User.is_active.is_(True)).with_for_update())
    if user is None or (model is EmailVerification and user.is_email_verified):
        raise error(400, 'invalid_link', 'This link is invalid or has expired. Request a new email.')
    if model is EmailVerification and (not browser or user.pending_email_browser_hash != token_hash(browser)):
        if user.password_hash is None:
            raise error(400, 'verification_browser', 'Open this link in the browser you used to register or recover your account by email.')
        if password is None:
            raise error(400, 'verification_password_required', 'Enter the password you chose during registration to verify in this browser.')
        if not verify_password(password, user.password_hash):
            raise error(400, 'verification_password_incorrect', 'That password did not match. Try again or recover your account by email.')
    consumed = db.execute(update(model).where(
        model.token_hash == digest, model.used_at.is_(None), model.expires_at > now(),
    ).values(used_at=now()).returning(model.id)).scalar_one_or_none()
    if consumed is None:
        raise error(400, 'invalid_link', 'This link is invalid or has expired. Request a new email.')
    db.execute(update(model).where(model.user_id == user.id, model.used_at.is_(None)).values(used_at=now()))
    return user


@auth.post('/verify-email', status_code=204, dependencies=CSRF)
def verify_email(body: VerifyEmail, request: Request, db: Database, settings: Config):
    password = body.password.get_secret_value() if body.password is not None else None
    rate_limit(db, settings, request, 'verify-consume', per_ip=30,
               key=token_hash(body.token) if password is not None else None)
    user = consume_link(db, EmailVerification, body.token,
                        browser=raw_cookie(request, settings.browser_cookie), password=password)
    user.is_email_verified = True
    user.pending_email_browser_hash = None
    user.updated_at = now()
    audit(db, 'email_verified', user.id)
    db.commit()


@auth.post('/reset-password', status_code=204, dependencies=CSRF)
def reset_password(body: ResetPassword, request: Request, db: Database, settings: Config):
    rate_limit(db, settings, request, 'reset-consume', per_ip=18)
    user = consume_link(db, PasswordReset, body.token)
    password = body.password.get_secret_value()
    verify_new_password(password, settings)
    user.password_hash = hash_password(password)
    user.updated_at = now()
    if not user.is_email_verified:
        db.execute(delete(ExternalIdentity).where(ExternalIdentity.user_id == user.id))
        db.execute(update(EmailVerification).where(
            EmailVerification.user_id == user.id, EmailVerification.used_at.is_(None),
        ).values(used_at=now()))
        user.is_email_verified = True
        user.pending_email_browser_hash = None
    revoke_sessions(db, user.id)
    audit(db, 'password_reset', user.id)
    db.commit()


@users.patch('', response_model=Account, dependencies=CSRF)
def update_profile(body: UpdateProfile, db: Database, current: CurrentUser):
    user = locked_account(db, current)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(user, field, value)
    user.updated_at = now()
    audit(db, 'profile_updated', user.id)
    db.commit()
    return account(db, user)


def require_reauthentication(user, current, password):
    if user.password_hash:
        if not password or not verify_password(password.get_secret_value(), user.password_hash):
            raise error(403, 'incorrect_password', 'The current password is incorrect.')
    else:
        recent_authentication(current)


@users.post('/change-password', response_model=Account, dependencies=CSRF)
def change_password(body: ChangePassword, request: Request, response: Response,
                    db: Database, settings: Config, current: CurrentUser):
    rate_limit(db, settings, request, 'change-password', key=current.user.id)
    user = locked_account(db, current)
    require_reauthentication(user, current, body.current_password)
    password = body.password.get_secret_value()
    verify_new_password(password, settings)
    user.password_hash = hash_password(password)
    user.updated_at = now()
    db.execute(update(PasswordReset).where(
        PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None),
    ).values(used_at=now()))
    revoke_sessions(db, user.id)
    start_session(request, response, db, settings, user, current.session.remembered)
    audit(db, 'password_changed', user.id)
    db.commit()
    return account(db, user)


@users.get('/sessions', response_model=list[SessionView])
def sessions(db: Database, settings: Config, current: CurrentUser):
    instant = now()
    sessions = db.scalars(select(BrowserSession).where(
        BrowserSession.user_id == current.user.id, BrowserSession.revoked_at.is_(None),
        BrowserSession.expires_at > instant, or_(
            and_(BrowserSession.remembered.is_(False),
                 BrowserSession.last_activity_at > instant-timedelta(minutes=settings.idle_minutes)),
            and_(BrowserSession.remembered.is_(True),
                 BrowserSession.last_activity_at > instant-timedelta(days=settings.remember_idle_days)),
        ),
    ).order_by(BrowserSession.created_at.desc()))
    return [SessionView(id=s.id, created_at=s.created_at, expires_at=s.expires_at,
                        last_activity_at=s.last_activity_at, client_label=s.client_label,
                        remembered=s.remembered, current=s.id == current.session.id) for s in sessions]


@users.delete('/sessions/{session_id}', status_code=204, dependencies=CSRF)
def revoke_session(session_id: UUID, request: Request, response: Response,
                   db: Database, settings: Config, current: CurrentUser):
    result = db.execute(update(BrowserSession).where(
        BrowserSession.id == session_id, BrowserSession.user_id == current.user.id,
        BrowserSession.revoked_at.is_(None),
    ).values(revoked_at=now()).returning(BrowserSession.id)).scalar_one_or_none()
    if result is None:
        raise error(404, 'session_not_found', 'Session not found.')
    audit(db, 'session_revoked', current.user.id, session_id=str(session_id))
    db.commit()
    if session_id == current.session.id:
        clear_session(request, response, settings)


@users.delete('', status_code=204, dependencies=CSRF)
def delete_account(body: DeleteAccount, request: Request, response: Response,
                   db: Database, settings: Config, current: CurrentUser):
    rate_limit(db, settings, request, 'delete-account', key=current.user.id)
    user = locked_account(db, current)
    require_reauthentication(user, current, body.current_password)
    audit(db, 'account_deleted', user.id)
    db.flush()
    db.delete(user)
    db.commit()
    clear_session(request, response, settings)
