from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

import os
from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

load_dotenv()


class Base(DeclarativeBase):
    pass


def normalize_postgres_uri(conninfo: str) -> str:
    if conninfo.startswith("postgresql://"):
        return conninfo.replace("postgresql://", "postgresql+psycopg://", 1)
    if conninfo.startswith("postgres://"):
        return conninfo.replace("postgres://", "postgresql+psycopg://", 1)
    return conninfo


def build_postgres_db_uri() -> str:
    conninfo = os.getenv("CHAT_HISTORY_DB_URI")
    if conninfo:
        return normalize_postgres_uri(conninfo)

    return (
        "postgresql+psycopg://{user}:{password}@{host}:{port}/{database}?sslmode=disable"
    ).format(
        user=os.getenv("PGVECTOR_USER", "postgres"),
        password=os.getenv("PGVECTOR_PASSWORD", "postgres"),
        host=os.getenv("PGVECTOR_HOST", "localhost"),
        port=os.getenv("PGVECTOR_PORT", "5435"),
        database=os.getenv("PGVECTOR_DB", "postgres"),
    )


def should_auto_create_tables() -> bool:
    return os.getenv("DB_AUTO_CREATE_TABLES", "false").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


class DatabaseConnector:
    def __init__(
        self,
        conninfo: str | None = None,
        connect_timeout: int = 5,
        pool_recycle: int = 1800,
    ):
        self.conninfo = normalize_postgres_uri(conninfo or build_postgres_db_uri())
        self.engine: Engine = create_engine(
            self.conninfo,
            pool_pre_ping=True,
            pool_recycle=pool_recycle,
            connect_args={"connect_timeout": connect_timeout},
        )
        self.session_factory = sessionmaker(
            bind=self.engine,
            expire_on_commit=False,
            autoflush=False,
        )

    @contextmanager
    def session(self) -> Iterator[Session]:
        db_session = self.session_factory()
        try:
            yield db_session
        finally:
            db_session.close()

    def create_all(self, metadata) -> None:
        if should_auto_create_tables():
            metadata.create_all(self.engine)

    def dispose(self) -> None:
        self.engine.dispose()


app_db = DatabaseConnector()
