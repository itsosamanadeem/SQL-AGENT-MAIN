from __future__ import annotations

import base64
import hashlib
import os
import re
from datetime import datetime
from typing import Any
from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from dotenv import load_dotenv
from fastapi import HTTPException, status
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint, URL, create_engine, func, inspect, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Mapped, mapped_column

try:
    from .auth import AuthContext
    from .agent import AgentConnectionConfig
    from .connector import Base, DatabaseConnector, app_db
except ImportError:
    from auth import AuthContext
    from agent import AgentConnectionConfig
    from connector import Base, DatabaseConnector, app_db

load_dotenv()

ADMIN_ROLES = {"owner", "admin"}
SUPPORTED_DATABASE_TYPES = {"sqlserver","postgresql", "mysql", "mariadb", "oracle", "sqlite"}
VIEW_NAME_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$")


class OrganizationDatabaseConnection(Base):
    __tablename__ = "organization_database_connections"
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_org_database_connection_name"),
        Index("ix_org_db_connections_org_active", "organization_id", "is_active"),
        Index("ix_org_db_connections_created_by", "created_by_user_id"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    database_type: Mapped[str] = mapped_column(String(32), nullable=False, default="sqlserver")
    host: Mapped[str] = mapped_column(String(255), nullable=False)
    port: Mapped[int] = mapped_column(Integer, nullable=False, default=1433)
    database_name: Mapped[str] = mapped_column(String(160), nullable=False)
    username: Mapped[str] = mapped_column(String(160), nullable=False)
    encrypted_password: Mapped[str] = mapped_column(Text, nullable=False)
    driver: Mapped[str] = mapped_column(String(120), nullable=False, default="ODBC Driver 18 for SQL Server")
    encrypt: Mapped[str] = mapped_column(String(12), nullable=False, default="yes")
    trust_server_certificate: Mapped[str] = mapped_column(String(12), nullable=False, default="no")
    default_schema: Mapped[str] = mapped_column(String(128), nullable=False, default="dbo")
    allowed_views: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_test_status: Mapped[str | None] = mapped_column(String(32))
    last_test_error: Mapped[str | None] = mapped_column(Text)
    created_by_user_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    updated_by_user_id: Mapped[str | None] = mapped_column(
        String,
        ForeignKey("users.id", ondelete="SET NULL"),
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class DatabaseConnectionStore:
    def __init__(self, connector: DatabaseConnector | str | None = None):
        if isinstance(connector, str):
            connector = DatabaseConnector(connector)
        self.connector = connector or app_db
        self.session_factory = self.connector.session_factory
        self.cipher = build_connection_cipher()

    def setup(self) -> None:
        self.connector.create_all(Base.metadata)

    def list_connections(self, auth: AuthContext) -> list[dict[str, Any]]:
        organization_id = require_org(auth)
        statement = (
            select(OrganizationDatabaseConnection)
            .where(
                OrganizationDatabaseConnection.organization_id == organization_id,
                OrganizationDatabaseConnection.is_active.is_(True),
            )
            .order_by(OrganizationDatabaseConnection.created_at.desc())
        )
        with self.session_factory() as session:
            return [self._to_public_dict(connection) for connection in session.scalars(statement).all()]

    def get_connection(self, auth: AuthContext, connection_id: str) -> dict[str, Any]:
        connection = self._get_connection_model(auth, connection_id)
        return self._to_public_dict(connection)

    def create_connection(self, auth: AuthContext, payload: dict[str, Any]) -> dict[str, Any]:
        require_admin(auth)
        organization_id = require_org(auth)
        values = validate_connection_payload(payload, require_password=True)

        connection = OrganizationDatabaseConnection(
            id=str(uuid4()),
            organization_id=organization_id,
            name=values["name"],
            database_type=values["database_type"],
            host=values["host"],
            port=values["port"],
            database_name=values["database_name"],
            username=values["username"],
            encrypted_password=self.encrypt_password(values["password"]),
            driver=values["driver"],
            encrypt=values["encrypt"],
            trust_server_certificate=values["trust_server_certificate"],
            default_schema=values["default_schema"],
            allowed_views=values["allowed_views"],
            created_by_user_id=auth.user_id,
            updated_by_user_id=auth.user_id,
        )

        with self.session_factory() as session:
            session.add(connection)
            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A database connection with this name already exists in this organization.",
                ) from None
            session.refresh(connection)
            return self._to_public_dict(connection)

    def update_connection(self, auth: AuthContext, connection_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        require_admin(auth)
        values = validate_connection_payload(payload, require_password=False, partial=True)

        with self.session_factory() as session:
            connection = self._load_for_org(session, require_org(auth), connection_id)
            if not connection:
                raise_not_found()

            for field in [
                "name",
                "database_type",
                "host",
                "port",
                "database_name",
                "username",
                "driver",
                "encrypt",
                "trust_server_certificate",
                "default_schema",
                "allowed_views",
            ]:
                if field in values:
                    setattr(connection, field, values[field])
            if "password" in values:
                connection.encrypted_password = self.encrypt_password(values["password"])
            connection.updated_by_user_id = auth.user_id
            connection.updated_at = func.now()

            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A database connection with this name already exists in this organization.",
                ) from None
            session.refresh(connection)
            return self._to_public_dict(connection)

    def delete_connection(self, auth: AuthContext, connection_id: str) -> dict[str, Any]:
        require_admin(auth)
        with self.session_factory() as session:
            connection = self._load_for_org(session, require_org(auth), connection_id)
            if not connection:
                raise_not_found()
            connection.is_active = False
            connection.updated_by_user_id = auth.user_id
            connection.updated_at = func.now()
            session.commit()
            return {"deleted": True, "id": connection_id}

    def test_connection(self, auth: AuthContext, connection_id: str) -> dict[str, Any]:
        require_admin(auth)
        with self.session_factory() as session:
            connection = self._load_for_org(session, require_org(auth), connection_id)
            if not connection:
                raise_not_found()

            try:
                views = self._test_sqlserver_connection(connection)
                connection.last_test_status = "success"
                connection.last_test_error = None
                result = {
                    "status": "success",
                    "view_count": len(views),
                    "sample_views": views[:20],
                }
            except Exception as exc:
                connection.last_test_status = "failed"
                connection.last_test_error = sanitize_error(str(exc))
                result = {"status": "failed", "detail": connection.last_test_error}

            connection.last_tested_at = func.now()
            connection.updated_by_user_id = auth.user_id
            connection.updated_at = func.now()
            session.commit()
            return result

    def test_connection_payload(self, auth: AuthContext, payload: dict[str, Any]) -> dict[str, Any]:
        # raise ValueError("This is the payload", payload)
        require_admin(auth)
        require_org(auth)
        values = validate_connection_payload(payload, require_password=True)
        config = AgentConnectionConfig(
            driver=values["driver"],
            host=values["host"],
            port=values["port"],
            database_name=values["database_name"],
            database_type=values["database_type"],
            username=values["username"],
            password=values["password"],
            encrypt=values["encrypt"],
            trust_server_certificate=values["trust_server_certificate"],
            default_schema=values["default_schema"],
            allowed_views=tuple(values["allowed_views"]),
        )

        try:
            views = self._test_sqlserver_config(config)
            return {
                "status": "success",
                "view_count": len(views),
                "sample_views": views[:20],
            }
        except Exception as exc:
            return {"status": "failed", "detail": sanitize_error(str(exc))}

    def get_agent_connection_config(self,auth: AuthContext,connection_id: str | None = None) -> AgentConnectionConfig:
        organization_id = require_org(auth)
        with self.session_factory() as session:
            if connection_id:
                connection = self._load_for_org(session, organization_id, connection_id)
            else:
                connection = session.scalar(
                    select(OrganizationDatabaseConnection)
                    .where(
                        OrganizationDatabaseConnection.organization_id == organization_id,
                        OrganizationDatabaseConnection.is_active.is_(True),
                    )
                    .order_by(OrganizationDatabaseConnection.created_at.desc())
                )
            if not connection:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="No active database connection is configured for this organization.",
                )
            if connection.database_type not in SUPPORTED_DATABASE_TYPES:
                raise HTTPException(status_code=422, detail="Only supported database types are allowed.")

            return AgentConnectionConfig(
                driver=connection.driver,
                host=connection.host,
                port=connection.port,
                database_name=connection.database_name,
                database_type=connection.database_type,
                username=connection.username,
                password=self.decrypt_password(connection.encrypted_password),
                encrypt=connection.encrypt,
                trust_server_certificate=connection.trust_server_certificate,
                default_schema=connection.default_schema,
                allowed_views=tuple(connection.allowed_views or ()),
            )

    def encrypt_password(self, password: str) -> str:
        return self.cipher.encrypt(password.encode("utf-8")).decode("utf-8")

    def decrypt_password(self, encrypted_password: str) -> str:
        try:
            return self.cipher.decrypt(encrypted_password.encode("utf-8")).decode("utf-8")
        except InvalidToken:
            raise RuntimeError("Database connection password could not be decrypted.") from None

    def _test_sqlserver_connection(self, connection: OrganizationDatabaseConnection) -> list[str]:
        if connection.database_type not in SUPPORTED_DATABASE_TYPES:
            raise ValueError("Only supported database types are allowed.")

        config = AgentConnectionConfig(
            driver=connection.driver,
            host=connection.host,
            port=connection.port,
            database_name=connection.database_name,
            database_type=connection.database_type,
            username=connection.username,
            password=self.decrypt_password(connection.encrypted_password),
            encrypt=connection.encrypt,
            trust_server_certificate=connection.trust_server_certificate,
            default_schema=connection.default_schema,
            allowed_views=tuple(connection.allowed_views or ()),
        )
        return self._test_sqlserver_config(config)

    @staticmethod
    def _test_sqlserver_config(config: AgentConnectionConfig) -> list[str]:
        engine = create_engine(
            build_database_url_from_config(config),
            pool_pre_ping=True,
            connect_args=build_connect_args(config.database_type),
        )
        try:
            inspector = inspect(engine)
            schema = config.default_schema or "dbo"
            views = inspector.get_view_names(schema=schema)
            if config.allowed_views:
                allowed = {view.split(".", 1)[-1] for view in config.allowed_views}
                views = [view for view in views if view in allowed]
            return [f"{schema}.{view}" for view in views]
        finally:
            engine.dispose()

    def _get_connection_model(self, auth: AuthContext, connection_id: str) -> OrganizationDatabaseConnection:
        with self.session_factory() as session:
            connection = self._load_for_org(session, require_org(auth), connection_id)
            if not connection:
                raise_not_found()
            return connection

    @staticmethod
    def _load_for_org(session, organization_id: str, connection_id: str) -> OrganizationDatabaseConnection | None:
        return session.scalar(
            select(OrganizationDatabaseConnection).where(
                OrganizationDatabaseConnection.id == connection_id,
                OrganizationDatabaseConnection.organization_id == organization_id,
                OrganizationDatabaseConnection.is_active.is_(True),
            )
        )

    @staticmethod
    def _to_public_dict(connection: OrganizationDatabaseConnection) -> dict[str, Any]:
        return {
            "id": connection.id,
            "organization_id": connection.organization_id,
            "name": connection.name,
            "database_type": connection.database_type,
            "host": connection.host,
            "port": connection.port,
            "database_name": connection.database_name,
            "username": connection.username,
            "password_configured": bool(connection.encrypted_password),
            "driver": connection.driver,
            "encrypt": connection.encrypt,
            "trust_server_certificate": connection.trust_server_certificate,
            "default_schema": connection.default_schema,
            "allowed_views": connection.allowed_views,
            "last_tested_at": connection.last_tested_at,
            "last_test_status": connection.last_test_status,
            "last_test_error": connection.last_test_error,
            "created_by_user_id": connection.created_by_user_id,
            "updated_by_user_id": connection.updated_by_user_id,
            "created_at": connection.created_at,
            "updated_at": connection.updated_at,
        }


def build_connection_cipher() -> Fernet:
    configured_key = os.getenv("DATABASE_CONNECTION_KEY")
    app_env = os.getenv("APP_ENV", "development").lower()
    if configured_key and configured_key != "generate-with-python-fernet":
        try:
            return Fernet(configured_key.encode("utf-8"))
        except (ValueError, TypeError):
            if app_env == "production":
                raise RuntimeError("DATABASE_CONNECTION_KEY must be a valid Fernet key in production.") from None

    if app_env == "production":
        raise RuntimeError("DATABASE_CONNECTION_KEY must be set in production.")

    seed = os.getenv("AUTH_JWT_SECRET", "dev-only-change-this-secret-before-production")
    key = base64.urlsafe_b64encode(hashlib.sha256(seed.encode("utf-8")).digest())
    return Fernet(key)


def build_sqlserver_url(connection: OrganizationDatabaseConnection, password: str) -> URL:
    return URL.create(
        drivername="mssql+pyodbc",
        username=connection.username,
        password=password,
        host=connection.host,
        port=connection.port,
        database=connection.database_name,
        query={
            "driver": connection.driver,
            "Encrypt": connection.encrypt,
            "TrustServerCertificate": connection.trust_server_certificate,
        },
    )


def build_database_url_from_config(config):
    if config.database_type == "sqlserver":
        return URL.create(
            "mssql+pyodbc",
            username=config.username,
            password=config.password,
            host=config.host,
            port=config.port,
            database=config.database_name,
            query={
                "driver": config.driver or "ODBC Driver 18 for SQL Server",
                "Encrypt": config.encrypt,
                "TrustServerCertificate": config.trust_server_certificate,
            },
        )

    if config.database_type == "postgresql":
        return URL.create(
            "postgresql+psycopg",
            username=config.username,
            password=config.password,
            host=config.host,
            port=config.port or 5432,
            database=config.database_name,
        )

    if config.database_type == "mysql":
        return URL.create(
            "mysql+pymysql",
            username=config.username,
            password=config.password,
            host=config.host,
            port=config.port or 3306,
            database=config.database_name,
        )

    if config.database_type == "sqlite":
        return URL.create(
            "sqlite",
            database=config.database_name,
        )

    raise ValueError(f"Unsupported database type: {config.database_type}")

def validate_connection_payload(payload: dict[str, Any],require_password: bool,partial: bool = False) -> dict[str, Any]:
    values: dict[str, Any] = {}

    def get_text(field: str, default: str | None = None, max_length: int = 255) -> str | None:
        if field not in payload:
            return default if not partial else None
        value = payload.get(field)
        if value is None:
            return default if not partial else None
        cleaned = " ".join(str(value).strip().split())
        if not cleaned:
            return default if not partial else None
        return cleaned[:max_length]

    required_fields = ["name", "host", "database_name", "username", "encrypt", "trust_server_certificate"]
    if not partial:
        missing = [field for field in required_fields if not get_text(field)]
        if missing:
            raise HTTPException(status_code=422, detail=f"Missing required fields: {', '.join(missing)}")

    for field, max_length in {
        "name": 120,
        "database_type": 32,
        "host": 255,
        "database_name": 160,
        "username": 160,
        "driver": 120,
        "encrypt": 12,
        "trust_server_certificate": 12,
        "default_schema": 128,
    }.items():
        value = get_text(field, max_length=max_length)
        if value is not None:
            values[field] = value
            
    if values.get('driver') is None:
        values['driver'] = ""
    
    if values.get("database_type") not in SUPPORTED_DATABASE_TYPES:
        raise HTTPException(status_code=422, detail="Only SQL Server database connections are supported right now.")

    if "port" in payload or not partial:
        try:
            port = int(payload.get("port", 1433))
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Port must be a valid number.") from None
        if port < 1 or port > 65535:
            raise HTTPException(status_code=422, detail="Port must be between 1 and 65535.")
        values["port"] = port

    # if payload.get('database_type') == 'sqlserver':
    # for field, default in {"encrypt": "yes", "trust_server_certificate": "no"}.items():
    #     value = get_text(field, default, 12)
    #     if value is not None:
    #         lowered = value.lower()
    #         if lowered not in {"yes", "no", "true", "false"}:
    #             raise HTTPException(status_code=422, detail=f"{field} must be yes/no or true/false.")
    #         values[field] = lowered

    if "allowed_views" in payload or not partial:
        values["allowed_views"] = normalize_allowed_views(payload.get("allowed_views", []))

    password = payload.get("password")
    if require_password and not password:
        raise HTTPException(status_code=422, detail="Database password is required.")
    if password is not None:
        password_value = str(password)
        if len(password_value) > 2048:
            raise HTTPException(status_code=422, detail="Database password is too long.")
        if password_value:
            values["password"] = password_value
    # raise ValueError("This is the payload", values)
    return values


def normalize_allowed_views(value: Any) -> list[str]:
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise HTTPException(status_code=422, detail="allowed_views must be a list of view names.")
    views: list[str] = []
    seen: set[str] = set()
    for item in value:
        view = " ".join(str(item).strip().split())
        if not view:
            continue
        if len(view) > 260 or not VIEW_NAME_PATTERN.match(view):
            raise HTTPException(status_code=422, detail=f"Invalid view name: {view}")
        key = view.lower()
        if key not in seen:
            seen.add(key)
            views.append(view)
    return views[:500]

def build_connect_args(database_type: str) -> dict:
    timeout = int(os.getenv("CUSTOMER_DB_CONNECT_TIMEOUT", "8"))

    if database_type == "postgresql":
        return {"connect_timeout": timeout}

    if database_type in {"mysql", "mariadb"}:
        return {"connect_timeout": timeout}

    if database_type == "sqlite":
        return {"check_same_thread": False}

    if database_type == "sqlserver":
        return {"timeout": timeout}

    return {}

def require_org(auth: AuthContext) -> str:
    if not auth.organization_id:
        raise HTTPException(status_code=403, detail="Create or join an organization before managing databases.")
    return auth.organization_id


def require_admin(auth: AuthContext) -> None:
    if auth.organization_role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Only organization owners and admins can manage database connections.")


def raise_not_found() -> None:
    raise HTTPException(status_code=404, detail="Database connection not found.")


def sanitize_error(message: str) -> str:
    cleaned = " ".join(message.split())
    return cleaned[:500]
