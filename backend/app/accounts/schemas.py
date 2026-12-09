"""Validated requests and public account views."""
from datetime import datetime
import hmac
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SecretStr, StringConstraints, model_validator

from app.dxf.models import StrictModel
from .security import normalize_email

Email = Annotated[str, Field(min_length=3, max_length=254), AfterValidator(normalize_email)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100,
                                        pattern=r'^[^\x00-\x1f\x7f]+$')]
Token = Annotated[str, Field(min_length=43, max_length=43, pattern=r'^[A-Za-z0-9_-]{43}$')]

def unicode_password(value):
    value.get_secret_value().encode('utf-8')
    return value


Password = Annotated[SecretStr, Field(min_length=1, max_length=256), AfterValidator(unicode_password)]
NewPassword = Annotated[SecretStr, Field(min_length=15, max_length=256), AfterValidator(unicode_password)]
Provider = Literal['google', 'microsoft']


class EmailRequest(StrictModel):
    email: Email


class Login(EmailRequest):
    password: Password
    remember_me: bool = False


class NewCredentials(StrictModel):
    password: NewPassword
    confirm_password: NewPassword

    @model_validator(mode='after')
    def passwords_match(self):
        if not hmac.compare_digest(self.password.get_secret_value().encode(),
                                   self.confirm_password.get_secret_value().encode()):
            raise ValueError('Passwords must match.')
        return self


class Register(EmailRequest, NewCredentials):
    first_name: Name
    last_name: Name
    accept_terms: bool = False


class TokenRequest(StrictModel):
    token: Token


class VerifyEmail(TokenRequest):
    password: Password | None = None


class ResetPassword(NewCredentials, TokenRequest):
    pass


class ChangePassword(NewCredentials):
    current_password: Password | None = None


class DeleteAccount(StrictModel):
    confirmation: Literal['DELETE']
    current_password: Password | None = None


class UpdateProfile(StrictModel):
    first_name: Name | None = None
    last_name: Name | None = None
    avatar_url: str | None = Field(default=None, max_length=2048)

    @model_validator(mode='after')
    def avatar(self):
        if any(field in self.model_fields_set and getattr(self, field) is None
               for field in ('first_name', 'last_name')):
            raise ValueError('First and last names are required.')
        if self.avatar_url is not None:
            parts = urlsplit(self.avatar_url)
            if not self.avatar_url.isprintable() or parts.scheme != 'https' or not parts.hostname or parts.username or parts.password:
                raise ValueError('Use a public HTTPS URL for your avatar.')
        return self


class Account(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    email: str
    first_name: str
    last_name: str
    avatar_url: str | None
    role: str
    is_email_verified: bool
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime | None
    has_password: bool
    providers: list[Provider]


class SessionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    created_at: datetime
    expires_at: datetime
    last_activity_at: datetime
    client_label: str
    remembered: bool
    current: bool


class PublicConfig(BaseModel):
    enabled: bool
    principal_work_planes: bool
    email_enabled: bool
    development_mail_inbox: str | None = None
    providers: list[Provider]
    terms_version: str | None
    terms_url: str | None


class Accepted(BaseModel):
    message: str


class OAuthStart(StrictModel):
    action: Literal['sign_in', 'link'] = 'sign_in'
    remember_me: bool = False
    accept_terms: bool = False


class AuthorizationURL(BaseModel):
    url: str
