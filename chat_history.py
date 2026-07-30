from datetime import datetime
from typing import Any
from uuid import uuid4

from dotenv import load_dotenv
from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, Text, func, select
from sqlalchemy.orm import Mapped, mapped_column, relationship

try:
    from .connector import Base, DatabaseConnector, app_db, build_postgres_db_uri
except ImportError:
    from connector import Base, DatabaseConnector, app_db, build_postgres_db_uri

load_dotenv()


def build_chat_db_uri() -> str:
    return build_postgres_db_uri()


def clean_title(value: str | None) -> str | None:
    if not value:
        return None
    collapsed = " ".join(value.strip().split())
    return collapsed[:72] if collapsed else None


class ChatSession(Base):
    __tablename__ = "chat_sessions"
    __table_args__ = (
        Index("ix_chat_sessions_org_updated", "organization_id", "updated_at"),
        Index("ix_chat_sessions_org_creator", "organization_id", "created_by_user_id"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True)
    organization_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    created_by_user_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    messages: Mapped[list["ChatMessage"]] = relationship(
        back_populates="chat",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="ck_chat_messages_role"),
        Index("idx_chat_messages_chat_id_id", "chat_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    chat_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("chat_sessions.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    chat: Mapped[ChatSession] = relationship(back_populates="messages")


class ChatStore:
    def __init__(self, connector: DatabaseConnector | str | None = None):
        if isinstance(connector, str):
            connector = DatabaseConnector(connector)
        self.connector = connector or app_db
        self.session_factory = self.connector.session_factory

    def setup(self) -> None:
        self.connector.create_all(Base.metadata)

    def create_chat(
        self,
        organization_id: str,
        created_by_user_id: str,
        title: str | None = None,
    ) -> dict[str, Any]:
        chat = ChatSession(
            id=str(uuid4()),
            organization_id=organization_id,
            created_by_user_id=created_by_user_id,
            title=clean_title(title) or "New chat",
        )
        with self.session_factory() as session:
            session.add(chat)
            session.commit()
            session.refresh(chat)
            return self._chat_to_dict(chat)

    def ensure_chat(
        self,
        organization_id: str,
        created_by_user_id: str,
        chat_id: str | None,
        title: str | None = None,
    ) -> dict[str, Any]:
        if not chat_id:
            return self.create_chat(organization_id, created_by_user_id, title=title)

        chat = self.get_chat(chat_id, organization_id=organization_id, user_id=created_by_user_id)
        if not chat:
            raise LookupError("Chat not found")
        return chat

    def get_chat(self, chat_id: str, organization_id: str, user_id: str) -> dict[str, Any] | None:
        statement = select(ChatSession).where(
            ChatSession.id == chat_id,
            ChatSession.organization_id == organization_id,
            ChatSession.created_by_user_id == user_id,
        )
        with self.session_factory() as session:
            chat = session.scalar(statement)
            return self._chat_to_dict(chat) if chat else None

    def list_chats(self, organization_id: str, user_id: str) -> list[dict[str, Any]]:
        latest_message_id = (
            select(ChatMessage.chat_id, func.max(ChatMessage.id).label("latest_id"))
            .group_by(ChatMessage.chat_id)
            .subquery()
        )
        message_counts = (
            select(ChatMessage.chat_id, func.count(ChatMessage.id).label("message_count"))
            .group_by(ChatMessage.chat_id)
            .subquery()
        )

        statement = (
            select(
                ChatSession,
                func.coalesce(ChatMessage.content, "").label("preview"),
                func.coalesce(message_counts.c.message_count, 0).label("message_count"),
            )
            .outerjoin(latest_message_id, latest_message_id.c.chat_id == ChatSession.id)
            .outerjoin(ChatMessage, ChatMessage.id == latest_message_id.c.latest_id)
            .outerjoin(message_counts, message_counts.c.chat_id == ChatSession.id)
            .where(ChatSession.organization_id == organization_id)
            .where(ChatSession.created_by_user_id == user_id)
            .order_by(ChatSession.updated_at.desc())
        )

        with self.session_factory() as session:
            return [
                {
                    **self._chat_to_dict(chat),
                    "preview": preview,
                    "message_count": int(message_count),
                }
                for chat, preview, message_count in session.execute(statement).all()
            ]

    def get_messages(self, chat_id: str, organization_id: str, user_id: str) -> list[dict[str, Any]]:
        statement = (
            select(ChatMessage)
            .join(ChatSession, ChatSession.id == ChatMessage.chat_id)
            .where(ChatMessage.chat_id == chat_id)
            .where(ChatSession.organization_id == organization_id)
            .where(ChatSession.created_by_user_id == user_id)
            .order_by(ChatMessage.id.asc())
        )
        with self.session_factory() as session:
            return [self._message_to_dict(message) for message in session.scalars(statement).all()]

    def add_message(
        self,
        chat_id: str,
        organization_id: str,
        user_id: str,
        role: str,
        content: str,
    ) -> dict[str, Any]:
        if role not in {"user", "assistant"}:
            raise ValueError("Message role must be 'user' or 'assistant'.")

        with self.session_factory() as session:
            chat = session.scalar(
                select(ChatSession).where(
                    ChatSession.id == chat_id,
                    ChatSession.organization_id == organization_id,
                    ChatSession.created_by_user_id == user_id,
                )
            )
            if not chat:
                raise LookupError("Chat not found")

            message = ChatMessage(chat_id=chat_id, role=role, content=content)
            session.add(message)
            chat.updated_at = func.now()
            session.commit()
            session.refresh(message)
            return self._message_to_dict(message)

    def rename_chat_from_first_message(
        self,
        chat_id: str,
        organization_id: str,
        user_id: str,
        question: str,
    ) -> None:
        title = clean_title(question)
        if not title:
            return
        with self.session_factory() as session:
            chat = session.scalar(
                select(ChatSession).where(
                    ChatSession.id == chat_id,
                    ChatSession.organization_id == organization_id,
                    ChatSession.created_by_user_id == user_id,
                )
            )
            if not chat or chat.title != "New chat":
                return
            chat.title = title
            session.commit()

    @staticmethod
    def _chat_to_dict(chat: ChatSession) -> dict[str, Any]:
        return {
            "id": chat.id,
            "organization_id": chat.organization_id,
            "created_by_user_id": chat.created_by_user_id,
            "title": chat.title,
            "created_at": chat.created_at,
            "updated_at": chat.updated_at,
        }

    @staticmethod
    def _message_to_dict(message: ChatMessage) -> dict[str, Any]:
        return {
            "id": message.id,
            "role": message.role,
            "content": message.content,
            "created_at": message.created_at,
        }
