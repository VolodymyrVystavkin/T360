"""Authentication and project integration tests against an isolated PostgreSQL schema."""
from base64 import urlsafe_b64encode
from contextlib import contextmanager
from datetime import timedelta
from hashlib import sha256
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from alembic import command
from alembic.config import Config
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import httpx
import jwt
import pytest
from sqlalchemy import create_engine, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.orm.attributes import flag_modified

from app.accounts import api, oidc
from app.accounts.database import engine_for
from app.accounts.models import BrowserSession, EmailVerification, ExternalIdentity, OAuthAttempt, Project, User
from app.accounts.security import now, token_hash
from app.accounts.settings import ProviderCredentials, Settings, database_url, get_settings
from app.main import app

ORIGIN = 'https://app.example.com'
MAILBOX = 'Engineer@example.com'
PASSWORD = 'M7!tolerance-model5-Strong%'
NEW_PASSWORD = 'Revised!Engineering-73-Lp92'
SESSION_COOKIE = '__Host-t360-session'
AUTH = '/api/auth'
USER = '/api/users/me'
PROJECTS = '/api/v1/projects'
TOLERANCE = '/api/tolerance/analyze'
STACK = {
    'components': [{'name': 'Part', 'nominal': 10, 'tolerance': .1}],
    'lower_spec': 9, 'upper_spec': 11, 'samples': 100,
}


@pytest.fixture
def accounts(monkeypatch):
    raw = os.environ.get('T360_TEST_DATABASE_URL')
    if not raw:
        pytest.skip('Set T360_TEST_DATABASE_URL to run PostgreSQL account integration tests.')
    schema = 'test_accounts_' + uuid4().hex
    url = make_url(raw).set(drivername='postgresql+psycopg')
    admin = create_engine(url, hide_parameters=True)
    with admin.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA {schema}'))
    scoped_url = url.update_query_dict({'options': f'-csearch_path={schema}'})
    monkeypatch.setenv('DATABASE_URL', scoped_url.render_as_string(hide_password=False))
    monkeypatch.setenv('T360_AUTH_ENV', 'production')
    monkeypatch.setenv('T360_PUBLIC_ORIGIN', ORIGIN)
    monkeypatch.setenv('T360_CSRF_SECRET', 'integration-test-only-CSRF-key-material')
    monkeypatch.delenv('T360_DEVELOPMENT_ORIGINS', raising=False)
    monkeypatch.setenv('T360_SMTP_HOST', 'fake-smtp.example.com')
    monkeypatch.setenv('T360_SMTP_SECURITY', 'starttls')
    monkeypatch.setenv('T360_CHECK_PWNED_PASSWORDS', '0')
    monkeypatch.setenv('T360_GOOGLE_CLIENT_ID', 'configured-google-client')
    monkeypatch.setenv('T360_GOOGLE_CLIENT_SECRET', 'synthetic-google-secret')
    monkeypatch.setenv('T360_MICROSOFT_CLIENT_ID', 'configured-microsoft-client')
    monkeypatch.setenv('T360_MICROSOFT_CLIENT_SECRET', 'synthetic-microsoft-secret')
    monkeypatch.setenv('T360_MICROSOFT_TENANT_ID', '7817a5fb-1a21-452b-8d69-ec9e52304996')
    monkeypatch.delenv('T360_TERMS_VERSION', raising=False)
    monkeypatch.delenv('T360_TERMS_URL', raising=False)
    mailbox = []
    monkeypatch.setattr(api, 'send_account_email', lambda _, email, purpose, token: mailbox.append((email, purpose, token)))
    get_settings.cache_clear()
    migration = Config(str(Path(__file__).resolve().parents[2] / 'backend/alembic.ini'))
    try:
        command.upgrade(migration, 'head')
        yield sessionmaker(engine_for(database_url())), mailbox
    finally:
        engine_for(database_url()).dispose()
        get_settings.cache_clear()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA {schema} CASCADE'))
        admin.dispose()


@contextmanager
def browser():
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        config = client.get(f'{AUTH}/config')
        assert config.json()['providers'] == ['google', 'microsoft']
        assert config.json()['development_mail_inbox'] is None
        assert config.headers['Cache-Control'] == 'no-store'
        yield client


def change(client, method, path, body=None, **headers):
    return client.request(method, path, json=body, headers={
        'Origin': ORIGIN, 'X-XSRF-TOKEN': client.cookies['XSRF-TOKEN'], **headers,
    })


def sign_up(client, email=MAILBOX):
    return change(client, 'POST', f'{AUTH}/register', {
        'email': email, 'first_name': 'Ada', 'last_name': 'Engineer',
        'password': PASSWORD, 'confirm_password': PASSWORD,
    })


def sign_in(client, email=MAILBOX, password=PASSWORD, remember=False):
    return change(client, 'POST', f'{AUTH}/login', {'email': email, 'password': password, 'remember_me': remember})


def verified_user(client, mailbox, email=MAILBOX):
    assert sign_up(client, email).status_code == 202
    assert mailbox[-1][:2] == (email.lower(), 'verify')
    assert change(client, 'POST', f'{AUTH}/verify-email', {'token': mailbox[-1][2]}).status_code == 204
    response = sign_in(client, email)
    assert response.status_code == 200, response.text
    return response.json()


def test_development_loopback_aliases_preserve_the_configured_port():
    canonical = 'http://localhost:8080'
    alias = 'http://127.0.0.1:8080'
    assert Settings(public_origin=canonical, development=True).browser_origins == (canonical, alias)
    assert Settings(public_origin=alias, development=True).browser_origins == (alias, canonical)
    assert Settings(public_origin=ORIGIN).browser_origins == (ORIGIN,)


@pytest.mark.parametrize('enabled', [True, False])
def test_config_advertises_principal_work_planes_with_account_storage(monkeypatch, enabled):
    url = make_url('postgresql+psycopg://t360@localhost/t360') if enabled else None
    settings = Settings(database_url=url, public_origin=ORIGIN)
    monkeypatch.setitem(app.dependency_overrides, get_settings, lambda: settings)
    with TestClient(app, base_url=ORIGIN) as client:
        response = client.get(f'{AUTH}/config')
    assert response.status_code == 200
    assert response.json()['enabled'] is enabled
    assert response.json()['principal_work_planes'] is enabled
    assert ('XSRF-TOKEN' in response.cookies) is enabled
    assert response.headers['Cache-Control'] == 'no-store'


@pytest.mark.parametrize('method,path', [
    ('POST', TOLERANCE),
    ('POST', '/api/v1/drawings/import-dxf'),
    ('POST', '/api/v1/drawings/validate-native'),
    ('POST', '/api/v1/drawings/export-dxf'),
    ('POST', '/api/v1/analysis/import-drawing'),
    ('POST', '/api/v1/analysis/calculate'),
    ('POST', '/api/v1/geometry/inspect'),
    ('POST', '/api/v1/geometry/measure'),
    ('POST', '/api/v1/geometry/study'),
    ('POST', '/api/v1/sketches/solve'),
    ('POST', '/api/v1/solids/model'),
    ('POST', '/api/v1/solids/import-step'),
    ('POST', '/api/v1/solids/export-step'),
    ('POST', '/api/v1/annotations/validate'),
    ('GET', PROJECTS),
    ('POST', PROJECTS),
    ('GET', USER + '/sessions'),
    ('PATCH', USER),
    ('GET', AUTH + '/me'),
    ('POST', AUTH + '/logout-all'),
])
def test_protected_requests_require_a_session_before_csrf_or_payload_validation(method, path):
    with TestClient(app) as guest:
        response = guest.request(method, path, json={} if method != 'GET' else None)
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'sign_in_required'
    assert response.headers['Cache-Control'] == 'no-store'


def test_engineering_requires_csrf_and_a_live_verified_session(accounts):
    db_session, mailbox = accounts
    with browser() as client:
        account = verified_user(client, mailbox)
        assert client.post(TOLERANCE, json=STACK).json()['detail']['code'] == 'csrf_failed'
        allowed = change(client, 'POST', TOLERANCE, STACK, **{'X-T360-Account': account['id']})
        assert allowed.status_code == 200 and allowed.json()['nominal'] == 10
        assert allowed.headers['Cache-Control'] == 'no-store'
        wrong_account = change(client, 'POST', TOLERANCE, STACK, **{'X-T360-Account': str(uuid4())})
        assert wrong_account.status_code == 401

        with db_session.begin() as db:
            db.execute(update(User).where(User.id == account['id']).values(is_email_verified=False))
        for denied in (client.get(AUTH + '/me'), change(client, 'POST', TOLERANCE, STACK)):
            assert denied.status_code == 403
            assert denied.json()['detail']['code'] == 'verification_required'

        with db_session.begin() as db:
            db.execute(update(BrowserSession).where(
                BrowserSession.session_token_hash == token_hash(client.cookies[SESSION_COOKIE]),
            ).values(expires_at=now()-timedelta(seconds=1)))
        expired = change(client, 'POST', TOLERANCE, STACK)
        assert expired.status_code == 401
        assert expired.json()['detail']['code'] == 'sign_in_required'


def test_registration_email_and_cookie_security(accounts):
    db_session, mailbox = accounts
    with browser() as client, browser() as other:
        first = sign_up(client, ' Engineer@EXAMPLE.COM ')
        duplicate = sign_up(other)
        assert first.status_code == duplicate.status_code == 202
        assert first.json() == duplicate.json()
        assert len(mailbox) == 1
        email, purpose, token = mailbox[0]
        assert email == MAILBOX.lower() and purpose == 'verify'
        assert client.get(PROJECTS).status_code == 401
        assert sign_in(client).json()['detail']['code'] == 'verification_required'
        unknown = sign_in(client, 'unknown@example.com').json()
        wrong = sign_in(client, password='wrong-password').json()
        assert unknown == wrong
        denied = change(other, 'POST', f'{AUTH}/verify-email', {'token': token})
        assert denied.status_code == 400 and denied.json()['detail']['code'] == 'verification_password_required'
        with db_session() as db:
            user = db.scalar(select(User))
            assert user.password_hash.startswith('$argon2id$') and PASSWORD not in user.password_hash
            assert db.scalar(select(EmailVerification)).token_hash == token_hash(token)
        assert change(client, 'POST', f'{AUTH}/verify-email', {'token': token}).status_code == 204
        assert change(client, 'POST', f'{AUTH}/verify-email', {'token': token}).status_code == 400
        assert change(client, 'POST', f'{AUTH}/login', {'email': MAILBOX, 'password': PASSWORD}, Origin='https://other.example.com').status_code == 403
        bad = change(client, 'POST', f'{AUTH}/login', {'email': 'bad', 'password': PASSWORD})
        assert bad.status_code == 422 and PASSWORD not in bad.text
        initial_csrf = client.cookies['XSRF-TOKEN']
        signed = sign_in(client, remember=True)
        assert signed.status_code == 200, signed.text
        cookie = next(value for value in signed.headers.get_list('set-cookie') if value.startswith(SESSION_COOKIE))
        assert all(value in cookie for value in ('HttpOnly', 'Secure', 'SameSite=lax', 'Path=/', 'Max-Age='))
        assert 'Domain=' not in cookie
        raw = client.cookies[SESSION_COOKIE]
        assert raw not in signed.text and initial_csrf != client.cookies['XSRF-TOKEN']
        with db_session() as db:
            assert db.scalar(select(BrowserSession)).session_token_hash == token_hash(raw)
        assert client.post(f'{AUTH}/logout', headers={'Origin': ORIGIN, 'X-XSRF-TOKEN': initial_csrf}).status_code == 403
        assert change(client, 'POST', f'{AUTH}/logout').status_code == 204
        assert client.get(f'{AUTH}/me').status_code == 401


def test_verification_can_be_resent_and_confirmed_from_another_browser(accounts):
    _, mailbox = accounts
    with browser() as signup, browser() as other:
        assert sign_up(signup).status_code == 202
        original = mailbox[-1][2]
        resend = change(other, 'POST', f'{AUTH}/resend-verification', {'email': MAILBOX})
        unknown = change(other, 'POST', f'{AUTH}/resend-verification', {'email': 'unknown@example.com'})
        assert resend.status_code == unknown.status_code == 202 and resend.json() == unknown.json()
        assert len(mailbox) == 2 and mailbox[-1][:2] == (MAILBOX.lower(), 'verify')
        token = mailbox[-1][2]
        path = f'{AUTH}/verify-email'
        missing = change(other, 'POST', path, {'token': token})
        assert missing.status_code == 400 and missing.json()['detail']['code'] == 'verification_password_required'
        wrong = change(other, 'POST', path, {'token': token, 'password': 'wrong password'})
        assert wrong.status_code == 400 and wrong.json()['detail']['code'] == 'verification_password_incorrect'
        assert change(other, 'POST', path, {'token': token, 'password': PASSWORD}).status_code == 204
        assert change(other, 'POST', path, {'token': token, 'password': PASSWORD}).status_code == 400
        assert change(signup, 'POST', path, {'token': original}).status_code == 400
        assert sign_in(other).status_code == 200


def test_session_timeout_password_reset_and_revocation(accounts):
    db_session, mailbox = accounts
    with browser() as primary, browser() as secondary, browser() as recovery:
        account = verified_user(primary, mailbox)
        assert sign_in(secondary).status_code == 200
        sessions = primary.get(f'{USER}/sessions').json()
        assert len(sessions) == 2
        other_id = next(session['id'] for session in sessions if not session['current'])
        assert change(primary, 'DELETE', f'{USER}/sessions/{other_id}').status_code == 204
        assert secondary.get(f'{AUTH}/me').status_code == 401
        assert sign_in(secondary).status_code == 200
        with db_session.begin() as db:
            db.execute(update(BrowserSession).where(BrowserSession.session_token_hash == token_hash(
                secondary.cookies[SESSION_COOKIE])).values(last_activity_at=now()-timedelta(minutes=31)))
        assert secondary.get(f'{AUTH}/me').status_code == 401
        assert sign_in(secondary).status_code == 200
        eligible = change(recovery, 'POST', f'{AUTH}/forgot-password', {'email': MAILBOX})
        unknown = change(recovery, 'POST', f'{AUTH}/forgot-password', {'email': 'unknown@example.net'})
        assert eligible.status_code == unknown.status_code == 202
        assert eligible.json() == unknown.json() and mailbox[-1][1] == 'reset'
        body = {'token': mailbox[-1][2], 'password': NEW_PASSWORD, 'confirm_password': NEW_PASSWORD}
        assert change(recovery, 'POST', f'{AUTH}/reset-password', body).status_code == 204
        assert change(recovery, 'POST', f'{AUTH}/reset-password', body).status_code == 400
        assert primary.get(f'{AUTH}/me').status_code == secondary.get(f'{AUTH}/me').status_code == 401
        assert sign_in(primary, password=NEW_PASSWORD).status_code == 200
        edited = change(primary, 'PATCH', USER, {'first_name': 'Grace', 'avatar_url': 'https://example.com/avatar.png'})
        assert edited.json()['id'] == account['id'] and edited.json()['first_name'] == 'Grace'
        assert sign_in(secondary, password=NEW_PASSWORD).status_code == 200
        body = {'current_password': NEW_PASSWORD, 'password': PASSWORD, 'confirm_password': PASSWORD}
        result = change(primary, 'POST', f'{USER}/change-password', body)
        assert result.status_code == 200, result.text
        assert primary.get(f'{AUTH}/me').status_code == 200 and secondary.get(f'{AUTH}/me').status_code == 401
        assert change(primary, 'POST', f'{AUTH}/logout-all').status_code == 204
        assert primary.get(f'{AUTH}/me').status_code == 401


def test_email_configuration_blocks_new_mail_but_preserves_issued_links(accounts, monkeypatch):
    _, mailbox = accounts
    with browser() as client:
        assert client.get(f'{AUTH}/config').json()['email_enabled'] is True
        assert sign_up(client).status_code == 202
        verification_token = mailbox[-1][2]
        recovery = change(client, 'POST', f'{AUTH}/forgot-password', {'email': MAILBOX})
        assert recovery.status_code == 202 and mailbox[-1][1] == 'reset'
        reset_token = mailbox[-1][2]

        monkeypatch.delenv('T360_SMTP_HOST')
        get_settings.cache_clear()
        config = client.get(f'{AUTH}/config').json()
        assert config['enabled'] is True and config['email_enabled'] is False
        assert config['development_mail_inbox'] is None
        requests = [sign_up(client, 'new@example.com')]
        for action in ('forgot-password', 'resend-verification'):
            requests.append(change(client, 'POST', f'{AUTH}/{action}', {'email': MAILBOX}))
        assert all(response.status_code == 503 and response.json()['detail']['code'] == 'email_unavailable'
                   for response in requests)
        assert len(mailbox) == 2
        assert sign_in(client).json()['detail']['code'] == 'verification_required'
        assert client.get(PROJECTS).status_code == 401
        assert change(client, 'POST', f'{AUTH}/verify-email', {'token': verification_token}).status_code == 204
        reset = {'token': reset_token, 'password': NEW_PASSWORD, 'confirm_password': NEW_PASSWORD}
        assert change(client, 'POST', f'{AUTH}/reset-password', reset).status_code == 204
        assert sign_in(client, password=NEW_PASSWORD).status_code == 200


def test_projects_and_studies_are_private_and_revision_checked(accounts):
    db_session, mailbox = accounts
    with browser() as owner, browser() as other:
        account = verified_user(owner, mailbox)
        verified_user(other, mailbox, 'other@example.com')
        owner_session_id = owner.get(f'{USER}/sessions').json()[0]['id']
        assert change(other, 'DELETE', f'{USER}/sessions/{owner_session_id}').status_code == 404
        created = change(owner, 'POST', PROJECTS, {'name': 'Private shaft assembly'})
        assert created.status_code == 201, created.text
        path = f'{PROJECTS}/{created.json()["id"]}'
        sketch = {'drawing_id': 'test-drawing', 'units': 'mm', 'entities': [
            {'id': 'ring', 'type': 'circle', 'layer': 'Geometry', 'points': [[0, 0]], 'radius': 5},
        ]}
        save = {'name': 'Private shaft assembly', 'revision': 1, 'project_data': {'sketch': sketch}}
        assert other.get(PROJECTS).json() == []
        assert other.get(path).status_code == 404
        assert change(other, 'PUT', path, save).status_code == 404
        assert other.get(path + '/studies').status_code == 404
        assert other.get(f'{USER}/sessions', headers={'X-T360-Account': account['id']}).status_code == 401
        saved = change(owner, 'PUT', path, save)
        assert saved.status_code == 200, saved.text
        assert saved.json()['revision'] == 2 and saved.json()['project_data']['sketch']['drawing_id'] == 'test-drawing'
        assert change(owner, 'PUT', path, save).status_code == 409
        study = {'name': 'Signed stack', 'project_revision': 2, 'kind': 'stack', 'input': {
            'components': [{'name': 'Shaft', 'nominal': 10, 'tolerance': .2}], 'lower_spec': 9, 'upper_spec': 11,
        }}
        recorded = change(owner, 'POST', path + '/studies', study)
        assert recorded.status_code == 201, recorded.text
        study_path = path + '/studies/' + recorded.json()['id']
        assert owner.get(study_path).json()['result']['nominal'] == 10
        assert other.get(study_path).status_code == 404
        assert change(other, 'POST', path + '/studies', study).status_code == 404
        geometry = {'name': 'Ring diameter', 'project_revision': 2, 'kind': 'geometry', 'input': {
            'sketch': sketch, 'recipe': {'kind': 'diameter', 'entity_ids': ['ring']},
            'variations': [{'entity_id': 'ring', 'parameter': 'diameter',
                            'distribution': {'kind': 'uniform', 'minimum': -.1, 'maximum': .1}}],
        }}
        recorded = change(owner, 'POST', path + '/studies', geometry)
        assert recorded.status_code == 201, recorded.text
        assert recorded.json()['result']['measurement']['value'] == 10
        extract = change(owner, 'POST', '/api/v1/analysis/import-drawing', sketch).json()
        ring = extract['features'][0]
        cad_stack = {'name': 'CAD stack', 'project_revision': 2, 'kind': 'cad_stack', 'input': {
            'sketch': sketch, 'revision': 1, 'units': 'mm', 'automatic_relationship': True,
            'lower_spec': 0, 'upper_spec': 100, 'terms': [{'feature_id': ring['id'], 'signature': ring['signature'],
                'name': 'Ring', 'plus': .1, 'minus': .1, 'coefficient': 1, 'reviewed': True}],
        }}
        recorded = change(owner, 'POST', path + '/studies', cad_stack)
        assert recorded.status_code == 201 and recorded.json()['result']['revision'] == 1, recorded.text
        sketch['entities'][0]['radius'] = 6
        assert change(owner, 'POST', path + '/studies', geometry).json()['detail']['code'] == 'drawing_changed'
        historical = owner.get(study_path).json()
        legacy = owner.get(path).json()
        upgrade = change(owner, 'PUT', path, {
            'name': legacy['name'], 'revision': legacy['revision'],
            'project_data': part_payload(legacy['id'], [legacy['project_data']['sketch']]),
        })
        assert upgrade.status_code == 200, upgrade.text
        assert owner.get(study_path).json() == historical
        assert change(owner, 'DELETE', USER, {'confirmation': 'DELETE', 'current_password': PASSWORD}).status_code == 204
        assert owner.get(path).status_code == 401
        with db_session() as db:
            assert db.scalar(select(Project)) is None


def test_creating_a_project_can_atomically_save_a_draft(accounts):
    _, mailbox = accounts
    with browser() as owner, browser() as other:
        verified_user(owner, mailbox)
        verified_user(other, mailbox, 'other@example.com')
        sketch = {'drawing_id': 'scratch-drawing', 'revision': 4, 'units': 'mm', 'edit_state': 'finished',
                  'entities': [{'id': 'ring', 'type': 'circle', 'layer': 'Geometry', 'points': [[0, 0]], 'radius': 5}]}
        extrusion = {'id': 'boss', 'kind': 'extrude', 'boundary_id': 'ring', 'depth': 10, 'hole_ids': []}
        finish = {'id': 'finish-edge', 'kind': 'fillet', 'base_id': 'boss', 'edge_id': 'edge-1', 'size': .5}
        data = {'drawing_name': 'Scratch ring', 'sketch': sketch, 'features': [extrusion, finish]}
        payload = {'name': 'Saved scratch ring', 'project_data': data}

        invalid = {'name': payload['name'], 'project_data': {**data, 'features': [finish, extrusion]}}
        assert change(owner, 'POST', PROJECTS, invalid).status_code == 422
        assert owner.get(PROJECTS).json() == []

        response = change(owner, 'POST', PROJECTS, payload)
        assert response.status_code == 201, response.text
        saved = response.json()
        assert saved['revision'] == 1
        assert saved['project_data']['drawing_name'] == data['drawing_name']
        assert saved['project_data']['features'] == data['features']
        assert saved['project_data']['sketch']['drawing_id'] == sketch['drawing_id']
        assert saved['project_data']['sketch']['revision'] == sketch['revision']
        assert [entity['id'] for entity in saved['project_data']['sketch']['entities']] == ['ring']
        path = f'{PROJECTS}/{saved["id"]}'
        assert owner.get(path).json() == saved
        assert other.get(PROJECTS).json() == []
        assert other.get(path).status_code == 404

        empty = change(owner, 'POST', PROJECTS, {'name': 'Empty project'}).json()
        assert empty['revision'] == 1
        assert empty['project_data'] == {'drawing_name': 'Untitled drawing', 'sketch': None, 'features': []}
        assert owner.get(path).json() == saved


def test_rate_limit_is_shared_and_generic(accounts):
    with browser() as first, browser() as second:
        for _ in range(8):
            assert sign_in(first, 'rate-test@example.com').status_code == 401
        limited = sign_in(second, 'RATE-TEST@example.com')
        assert limited.status_code == 429 and int(limited.headers['Retry-After']) > 0


def start_provider(client, action='sign_in', provider='google'):
    response = change(client, 'POST', f'{AUTH}/oauth/{provider}/start', {'action': action})
    assert response.status_code == 200, response.text
    return {k: v[0] for k, v in parse_qs(urlsplit(response.json()['authorization_url']).query).items()}


def test_oidc_state_browser_binding_no_merge_and_explicit_link(accounts, monkeypatch):
    db_session, mailbox = accounts
    claims = {'sub': 'provider-subject', 'email': MAILBOX, 'email_verified': True}
    exchanges = []

    def exchange(provider, credentials, code, verifier, callback, nonce_digest):
        exchanges.append((provider, code, verifier, callback, nonce_digest))
        return claims

    monkeypatch.setattr(oidc, 'exchange_claims', exchange)
    callback_path = f'{AUTH}/oauth/google/callback'
    with browser() as account, browser() as external, browser() as unrelated:
        user = verified_user(account, mailbox)
        attempt = start_provider(external)
        uri = {'state': attempt['state'], 'code': 'synthetic-code'}
        assert unrelated.get(callback_path, params=uri).headers['Location'].endswith('provider-error')
        assert not exchanges
        assert external.get(callback_path, params=uri).headers['Location'].endswith('provider-error')
        provider, code, verifier, callback, nonce = exchanges[0]
        assert provider == 'google' and code == 'synthetic-code'
        assert callback == ORIGIN + callback_path == attempt['redirect_uri']
        assert attempt['code_challenge_method'] == 'S256'
        assert attempt['code_challenge'] == urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip('=')
        assert nonce == token_hash(attempt['nonce'])
        assert external.get(callback_path, params=uri).headers['Location'].endswith('provider-error')
        assert external.get(f'{AUTH}/me').status_code == 401 and len(exchanges) == 1
        with db_session() as db:
            assert db.scalar(select(OAuthAttempt)) is None
            assert db.scalar(select(ExternalIdentity)) is None
        linked = start_provider(account, 'link')
        assert account.get(callback_path, params={**uri, 'state': linked['state']}).headers['Location'].endswith('linked')
        linked_user = account.get(f'{AUTH}/me').json()
        assert linked_user['id'] == user['id'] and linked_user['providers'] == ['google']
        new = start_provider(external)
        assert external.get(callback_path, params={**uri, 'state': new['state']}).headers['Location'] == '/login?status=provider-success'
        assert external.get(f'{AUTH}/me').json()['id'] == user['id']


def test_unverified_provider_cannot_access_projects_or_survive_mailbox_recovery(accounts, monkeypatch):
    db_session, mailbox = accounts
    monkeypatch.setattr(oidc, 'exchange_claims', lambda *_: {'sub': 'pending-subject', 'email': MAILBOX})
    path = f'{AUTH}/oauth/microsoft/callback'
    with browser() as external, browser() as recipient:
        attempt = start_provider(external, provider='microsoft')
        assert external.get(path, params={'state': attempt['state'], 'code': 'synthetic'}).headers['Location'].endswith('status=sent')
        assert external.get(PROJECTS).status_code == 401
        denied = change(recipient, 'POST', f'{AUTH}/verify-email', {'token': mailbox[-1][2], 'password': PASSWORD})
        assert denied.status_code == 400 and denied.json()['detail']['code'] == 'verification_browser'
        assert change(recipient, 'POST', f'{AUTH}/forgot-password', {'email': MAILBOX}).status_code == 202
        reset = {'token': mailbox[-1][2], 'password': NEW_PASSWORD, 'confirm_password': NEW_PASSWORD}
        assert change(recipient, 'POST', f'{AUTH}/reset-password', reset).status_code == 204
        assert sign_in(recipient, password=NEW_PASSWORD).status_code == 200
        with db_session() as db:
            assert db.scalar(select(ExternalIdentity)) is None
        attempt = start_provider(external, provider='microsoft')
        assert external.get(path, params={'state': attempt['state'], 'code': 'synthetic'}).headers['Location'].endswith('provider-error')
        assert external.get(PROJECTS).status_code == 401


@pytest.mark.parametrize('provider', ['google', 'microsoft'])
def test_oidc_requires_signature_issuer_audience_and_nonce(provider, monkeypatch):
    tenant = '7817a5fb-1a21-452b-8d69-ec9e52304996'
    credentials = ProviderCredentials('test-app-id', 'synthetic-secret', tenant)
    remote = oidc.endpoints(provider, credentials)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    wrong_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True)
    public['kid'] = 'fixed-kid'
    issued_at = int(now().timestamp())
    valid = dict(iss=remote.issuer, aud=credentials.client_id, exp=issued_at + 120, iat=issued_at,
                 sub='subject-123', nonce='known-nonce', tid=tenant)
    encoded = ''
    callback = ORIGIN + f'{AUTH}/oauth/{provider}/callback'

    def fixture(request):
        if str(request.url) == remote.token:
            params = parse_qs(request.content.decode())
            assert params['redirect_uri'] == [callback] and params['code_verifier'] == ['known-verifier']
            return httpx.Response(200, json={'id_token': encoded})
        assert str(request.url) == remote.jwks
        return httpx.Response(200, json={'keys': [public]})

    real_client = httpx.Client
    monkeypatch.setattr(oidc.httpx, 'Client', lambda **kw: real_client(transport=httpx.MockTransport(fixture), **kw))

    def exchange(claims, signer):
        nonlocal encoded
        encoded = jwt.encode(claims, signer, algorithm='RS256', headers={'kid': public['kid']})
        return oidc.exchange_claims(provider, credentials, 'test-code', 'known-verifier', callback, token_hash('known-nonce'))

    assert exchange(valid, key)['sub'] == valid['sub']
    with pytest.raises(jwt.InvalidSignatureError):
        exchange(valid, wrong_key)
    for patch in ({'iss': 'https://wrong.example.com'}, {'aud': 'other-client'}, {'nonce': 'other-nonce'}):
        with pytest.raises((jwt.PyJWTError, ValueError)):
            exchange({**valid, **patch}, key)
    if provider == 'microsoft':
        with pytest.raises(ValueError):
            exchange({**valid, 'tid': 'unrelated-tenant'}, key)


def part_payload(document_id, sketches, features=()):
    units = sketches[0]['units'] if sketches else 'mm'
    return {'schema_version': 2, 'document': {
        'schema_version': 2, 'document_id': document_id, 'revision': 4, 'name': 'Native part', 'units': units,
        'sketches': [{'name': f'Sketch {index + 1}', 'visible': index == 0, 'sketch': sketch}
                     for index, sketch in enumerate(sketches)],
        'active_sketch_id': sketches[-1]['drawing_id'] if sketches else None,
        'features': [{'sketch_id': sketch_id, 'recipe': recipe} for sketch_id, recipe in features],
        'parameters': {'stock': {'name': 'Stock', 'value': 10, 'unit': 'mm', 'description': 'Thickness'}},
    }}


def test_part_projects_upgrade_on_save_without_downgrading_or_rewriting_on_read(accounts):
    db_session, mailbox = accounts
    with browser() as owner, browser() as other:
        verified_user(owner, mailbox)
        verified_user(other, mailbox, 'other@example.com')
        empty = change(owner, 'POST', PROJECTS, {'name': 'Empty'}).json()
        empty_path = f'{PROJECTS}/{empty["id"]}'
        assert owner.get(empty_path + '?payload_version=2').json()['project_data']['sketch'] is None
        native = {'drawing_id': 'first', 'revision': 7, 'edit_state': 'finished', 'units': 'mm',
                  'entities': [{'id': 'circle', 'type': 'circle', 'points': [[20, 30]], 'radius': 5}]}
        boss = {'id': 'boss', 'kind': 'extrude', 'boundary_id': 'circle', 'depth': 10, 'hole_ids': []}
        trim = {'id': 'trim', 'kind': 'fillet', 'base_id': 'boss', 'edge_id': 'edge-1', 'size': 1}
        old = change(owner, 'POST', PROJECTS, {'name': 'Legacy', 'project_data': {
            'drawing_name': 'Legacy sketch', 'sketch': native, 'features': [boss, trim],
        }}).json()
        path = f'{PROJECTS}/{old["id"]}'
        with db_session() as db:
            project = db.scalar(select(Project).where(Project.id == old['id']))
            del project.project_data['sketch']['drawing_id']
            flag_modified(project, 'project_data')
            db.commit()

        opened = owner.get(path + '?payload_version=2')
        assert opened.status_code == 200, opened.text
        legacy = opened.json()['project_data']
        assert legacy['sketch']['revision'] == 7 and legacy['sketch']['edit_state'] == 'finished'
        assert owner.get(path).json() == opened.json()
        assert legacy['features'] == [boss, trim]
        with db_session() as db:
            project = db.scalar(select(Project).where(Project.id == old['id']))
            assert 'drawing_id' not in project.project_data['sketch'] and project.revision == old['revision']

        first = legacy['sketch']
        second = {**native, 'drawing_id': 'second', 'revision': 3}
        third = {**native, 'drawing_id': 'third', 'revision': 9, 'entities': []}
        second['annotations'] = [{'id': 'diameter', 'type': 'diameter', 'refs': ['circle'],
                                  'measured_value': 10, 'units': 'mm'}]
        second['gdt'] = [
            {'id': 'datum', 'kind': 'datum', 'entity_id': 'circle', 'label': 'A'},
            {'id': 'designated', 'kind': 'dimension_designation', 'annotation_id': 'diameter', 'designation': 'basic'},
        ]
        other_recipe = {**boss, 'id': 'tool'}
        data = part_payload(old['id'], [first, second, third],
                            [(first['drawing_id'], boss), ('second', other_recipe), (first['drawing_id'], trim)])
        write = {'name': 'Upgraded', 'revision': old['revision'], 'project_data': data}
        assert other.get(path + '?payload_version=2').status_code == 404
        assert change(other, 'PUT', path, write).status_code == 404
        saved = change(owner, 'PUT', path, write)
        assert saved.status_code == 200, saved.text
        versioned = saved.json()
        assert owner.get(path + '?payload_version=2').json() == versioned
        assert versioned['project_data']['document']['features'] == data['document']['features']
        assert versioned['project_data']['document']['active_sketch_id'] == 'third'
        assert versioned['project_data']['document']['parameters'] == data['document']['parameters']
        assert [entry['sketch']['revision'] for entry in versioned['project_data']['document']['sketches']] == [7, 3, 9]
        restored = versioned['project_data']['document']['sketches'][1]['sketch']
        assert restored['annotations'][0]['refs'] == ['circle'] and restored['gdt'] == second['gdt']
        assert owner.get(path).json()['detail']['code'] == 'project_payload_version_conflict'
        assert change(owner, 'PUT', path, write).json()['detail']['code'] == 'project_revision_conflict'
        legacy_write = {**write, 'revision': versioned['revision'], 'project_data': legacy}
        assert change(owner, 'PUT', path, legacy_write).json()['detail']['code'] == 'project_payload_version_conflict'
        assert owner.get(path + '?payload_version=2').json() == versioned


@pytest.mark.parametrize('version', [2, 3])
def test_legacy_driven_project_upgrades_without_rewriting_the_original_or_its_study(accounts, version):
    db_session, mailbox = accounts
    data = json.loads((Path(__file__).resolve().parents[1] / 'fixtures/step-07-legacy-project.json').read_text())
    del data['sketch']['plane']  # Exercise a row written before the legacy plane field existed.
    with browser() as owner, browser() as other:
        verified_user(owner, mailbox)
        verified_user(other, mailbox, 'unrelated@example.com')
        created = change(owner, 'POST', PROJECTS, {'name': 'Legacy driven plate', 'project_data': data})
        assert created.status_code == 201, created.text
        project = created.json()
        path = f'{PROJECTS}/{project["id"]}'
        supported = path + f'?payload_version={version}'
        original = project['project_data']
        sketch = original['sketch']

        historical = change(owner, 'POST', path + '/studies', {
            'name': 'Original gage study', 'project_revision': project['revision'], 'kind': 'geometry',
            'input': {'sketch': sketch, 'recipe': {'kind': 'diameter', 'entity_ids': ['gage-circle']},
                      'variations': [{'entity_id': 'gage-circle', 'parameter': 'diameter',
                                      'distribution': {'kind': 'uniform', 'minimum': -.1, 'maximum': .1}}]},
        })
        assert historical.status_code == 201, historical.text
        study = historical.json()
        study_path = path + '/studies/' + study['id']
        assert study['result']['measurement']['value'] == 6

        # Simulate an original row with optional fields that predate normalization.
        with db_session() as db:
            row = db.scalar(select(Project).where(Project.id == project['id']))
            row.project_data = data
            original_updated_at = row.updated_at
            db.commit()
        assert owner.get(supported).json() == project
        assert owner.get(path).json() == project
        with db_session() as db:
            row = db.scalar(select(Project).where(Project.id == project['id']))
            assert row.project_data == data and row.revision == project['revision'] and row.updated_at == original_updated_at
        assert sketch['drawing_id'] == data['sketch']['drawing_id'] and sketch['revision'] == 7
        assert 'plane' not in data['sketch'] and sketch['plane'] == 'XY'
        assert sketch['gdt'] == data['sketch']['gdt']
        legacy_solid = change(owner, 'POST', '/api/v1/solids/model', {'sketch': sketch, 'features': original['features']})
        assert legacy_solid.status_code == 200, legacy_solid.text
        assert legacy_solid.json()['features'][-1]['volume'] == pytest.approx(12_000, rel=1e-8, abs=1e-5)

        second = {'drawing_id': 'new-reference-sketch', 'revision': 1, 'units': 'mm', 'edit_state': 'finished',
                  'entities': [{'id': 'reference-line', 'type': 'line', 'points': [[0, 0], [10, 0]]}]}
        sketches = [sketch, second]
        if version == 3:
            second['plane'] = 'XZ'
            sketches.append({'drawing_id': 'side-reference', 'revision': 1, 'units': 'mm', 'plane': 'YZ',
                             'entities': [{'id': 'side-gage', 'type': 'circle', 'points': [[2, 3]], 'radius': 3}]})
        owned_features = [(sketch['drawing_id'], original['features'][0])]
        payload = {**part_payload(project['id'], sketches, owned_features), 'schema_version': version}
        write = {'name': project['name'], 'revision': project['revision'], 'project_data': payload}
        assert other.get(supported).status_code == 404
        assert other.get(study_path).status_code == 404
        assert change(other, 'PUT', path, write).status_code == 404
        updated = change(owner, 'PUT', path, write)
        assert updated.status_code == 200, updated.text
        saved = owner.get(supported).json()
        assert saved == updated.json()
        part = saved['project_data']['document']
        assert saved['project_data']['schema_version'] == version
        assert part['sketches'][0]['sketch'] == sketch
        assert part['sketches'][1]['sketch']['entities'][0]['id'] == 'reference-line'
        expected_planes = ['XY', 'XZ', 'YZ'] if version == 3 else ['XY', 'XY']
        assert [entry['sketch']['plane'] for entry in part['sketches']] == expected_planes
        assert owner.get(study_path).json() == study

        model = {'schema_version': 2, 'document_id': part['document_id'], 'document_revision': part['revision'],
                 'units': 'mm', 'sketches': [entry['sketch'] for entry in part['sketches']], 'features': part['features']}
        replay = change(owner, 'POST', '/api/v1/solids/model', model)
        assert replay.status_code == 200, replay.text
        assert replay.json()['features'][-1]['volume'] == pytest.approx(12_000, rel=1e-8, abs=1e-5)
        stale = change(owner, 'PUT', path, write)
        assert stale.status_code == 409 and stale.json()['detail']['code'] == 'project_revision_conflict'
        old_write = change(owner, 'PUT', path, {**write, 'revision': saved['revision'], 'project_data': original})
        assert old_write.status_code == 409 and old_write.json()['detail']['code'] == 'project_payload_version_conflict'
        assert owner.get(supported).json() == saved

        if version == 3:
            assert owner.get(path).json()['detail']['code'] == 'project_payload_version_conflict'
            old_read = owner.get(path + '?payload_version=2')
            assert old_read.status_code == 409 and old_read.json()['detail']['code'] == 'project_payload_version_conflict'
            xy_only = part_payload(project['id'], [sketch], owned_features)
            current_write = {**write, 'revision': saved['revision']}
            rejected = change(owner, 'PUT', path, {**current_write, 'project_data': xy_only})
            assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'project_payload_version_conflict'
            moved = {**part_payload(project['id'], [{**sketch, 'plane': 'XZ'}, *sketches[1:]], owned_features),
                     'schema_version': 3}
            rejected = change(owner, 'PUT', path, {**current_write, 'project_data': moved})
            assert rejected.status_code == 422 and rejected.json()['detail']['code'] == 'sketch_plane_changed'
            with db_session() as db:
                row = db.scalar(select(Project).where(Project.id == project['id']))
                assert row.project_data == saved['project_data'] and row.revision == saved['revision']

            side = part['sketches'][2]['sketch']
            study_write = {
                'name': 'Side gage', 'project_revision': saved['revision'], 'kind': 'geometry',
                'source': {'document_id': part['document_id'], 'sketch_id': side['drawing_id'], 'sketch_revision': side['revision']},
                'input': {'sketch': side, 'recipe': {'kind': 'diameter', 'entity_ids': ['side-gage']},
                          'variations': [{'entity_id': 'side-gage', 'parameter': 'diameter',
                                          'distribution': {'kind': 'uniform', 'minimum': -.1, 'maximum': .1}}]},
            }
            wrong_source = {**study_write, 'input': {**study_write['input'], 'sketch': {**side, 'plane': 'XZ'}}}
            rejected = change(owner, 'POST', path + '/studies', wrong_source)
            assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'drawing_changed'
            side_study = change(owner, 'POST', path + '/studies', study_write)
            assert side_study.status_code == 201, side_study.text
            assert side_study.json()['input']['sketch']['plane'] == 'YZ'
            assert side_study.json()['result']['measurement']['value'] == 6

            removed = change(owner, 'PUT', path, {**current_write, 'project_data': {**xy_only, 'schema_version': 3}})
            assert removed.status_code == 200, removed.text
            trimmed = removed.json()
            assert trimmed['project_data']['schema_version'] == 3
            rejected = change(owner, 'PUT', path, {**current_write, 'revision': trimmed['revision'], 'project_data': xy_only})
            assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'project_payload_version_conflict'
            assert owner.get(supported).json() == trimmed
            assert owner.get(study_path).json() == study


@pytest.mark.parametrize('invalid', ['schema', 'active', 'units', 'owner', 'mixed', 'plane', 'nonfinite', 'size'])
def test_part_project_payload_validation(accounts, invalid):
    _, mailbox = accounts
    with browser() as owner:
        verified_user(owner, mailbox)
        sketch = {'drawing_id': 'a', 'units': 'mm', 'entities': []}
        data = part_payload('part', [sketch])
        document = data['document']
        if invalid == 'schema':
            document['schema_version'] = 9
        elif invalid == 'active':
            document['active_sketch_id'] = 'missing'
        elif invalid == 'units':
            document['units'] = 'in'
        elif invalid == 'owner':
            document['features'] = [{'sketch_id': 'missing', 'recipe': {
                'id': 'pad', 'kind': 'extrude', 'boundary_id': 'outline', 'depth': 10,
            }}]
        elif invalid == 'mixed':
            data['sketch'] = sketch
        elif invalid == 'plane':
            sketch['plane'] = 'YZ'
        elif invalid == 'nonfinite':
            document['parameters']['stock']['value'] = 'NaN'
        else:
            sketch['warnings'] = ['x' * (5 * 1024 * 1024)]
        response = change(owner, 'POST', PROJECTS, {'name': 'Invalid part', 'project_data': data})
        assert response.status_code == (413 if invalid == 'size' else 422), response.text[:500]
        assert owner.get(PROJECTS).json() == []


def test_part_studies_require_the_exact_saved_sketch_even_when_it_is_not_active(accounts):
    _, mailbox = accounts
    with browser() as owner:
        verified_user(owner, mailbox)
        sketch = {'drawing_id': 'ring-drawing', 'revision': 2, 'units': 'mm', 'entities': [
            {'id': 'ring', 'type': 'circle', 'points': [[0, 0]], 'radius': 5},
        ]}
        other = {**sketch, 'drawing_id': 'other-sketch'}
        data = part_payload('study-part', [sketch, other])
        created = change(owner, 'POST', PROJECTS, {'name': 'Studied part', 'project_data': data})
        assert created.status_code == 201, created.text
        project_path = f'{PROJECTS}/{created.json()["id"]}'
        path = project_path + '/studies'
        request = {'name': 'Ring diameter', 'project_revision': 1, 'kind': 'geometry', 'input': {
            'sketch': sketch, 'recipe': {'kind': 'diameter', 'entity_ids': ['ring']},
            'variations': [{'entity_id': 'ring', 'parameter': 'diameter',
                            'distribution': {'kind': 'uniform', 'minimum': -.1, 'maximum': .1}}],
        }}
        assert change(owner, 'POST', path, request).json()['detail']['code'] == 'drawing_changed'
        ref = {'document_id': 'study-part', 'sketch_id': 'ring-drawing', 'sketch_revision': 2}
        for key, value in [('document_id', 'other-part'), ('sketch_id', 'other-sketch'), ('sketch_revision', 3)]:
            rejected = change(owner, 'POST', path, {**request, 'source': {**ref, key: value}})
            assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'drawing_changed'
        saved = change(owner, 'POST', path, {**request, 'source': ref})
        assert saved.status_code == 201, saved.text
        study = saved.json()
        assert study['input']['source'] == ref and study['result']['measurement']['value'] == 10
        sketch['entities'][0]['radius'] = 6
        updated = change(owner, 'PUT', project_path, {'name': 'Later part', 'revision': 1, 'project_data': data})
        assert updated.status_code == 200, updated.text
        assert owner.get(f'{path}/{study["id"]}').json() == study
