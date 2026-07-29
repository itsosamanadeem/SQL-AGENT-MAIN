from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import os
import re
import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jwt import InvalidTokenError
from pwdlib import PasswordHash
from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column, relationship

try:
    from .connector import Base, DatabaseConnector, app_db, build_postgres_db_uri
except ImportError:
    from connector import Base, DatabaseConnector, app_db, build_postgres_db_uri

load_dotenv()

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/token")
password_hash = PasswordHash.recommended()
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def build_auth_db_uri() -> str:
    return build_postgres_db_uri()


@dataclass(frozen=True)
class AuthContext:
    user_id: str
    email: str
    full_name: str | None
    organization_id: str | None
    organization_role: str | None
    session_id: str | None
    claims: dict[str, Any]


class UserAccount(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(160))
    hashed_password: Mapped[str] = mapped_column(String, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    memberships: Mapped[list["OrganizationMember"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    created_by_user_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    memberships: Mapped[list["OrganizationMember"]] = relationship(
        back_populates="organization",
        cascade="all, delete-orphan",
    )


class OrganizationMember(Base):
    __tablename__ = "organization_members"
    __table_args__ = (UniqueConstraint("organization_id", "user_id", name="uq_org_member"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String(32), default="owner", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    organization: Mapped[Organization] = relationship(back_populates="memberships")
    user: Mapped[UserAccount] = relationship(back_populates="memberships")


class AuthStore:
    def __init__(self, connector: DatabaseConnector | str | None = None):
        if isinstance(connector, str):
            connector = DatabaseConnector(connector)
        self.connector = connector or app_db
        self.session_factory = self.connector.session_factory

    def setup(self) -> None:
        self.connector.create_all(Base.metadata)

    def create_user(
        self,
        email: str,
        password: str,
        full_name: str | None = None,
        organization_name: str | None = None,
        invited_organization_id: str | None = None,
        invited_role: str | None = None,
    ) -> AuthContext:
        normalized_email = normalize_email(email)
        validate_password(password)
        user_id = str(uuid4())

        with self.session_factory() as session:
            existing_user = session.scalar(select(UserAccount.id).where(UserAccount.email == normalized_email))
            if existing_user:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists.",
                )

            user = UserAccount(
                id=user_id,
                email=normalized_email,
                full_name=clean_name(full_name),
                hashed_password=password_hash.hash(password),
            )
            session.add(user)
            session.flush()

            organization_id = invited_organization_id
            role = invited_role or "owner"

            if not organization_id:
                organization = Organization(
                    id=str(uuid4()),
                    name=clean_name(organization_name) or default_organization_name(normalized_email),
                    created_by_user_id=user_id,
                )
                session.add(organization)
                session.flush()
                organization_id = organization.id

            membership = OrganizationMember(
                user_id=user_id,
                organization_id=organization_id,
                role=role,
            )
            session.add(membership)

            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Could not create the account. Please try again.",
                ) from None

            session.refresh(user)
            session.refresh(membership)
            return self._context_from_user(user, membership)

    def authenticate_user(self, email: str, password: str) -> AuthContext:
        normalized_email = normalize_email(email)
        with self.session_factory() as session:
            user = session.scalar(select(UserAccount).where(UserAccount.email == normalized_email))
            if not user or not password_hash.verify(password, user.hashed_password):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Incorrect email or password.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            if not user.is_active:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is disabled.")

            membership = self._primary_membership(session, user.id)
            return self._context_from_user(user, membership)

    def get_user_context(self, user_id: str) -> AuthContext:
        with self.session_factory() as session:
            user = session.get(UserAccount, user_id)
            if not user or not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User no longer exists or is disabled.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            membership = self._primary_membership(session, user.id)
            return self._context_from_user(user, membership)

    def get_user_context_for_organization(self, user_id: str, organization_id: str) -> AuthContext:
        with self.session_factory() as session:
            user = session.get(UserAccount, user_id)
            if not user or not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User no longer exists or is disabled.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            membership = session.scalar(
                select(OrganizationMember).where(
                    OrganizationMember.user_id == user_id,
                    OrganizationMember.organization_id == organization_id,
                )
            )
            if not membership:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You no longer have access to this organization.",
                )
            return self._context_from_user(user, membership)

    @staticmethod
    def _primary_membership(session, user_id: str) -> OrganizationMember | None:
        return session.scalar(
            select(OrganizationMember)
            .where(OrganizationMember.user_id == user_id)
            .order_by(OrganizationMember.created_at.desc())
        )

    @staticmethod
    def _context_from_user(
        user: UserAccount,
        membership: OrganizationMember | None,
        claims: dict[str, Any] | None = None,
    ) -> AuthContext:
        return AuthContext(
            user_id=user.id,
            email=user.email,
            full_name=user.full_name,
            organization_id=membership.organization_id if membership else None,
            organization_role=membership.role if membership else None,
            session_id=None,
            claims=claims or {},
        )


def get_jwt_secret() -> str:
    secret = os.getenv("AUTH_JWT_SECRET")
    if secret:
        return secret
    if os.getenv("APP_ENV", "development").lower() == "production":
        raise RuntimeError("AUTH_JWT_SECRET must be set in production.")
    return "dev-only-change-this-secret-before-production"


def create_access_token(auth: AuthContext) -> str:
    now = datetime.now(UTC)
    minutes = int(os.getenv("AUTH_ACCESS_TOKEN_MINUTES", "1440"))
    claims = {
        "sub": auth.user_id,
        "email": auth.email,
        "organization_id": auth.organization_id,
        "organization_role": auth.organization_role,
        "iat": now,
        "nbf": now,
        "exp": now + timedelta(minutes=minutes),
        "iss": os.getenv("AUTH_JWT_ISSUER", "sql-agent"),
        "typ": "access",
    }
    return jwt.encode(claims, get_jwt_secret(), algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(
            token,
            get_jwt_secret(),
            algorithms=["HS256"],
            issuer=os.getenv("AUTH_JWT_ISSUER", "sql-agent"),
            options={"require": ["sub", "exp", "iat", "nbf"]},
        )
    except InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None


async def get_current_auth(
    request: Request,
    token: str = Depends(oauth2_scheme),
) -> AuthContext:
    claims = decode_access_token(token)
    user_id = claims.get("sub")
    if not isinstance(user_id, str) or not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token is missing a user subject.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    auth_store: AuthStore = request.app.state.auth_store
    token_organization_id = claims.get("organization_id")
    if isinstance(token_organization_id, str) and token_organization_id:
        auth = auth_store.get_user_context_for_organization(user_id, token_organization_id)
    else:
        auth = auth_store.get_user_context(user_id)
    request.state.auth = AuthContext(
        user_id=auth.user_id,
        email=auth.email,
        full_name=auth.full_name,
        organization_id=auth.organization_id,
        organization_role=auth.organization_role,
        session_id=None,
        claims=claims,
    )
    return request.state.auth


def normalize_email(email: str) -> str:
    value = email.strip().lower()
    if not EMAIL_PATTERN.match(value):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid email address.")
    return value


def validate_password(password: str) -> None:
    if len(password) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Password must be at least 10 characters.",
        )


def clean_name(value: str | None) -> str | None:
    if not value:
        return None
    collapsed = " ".join(value.strip().split())
    return collapsed[:160] if collapsed else None


def default_organization_name(email: str) -> str:
    local_part = email.split("@", 1)[0].replace(".", " ").replace("_", " ")
    name = " ".join(word.capitalize() for word in local_part.split())
    return f"{name or 'My'} Workspace"
