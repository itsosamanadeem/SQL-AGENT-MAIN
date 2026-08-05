from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

try:
    from .agent import AgentLLMConfig, normalize_provider
    from .auth import AuthContext
    from .connector import Base, DatabaseConnector, app_db
    from .database_connections import build_connection_cipher, require_admin, require_org, sanitize_error
except ImportError:
    from agent import AgentLLMConfig, normalize_provider
    from auth import AuthContext
    from connector import Base, DatabaseConnector, app_db
    from database_connections import build_connection_cipher, require_admin, require_org, sanitize_error


class OrganizationLLMIntegration(Base):
    __tablename__ = "organization_llm_integrations"
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_org_llm_integration_name"),
        Index("ix_org_llm_integrations_org_active", "organization_id", "is_active"),
        Index("ix_org_llm_integrations_created_by", "created_by_user_id"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        String,
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(160), nullable=False)
    encrypted_api_key: Mapped[str | None] = mapped_column(Text)
    base_url: Mapped[str | None] = mapped_column(String(512))
    temperature: Mapped[str] = mapped_column(String(32), nullable=False, default="0")
    max_tokens: Mapped[int | None] = mapped_column(Integer)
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


class LLMIntegrationStore:
    def __init__(self, connector: DatabaseConnector | str | None = None):
        if isinstance(connector, str):
            connector = DatabaseConnector(connector)
        self.connector = connector or app_db
        self.session_factory = self.connector.session_factory
        self.cipher = build_connection_cipher()

    def setup(self) -> None:
        self.connector.create_all(Base.metadata)

    def get_integration(self, auth: AuthContext) -> dict[str, Any]:
        integration = self._load_active_for_org(require_org(auth))
        if not integration:
            return default_ollama_public_config()
        return self._to_public_dict(integration)

    def upsert_integration(self, auth: AuthContext, payload: dict[str, Any]) -> dict[str, Any]:
        require_admin(auth)
        organization_id = require_org(auth)
        values = validate_llm_payload(payload, require_api_key=False)

        with self.session_factory() as session:
            integration = session.scalar(
                select(OrganizationLLMIntegration).where(
                    OrganizationLLMIntegration.organization_id == organization_id,
                    OrganizationLLMIntegration.is_active.is_(True),
                )
            )
            if not integration:
                integration = OrganizationLLMIntegration(
                    id=str(uuid4()),
                    organization_id=organization_id,
                    created_by_user_id=auth.user_id,
                )
                session.add(integration)

            provider_changed = bool(integration.provider and integration.provider != values["provider"])
            if (
                values["provider"] in {"openai", "gemini"}
                and "api_key" not in values
                and (not integration.encrypted_api_key or provider_changed)
            ):
                raise HTTPException(status_code=422, detail=f"API key is required for {values['provider']}.")

            integration.name = values["name"]
            integration.provider = values["provider"]
            integration.model = values["model"]
            integration.base_url = values.get("base_url")
            integration.temperature = str(values["temperature"])
            integration.max_tokens = values.get("max_tokens")
            integration.updated_by_user_id = auth.user_id
            integration.updated_at = func.now()
            if "api_key" in values:
                integration.encrypted_api_key = self.encrypt_secret(values["api_key"]) if values["api_key"] else None
            elif values["provider"] == "ollama":
                integration.encrypted_api_key = None

            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An LLM integration with this name already exists in this organization.",
                ) from None
            session.refresh(integration)
            return self._to_public_dict(integration)

    def delete_integration(self, auth: AuthContext) -> dict[str, Any]:
        require_admin(auth)
        with self.session_factory() as session:
            integration = session.scalar(
                select(OrganizationLLMIntegration).where(
                    OrganizationLLMIntegration.organization_id == require_org(auth),
                    OrganizationLLMIntegration.is_active.is_(True),
                )
            )
            if not integration:
                return {"deleted": False}
            integration_id = integration.id
            session.delete(integration)
            session.commit()
            return {"deleted": True, "id": integration_id}

    def test_integration_payload(self, auth: AuthContext, payload: dict[str, Any]) -> dict[str, Any]:
        require_admin(auth)
        organization_id = require_org(auth)
        values = validate_llm_payload(payload, require_api_key=False)
        try:
            if values["provider"] in {"openai", "gemini"} and "api_key" not in values:
                saved = self._load_active_for_org(organization_id)
                if saved and saved.provider == values["provider"] and saved.encrypted_api_key:
                    values["api_key"] = self.decrypt_secret(saved.encrypted_api_key)
            config = self._config_from_values(values)
            return test_llm_config(config)
        except Exception as exc:
            return {"status": "failed", "detail": sanitize_error(str(exc))}

    def test_integration(self, auth: AuthContext) -> dict[str, Any]:
        require_admin(auth)
        with self.session_factory() as session:
            integration = session.scalar(
                select(OrganizationLLMIntegration).where(
                    OrganizationLLMIntegration.organization_id == require_org(auth),
                    OrganizationLLMIntegration.is_active.is_(True),
                )
            )
            if not integration:
                config = AgentLLMConfig(provider="ollama")
                result = test_llm_config(config)
                return result

            try:
                result = test_llm_config(self._config_from_model(integration))
                integration.last_test_status = result["status"]
                integration.last_test_error = None
            except Exception as exc:
                integration.last_test_status = "failed"
                integration.last_test_error = sanitize_error(str(exc))
                result = {"status": "failed", "detail": integration.last_test_error}

            integration.last_tested_at = func.now()
            integration.updated_by_user_id = auth.user_id
            integration.updated_at = func.now()
            session.commit()
            return result

    def get_agent_llm_config(self, auth: AuthContext) -> AgentLLMConfig:
        integration = self._load_active_for_org(require_org(auth))
        if not integration:
            return AgentLLMConfig(provider="ollama")
        return self._config_from_model(integration)

    def encrypt_secret(self, value: str) -> str:
        return self.cipher.encrypt(value.encode("utf-8")).decode("utf-8")

    def decrypt_secret(self, encrypted_value: str) -> str:
        return self.cipher.decrypt(encrypted_value.encode("utf-8")).decode("utf-8")

    def _load_active_for_org(self, organization_id: str) -> OrganizationLLMIntegration | None:
        with self.session_factory() as session:
            return session.scalar(
                select(OrganizationLLMIntegration)
                .where(
                    OrganizationLLMIntegration.organization_id == organization_id,
                    OrganizationLLMIntegration.is_active.is_(True),
                )
                .order_by(OrganizationLLMIntegration.updated_at.desc())
            )

    def _config_from_model(self, integration: OrganizationLLMIntegration) -> AgentLLMConfig:
        return AgentLLMConfig(
            provider=integration.provider,
            model=integration.model,
            api_key=self.decrypt_secret(integration.encrypted_api_key) if integration.encrypted_api_key else None,
            base_url=integration.base_url,
            temperature=float(integration.temperature),
            max_tokens=integration.max_tokens,
        )

    @staticmethod
    def _config_from_values(values: dict[str, Any]) -> AgentLLMConfig:
        return AgentLLMConfig(
            provider=values["provider"],
            model=values["model"],
            api_key=values.get("api_key"),
            base_url=values.get("base_url"),
            temperature=values["temperature"],
            max_tokens=values.get("max_tokens"),
        )

    @staticmethod
    def _to_public_dict(integration: OrganizationLLMIntegration) -> dict[str, Any]:
        return {
            "id": integration.id,
            "organization_id": integration.organization_id,
            "name": integration.name,
            "provider": integration.provider,
            "model": integration.model,
            "api_key_configured": bool(integration.encrypted_api_key),
            "base_url": integration.base_url,
            "temperature": float(integration.temperature),
            "max_tokens": integration.max_tokens,
            "last_tested_at": integration.last_tested_at,
            "last_test_status": integration.last_test_status,
            "last_test_error": integration.last_test_error,
            "created_by_user_id": integration.created_by_user_id,
            "updated_by_user_id": integration.updated_by_user_id,
            "created_at": integration.created_at,
            "updated_at": integration.updated_at,
        }


def validate_llm_payload(payload: dict[str, Any], require_api_key: bool = False) -> dict[str, Any]:
    provider = normalize_provider(clean_text(payload.get("provider"), "ollama", 32))
    model = clean_text(payload.get("model"), default_model_for_provider(provider), 160)
    name = clean_text(payload.get("name"), f"{provider.title()} integration", 120)
    base_url = clean_text(payload.get("base_url"), None, 512)
    api_key = payload.get("api_key")

    try:
        temperature = float(payload.get("temperature", 0))
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Temperature must be a valid number.") from None
    if temperature < 0 or temperature > 2:
        raise HTTPException(status_code=422, detail="Temperature must be between 0 and 2.")

    max_tokens = payload.get("max_tokens")
    if max_tokens in (None, ""):
        parsed_max_tokens = None
    else:
        try:
            parsed_max_tokens = int(max_tokens)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Max tokens must be a valid number.") from None
        if parsed_max_tokens < 1 or parsed_max_tokens > 200000:
            raise HTTPException(status_code=422, detail="Max tokens must be between 1 and 200000.")

    values: dict[str, Any] = {
        "name": name,
        "provider": provider,
        "model": model,
        "base_url": base_url,
        "temperature": temperature,
        "max_tokens": parsed_max_tokens,
    }

    if require_api_key and provider in {"openai", "gemini"} and not api_key:
        raise HTTPException(status_code=422, detail=f"API key is required for {provider}.")
    if api_key is not None:
        api_key_value = str(api_key).strip()
        if len(api_key_value) > 4096:
            raise HTTPException(status_code=422, detail="API key is too long.")
        if api_key_value:
            values["api_key"] = api_key_value

    return values


def clean_text(value: Any, default: str | None, max_length: int) -> str:
    if value is None:
        return default or ""
    cleaned = " ".join(str(value).strip().split())
    return (cleaned or default or "")[:max_length]


def default_model_for_provider(provider: str) -> str:
    return {
        "openai": "gpt-4o-mini",
        "gemini": "gemini-1.5-flash",
        "ollama": "llama3.2:3b",
    }[provider]


def default_ollama_public_config() -> dict[str, Any]:
    return {
        "id": None,
        "organization_id": None,
        "name": "Ollama fallback",
        "provider": "ollama",
        "model": "llama3.2:3b",
        "api_key_configured": False,
        "base_url": None,
        "temperature": 0,
        "max_tokens": None,
        "last_tested_at": None,
        "last_test_status": None,
        "last_test_error": None,
    }


def test_llm_config(config: AgentLLMConfig) -> dict[str, Any]:
    try:
        from .agent import create_chat_model
    except ImportError:
        from agent import create_chat_model

    model = create_chat_model(config)
    response = model.invoke("Reply with exactly: ok")
    content = getattr(response, "content", "")
    return {
        "status": "success",
        "provider": normalize_provider(config.provider),
        "model": config.model,
        "sample": str(content)[:120],
    }
