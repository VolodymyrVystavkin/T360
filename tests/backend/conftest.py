import pytest

from app.accounts.security import authenticated, require_csrf
from app.main import app


@pytest.fixture
def engineering_session(monkeypatch):
    # Engineering fixtures exercise calculation and file validation without a database.
    # API access tests use the real session and CSRF dependencies.
    monkeypatch.setitem(app.dependency_overrides, authenticated, lambda: None)
    monkeypatch.setitem(app.dependency_overrides, require_csrf, lambda: None)
