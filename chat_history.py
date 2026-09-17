from typing import Any
from uuid import uuid4

import os
import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

load_dotenv()


from urllib.parse import quote_plus

def build_chat_db_uri() -> str:
    return os.getenv(
        "CHAT_HISTORY_DB_URI",
        "postgresql://{user}:{password}@{host}:{port}/{database}?sslmode=disable".format(
            user=quote_plus(os.getenv("PGVECTOR_USER", "postgres")),
            password=quote_plus(os.getenv("PGVECTOR_PASSWORD", "postgres")),
            host=os.getenv("PGVECTOR_HOST", "localhost"),
            port=os.getenv("PGVECTOR_PORT", "5435"),
            database=os.getenv("PGVECTOR_DB", "postgres"),
        ),
    )

def clean_title(value: str | None) -> str | None:
    if not value:
        return None

    collapsed = " ".join(value.strip().split())
    if not collapsed:
        return None

    return collapsed[:72]


class ChatStore:
    def __init__(self, conninfo: str | None = None):
        self.conninfo = conninfo or build_chat_db_uri()

    def connect(self):
        return psycopg.connect(
            self.conninfo,
            row_factory=dict_row,  # type: ignore[arg-type]
            connect_timeout=5,
        )

    def setup(self) -> None:
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS chat_sessions (
                        id TEXT PRIMARY KEY,
                        title TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                    )
                    """
                )
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS chat_messages (
                        id BIGSERIAL PRIMARY KEY,
                        chat_id TEXT NOT NULL REFERENCES chat_sessions(id)
                            ON DELETE CASCADE,
                        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                        content TEXT NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
                    )
                    """
                )
                cursor.execute(
                    """
                    CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_id_id
                    ON chat_messages(chat_id, id)
                    """
                )

    def create_chat(self, title: str | None = None) -> dict[str, Any]:
        chat_id = str(uuid4())
        chat_title = clean_title(title) or "New chat"

        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO chat_sessions (id, title)
                    VALUES (%s, %s)
                    RETURNING id, title, created_at, updated_at
                    """,
                    (chat_id, chat_title),
                )
                return dict(cursor.fetchone())  # type: ignore[arg-type]

    def ensure_chat(self, chat_id: str | None, title: str | None = None) -> dict[str, Any]:
        if not chat_id:
            return self.create_chat(title=title)

        chat = self.get_chat(chat_id)
        if chat:
            return chat

        chat_title = clean_title(title) or "New chat"
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO chat_sessions (id, title)
                    VALUES (%s, %s)
                    RETURNING id, title, created_at, updated_at
                    """,
                    (chat_id, chat_title),
                )
                return dict(cursor.fetchone())  # type: ignore[arg-type]

    def get_chat(self, chat_id: str) -> dict[str, Any] | None:
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT id, title, created_at, updated_at
                    FROM chat_sessions
                    WHERE id = %s
                    """,
                    (chat_id,),
                )
                row = cursor.fetchone()
                return dict(row) if row else None

    def list_chats(self) -> list[dict[str, Any]]:
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT
                        s.id,
                        s.title,
                        s.created_at,
                        s.updated_at,
                        COALESCE(last_message.content, '') AS preview,
                        COALESCE(message_counts.message_count, 0) AS message_count
                    FROM chat_sessions s
                    LEFT JOIN LATERAL (
                        SELECT content
                        FROM chat_messages
                        WHERE chat_id = s.id
                        ORDER BY id DESC
                        LIMIT 1
                    ) last_message ON true
                    LEFT JOIN (
                        SELECT chat_id, count(*) AS message_count
                        FROM chat_messages
                        GROUP BY chat_id
                    ) message_counts ON message_counts.chat_id = s.id
                    ORDER BY s.updated_at DESC
                    """
                )
                return [dict(row) for row in cursor.fetchall()]

    def get_messages(self, chat_id: str) -> list[dict[str, Any]]:
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT id, role, content, created_at
                    FROM chat_messages
                    WHERE chat_id = %s
                    ORDER BY id ASC
                    """,
                    (chat_id,),
                )
                return [dict(row) for row in cursor.fetchall()]

    def add_message(self, chat_id: str, role: str, content: str) -> dict[str, Any]:
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO chat_messages (chat_id, role, content)
                    VALUES (%s, %s, %s)
                    RETURNING id, role, content, created_at
                    """,
                    (chat_id, role, content),
                )
                message = dict(cursor.fetchone())  # type: ignore[arg-type]
                cursor.execute(
                    """
                    UPDATE chat_sessions
                    SET updated_at = now()
                    WHERE id = %s
                    """,
                    (chat_id,),
                )
                return message

    def rename_chat_from_first_message(self, chat_id: str, question: str) -> None:
        title = clean_title(question)
        if not title:
            return

        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    UPDATE chat_sessions
                    SET title = %s
                    WHERE id = %s AND title = 'New chat'
                    """,
                    (title, chat_id),
                )
