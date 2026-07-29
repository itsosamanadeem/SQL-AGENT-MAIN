from __future__ import annotations

import hashlib
import os
import secrets
import smtplib
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import DateTime, ForeignKey, Index, String, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column, relationship

try:
    from .auth import AuthContext, Organization, OrganizationMember, UserAccount, normalize_email
    from .chat_history import ChatSession
    from .connector import Base, DatabaseConnector, app_db
    from .database_connections import OrganizationDatabaseConnection
except ImportError:
    from auth import AuthContext, Organization, OrganizationMember, UserAccount, normalize_email
    from chat_history import ChatSession
    from connector import Base, DatabaseConnector, app_db
    from database_connections import OrganizationDatabaseConnection

OWNER = "owner"
ADMIN = "admin"
MEMBER = "member"
VALID_ROLES = {OWNER, ADMIN, MEMBER}
MANAGER_ROLES = {OWNER, ADMIN}


class OrganizationInvitation(Base):
    __tablename__ = "organization_invitations"
    __table_args__ = (
        Index("ix_org_invitations_org_status", "organization_id", "accepted_at", "revoked_at"),
        Index("ix_org_invitations_org_email", "organization_id", "email"),
        Index("ix_org_invitations_token_hash", "token_hash", unique=True),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False, default=MEMBER)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    invited_by_user_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    accepted_by_user_id: Mapped[str | None] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="SET NULL"),
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    invited_by: Mapped[UserAccount] = relationship(foreign_keys=[invited_by_user_id])
    accepted_by: Mapped[UserAccount | None] = relationship(foreign_keys=[accepted_by_user_id])


class OrganizationMemberStore:
    def __init__(self, connector: DatabaseConnector | str | None = None):
        if isinstance(connector, str):
            connector = DatabaseConnector(connector)
        self.connector = connector or app_db
        self.session_factory = self.connector.session_factory

    def setup(self) -> None:
        self.connector.create_all(Base.metadata)

    def list_members(self, auth: AuthContext) -> list[dict[str, Any]]:
        organization_id = require_org(auth)
        require_manager(auth)
        statement = (
            select(OrganizationMember, UserAccount)
            .join(UserAccount, UserAccount.id == OrganizationMember.user_id)
            .where(OrganizationMember.organization_id == organization_id)
            .order_by(OrganizationMember.created_at.asc())
        )
        with self.session_factory() as session:
            return [member_to_dict(member, user) for member, user in session.execute(statement).all()]

    def update_member_role(self, auth: AuthContext, member_id: str, role: str) -> dict[str, Any]:
        organization_id = require_org(auth)
        require_owner(auth)
        next_role = validate_role(role)

        with self.session_factory() as session:
            member = session.scalar(
                select(OrganizationMember).where(
                    OrganizationMember.id == member_id,
                    OrganizationMember.organization_id == organization_id,
                )
            )
            if not member:
                raise_not_found("Organization member not found.")

            if member.role == OWNER and next_role != OWNER:
                ensure_not_last_owner(session, organization_id, member.user_id)

            member.role = next_role
            session.commit()

            user = session.get(UserAccount, member.user_id)
            return member_to_dict(member, user)

    def remove_member(self, auth: AuthContext, member_id: str) -> dict[str, Any]:
        organization_id = require_org(auth)
        require_owner(auth)

        with self.session_factory() as session:
            member = session.scalar(
                select(OrganizationMember).where(
                    OrganizationMember.id == member_id,
                    OrganizationMember.organization_id == organization_id,
                )
            )
            if not member:
                raise_not_found("Organization member not found.")
            if member.role == OWNER:
                ensure_not_last_owner(session, organization_id, member.user_id)
            if member.user_id == auth.user_id:
                raise HTTPException(status_code=422, detail="You cannot remove yourself from the organization.")

            removed_user_id = member.user_id
            removed_user = session.get(UserAccount, removed_user_id)
            if not removed_user:
                raise_not_found("User account not found.")

            session.query(ChatSession).filter(
                ChatSession.created_by_user_id == removed_user_id,
            ).delete(synchronize_session=False)

            session.query(OrganizationInvitation).filter(
                OrganizationInvitation.invited_by_user_id == removed_user_id,
            ).delete(synchronize_session=False)
            session.query(OrganizationInvitation).filter(
                OrganizationInvitation.accepted_by_user_id == removed_user_id,
            ).update({OrganizationInvitation.accepted_by_user_id: None}, synchronize_session=False)

            session.query(OrganizationDatabaseConnection).filter(
                OrganizationDatabaseConnection.created_by_user_id == removed_user_id,
            ).update({OrganizationDatabaseConnection.created_by_user_id: auth.user_id}, synchronize_session=False)
            session.query(OrganizationDatabaseConnection).filter(
                OrganizationDatabaseConnection.updated_by_user_id == removed_user_id,
            ).update({OrganizationDatabaseConnection.updated_by_user_id: None}, synchronize_session=False)
            session.query(Organization).filter(
                Organization.created_by_user_id == removed_user_id,
            ).update({Organization.created_by_user_id: auth.user_id}, synchronize_session=False)

            session.delete(member)
            session.delete(removed_user)
            session.commit()
            return {"removed": True, "id": member_id, "deleted_user_id": removed_user_id}

    def list_invitations(self, auth: AuthContext) -> list[dict[str, Any]]:
        organization_id = require_org(auth)
        require_manager(auth)
        statement = (
            select(OrganizationInvitation)
            .where(OrganizationInvitation.organization_id == organization_id)
            .order_by(OrganizationInvitation.created_at.desc())
        )
        with self.session_factory() as session:
            return [invitation_to_dict(invitation) for invitation in session.scalars(statement).all()]

    def create_invitation(self, auth: AuthContext, email: str, role: str = MEMBER, expires_in_days: int = 7) -> dict[str, Any]:
        organization_id = require_org(auth)
        require_manager(auth)
        normalized_email = normalize_email(email)
        invite_role = validate_role(role)
        if invite_role == OWNER and auth.organization_role != OWNER:
            raise HTTPException(status_code=403, detail="Only owners can invite another owner.")
        if expires_in_days < 1 or expires_in_days > 30:
            raise HTTPException(status_code=422, detail="Invitation expiry must be between 1 and 30 days.")

        token = secrets.token_urlsafe(32)
        invitation = OrganizationInvitation(
            id=str(uuid4()),
            organization_id=organization_id,
            email=normalized_email,
            role=invite_role,
            token_hash=hash_token(token),
            invited_by_user_id=auth.user_id,
            expires_at=datetime.now(UTC) + timedelta(days=expires_in_days),
        )

        with self.session_factory() as session:
            existing_member = session.scalar(
                select(OrganizationMember)
                .join(UserAccount, UserAccount.id == OrganizationMember.user_id)
                .where(
                    OrganizationMember.organization_id == organization_id,
                    UserAccount.email == normalized_email,
                )
            )
            if existing_member:
                raise HTTPException(status_code=409, detail="This user is already a member of the organization.")
            existing_invitation = session.scalar(
                select(OrganizationInvitation.id).where(
                    OrganizationInvitation.organization_id == organization_id,
                    OrganizationInvitation.email == normalized_email,
                    OrganizationInvitation.accepted_at.is_(None),
                    OrganizationInvitation.revoked_at.is_(None),
                    OrganizationInvitation.expires_at > datetime.now(UTC),
                )
            )
            if existing_invitation:
                raise HTTPException(status_code=409, detail="An active invitation for this email already exists.")

            session.add(invitation)
            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                raise HTTPException(status_code=409, detail="An invitation for this email already exists.") from None
            session.refresh(invitation)
            invitation_response = {
                **invitation_to_dict(invitation),
                "token": token,
                "accept_path": f"/invitations/accept?token={token}",
            }
            invitation_response["email_delivery"] = send_invitation_email(invitation_response)
            return invitation_response

    def revoke_invitation(self, auth: AuthContext, invitation_id: str) -> dict[str, Any]:
        organization_id = require_org(auth)
        require_manager(auth)
        with self.session_factory() as session:
            invitation = session.scalar(
                select(OrganizationInvitation).where(
                    OrganizationInvitation.id == invitation_id,
                    OrganizationInvitation.organization_id == organization_id,
                    OrganizationInvitation.accepted_at.is_(None),
                    OrganizationInvitation.revoked_at.is_(None),
                )
            )
            if not invitation:
                raise_not_found("Active invitation not found.")
            invitation.revoked_at = func.now()
            invitation.updated_at = func.now()
            session.commit()
            return {"revoked": True, "id": invitation_id}

    def accept_invitation(self, auth: AuthContext, token: str) -> dict[str, Any]:
        token_digest = hash_token(token)
        with self.session_factory() as session:
            invitation = session.scalar(
                select(OrganizationInvitation).where(
                    OrganizationInvitation.token_hash == token_digest,
                    OrganizationInvitation.accepted_at.is_(None),
                    OrganizationInvitation.revoked_at.is_(None),
                )
            )
            if not invitation:
                raise_not_found("Invitation not found or already used.")
            if invitation.expires_at < datetime.now(UTC):
                raise HTTPException(status_code=410, detail="This invitation has expired.")
            if invitation.email != auth.email:
                raise HTTPException(status_code=403, detail="This invitation was sent to a different email address.")

            existing_member = session.scalar(
                select(OrganizationMember).where(
                    OrganizationMember.organization_id == invitation.organization_id,
                    OrganizationMember.user_id == auth.user_id,
                )
            )
            if existing_member:
                invitation.accepted_at = func.now()
                invitation.accepted_by_user_id = auth.user_id
                session.commit()
                return {"accepted": True, "membership": member_to_dict(existing_member, session.get(UserAccount, auth.user_id))}

            member = OrganizationMember(
                id=str(uuid4()),
                organization_id=invitation.organization_id,
                user_id=auth.user_id,
                role=invitation.role,
            )
            invitation.accepted_at = func.now()
            invitation.accepted_by_user_id = auth.user_id
            session.add(member)
            session.commit()
            session.refresh(member)
            return {"accepted": True, "membership": member_to_dict(member, session.get(UserAccount, auth.user_id))}

    def preview_invitation_for_signup(self, token: str, email: str) -> dict[str, Any]:
        normalized_email = normalize_email(email)
        invitation = self._active_invitation_for_token(token)
        if invitation.email != normalized_email:
            raise HTTPException(status_code=403, detail="This invitation was sent to a different email address.")
        return {
            "organization_id": invitation.organization_id,
            "role": invitation.role,
            "email": invitation.email,
        }

    def preview_invitation(self, token: str) -> dict[str, Any]:
        invitation = self._active_invitation_for_token(token)
        with self.session_factory() as session:
            existing_user_id = session.scalar(select(UserAccount.id).where(UserAccount.email == invitation.email))
        return {
            "email": invitation.email,
            "role": invitation.role,
            "expires_at": invitation.expires_at,
            "account_exists": bool(existing_user_id),
        }

    def mark_invitation_accepted(self, token: str, user_id: str) -> None:
        token_digest = hash_token(token)
        with self.session_factory() as session:
            invitation = session.scalar(
                select(OrganizationInvitation).where(
                    OrganizationInvitation.token_hash == token_digest,
                    OrganizationInvitation.accepted_at.is_(None),
                    OrganizationInvitation.revoked_at.is_(None),
                )
            )
            if not invitation:
                raise_not_found("Invitation not found or already used.")
            invitation.accepted_at = func.now()
            invitation.accepted_by_user_id = user_id
            invitation.updated_at = func.now()
            session.commit()

    def _active_invitation_for_token(self, token: str) -> OrganizationInvitation:
        token_digest = hash_token(token)
        with self.session_factory() as session:
            invitation = session.scalar(
                select(OrganizationInvitation).where(
                    OrganizationInvitation.token_hash == token_digest,
                    OrganizationInvitation.accepted_at.is_(None),
                    OrganizationInvitation.revoked_at.is_(None),
                )
            )
            if not invitation:
                raise_not_found("Invitation not found or already used.")
            if invitation.expires_at < datetime.now(UTC):
                raise HTTPException(status_code=410, detail="This invitation has expired.")
            return invitation


def validate_role(role: str) -> str:
    value = role.strip().lower()
    if value not in VALID_ROLES:
        raise HTTPException(status_code=422, detail="Role must be owner, admin, or member.")
    return value


def require_org(auth: AuthContext) -> str:
    if not auth.organization_id:
        raise HTTPException(status_code=403, detail="Create or join an organization first.")
    return auth.organization_id


def require_manager(auth: AuthContext) -> None:
    if auth.organization_role not in MANAGER_ROLES:
        raise HTTPException(status_code=403, detail="Only owners and admins can manage organization members.")


def require_owner(auth: AuthContext) -> None:
    if auth.organization_role != OWNER:
        raise HTTPException(status_code=403, detail="Only organization owners can perform this action.")


def ensure_not_last_owner(session, organization_id: str, user_id: str) -> None:
    owner_count = session.scalar(
        select(func.count(OrganizationMember.id)).where(
            OrganizationMember.organization_id == organization_id,
            OrganizationMember.role == OWNER,
            OrganizationMember.user_id != user_id,
        )
    )
    if int(owner_count or 0) < 1:
        raise HTTPException(status_code=422, detail="An organization must always have at least one owner.")


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def member_to_dict(member: OrganizationMember, user: UserAccount | None) -> dict[str, Any]:
    return {
        "id": member.id,
        "organization_id": member.organization_id,
        "user_id": member.user_id,
        "email": user.email if user else None,
        "full_name": user.full_name if user else None,
        "role": member.role,
        "created_at": member.created_at,
    }


def invitation_to_dict(invitation: OrganizationInvitation) -> dict[str, Any]:
    now = datetime.now(UTC)
    status_value = "pending"
    if invitation.accepted_at:
        status_value = "accepted"
    elif invitation.revoked_at:
        status_value = "revoked"
    elif invitation.expires_at < now:
        status_value = "expired"

    return {
        "id": invitation.id,
        "organization_id": invitation.organization_id,
        "email": invitation.email,
        "role": invitation.role,
        "status": status_value,
        "expires_at": invitation.expires_at,
        "accepted_at": invitation.accepted_at,
        "revoked_at": invitation.revoked_at,
        "invited_by_user_id": invitation.invited_by_user_id,
        "accepted_by_user_id": invitation.accepted_by_user_id,
        "created_at": invitation.created_at,
        "updated_at": invitation.updated_at,
    }


def send_invitation_email(invitation: dict[str, Any]) -> str:
    smtp_host = os.getenv("SMTP_HOST")
    smtp_user = os.getenv("SMTP_USERNAME")
    smtp_password = os.getenv("SMTP_PASSWORD")
    mail_from = os.getenv("EMAIL_FROM") or smtp_user
    app_base_url = os.getenv("APP_BASE_URL", "http://localhost:5173").rstrip("/")

    if not all([smtp_host, smtp_user, smtp_password, mail_from]):
        return "not_configured"

    invite_url = f"{app_base_url}{invitation['accept_path']}"
    message = EmailMessage()
    message["Subject"] = "You have been invited to NEWTON SQL Agent"
    message["From"] = mail_from
    message["To"] = invitation["email"]
    message.set_content(
        "\n".join(
            [
                "You have been invited to join a NEWTON SQL Agent workspace.",
                "",
                f"Role: {invitation['role']}",
                f"Accept invitation: {invite_url}",
                "",
                "If you did not expect this invitation, you can ignore this email.",
            ]
        )
    )

    smtp_port = int(os.getenv("SMTP_PORT", "587"))
    use_tls = os.getenv("SMTP_STARTTLS", "true").lower() in {"1", "true", "yes", "on"}
    try:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as smtp:
            if use_tls:
                smtp.starttls()
            smtp.login(smtp_user, smtp_password)
            smtp.send_message(message)
    except Exception:
        return "failed"
    return "sent"


def raise_not_found(detail: str) -> None:
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)
