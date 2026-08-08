import json
import os
import re
from dataclasses import dataclass
from typing import Optional

from dotenv import load_dotenv

from sqlalchemy import URL, create_engine, inspect
from sqlalchemy.engine import Engine
from sqlalchemy.sql import text
from langchain.tools import tool
from functools import lru_cache
from langchain_ollama import ChatOllama

try:
    from langchain_google_genai import ChatGoogleGenerativeAI
except ImportError:  # pragma: no cover - optional dependency guard
    ChatGoogleGenerativeAI = None

try:
    from langchain_openai import ChatOpenAI
except ImportError:  # pragma: no cover - optional dependency guard
    ChatOpenAI = None

load_dotenv()

SUPPORTED_LLM_PROVIDERS = {"ollama", "openai", "gemini"}

@dataclass(frozen=True)
class AgentConnectionConfig:
    driver: str
    host: str
    port: int
    database_name: str
    database_type: str
    username: str
    password: str
    encrypt: str = "yes"
    driver: str
    trust_server_certificate: str = "no"
    default_schema: str = "dbo"
    allowed_views: tuple[str, ...] = ()


@dataclass(frozen=True)
class AgentLLMConfig:
    provider: str = "ollama"
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None


@dataclass
class DatabaseAgentRuntime:
    agent: object
    database: "AgentDatabase"

    def dispose(self) -> None:
        self.database.dispose()


class AgentDatabase:
    def __init__(self, connection_config: AgentConnectionConfig | None = None):
        self.connection_config = connection_config
        self.engine = self._create_engine()
        
    def _build_database_url(self) -> URL:
        if self.connection_config:
            if self.connection_config.database_type.lower() == "sqlserver":
                return URL.create(
                    drivername="mssql+pyodbc",
                    username=self.connection_config.username,
                    password=self.connection_config.password,
                    host=self.connection_config.host,
                    port=self.connection_config.port,
                    database=self.connection_config.database_name,
                    query={
                        "driver": self.connection_config.driver,
                        "Encrypt": self.connection_config.encrypt,
                        "TrustServerCertificate": self.connection_config.trust_server_certificate,
                    },
                )
            
            if self.connection_config.database_type.lower() == "postgresql":
                return URL.create(
                    drivername="postgresql+psycopg",
                    username=self.connection_config.username,
                    password=self.connection_config.password,
                    host=self.connection_config.host,
                    port=self.connection_config.port,
                    database=self.connection_config.database_name,
                )

            if self.connection_config.database_type.lower() == "mysql":
                return URL.create(
                    drivername="mysql+pymysql",
                    username=self.connection_config.username,
                    password=self.connection_config.password,
                    host=self.connection_config.host,
                    port=self.connection_config.port,
                    database=self.connection_config.database_name,
                )
            if self.connection_config.database_type.lower() == "sqlite":
                return URL.create(
                    drivername="sqlite+pysqlite",
                    database=self.connection_config.database_name,
                )
                

        raise ValueError(f"Missing or unsupported database configuration: {self.connection_config}")

    def _create_engine(self) -> Engine:
        return create_engine(
            self._build_database_url(),
            pool_pre_ping=True,
            pool_recycle=1800,
        )

    def get_dialect(self) -> str:
        return self.engine.dialect.name
    
    def get_available_views(
        self,
        schema: Optional[str] = "dbo",
    ) -> list[str]:
        schema = schema or self.default_schema
        inspector = inspect(self.engine)
        views = inspector.get_view_names(schema=schema)
        qualified_views = [
            f"{schema}.{view}" if schema else view
            for view in views
        ]
        return self._filter_allowed_views(qualified_views)

    @lru_cache(maxsize=256)
    def get_view_schema(
        self,
        view_name: str,
        schema: str = "dbo",
    ) -> dict:
        schema, view_name = self._split_view_name(view_name, schema or self.default_schema)
        self._assert_view_allowed(f"{schema}.{view_name}")
        inspector = inspect(self.engine)
        available_views = inspector.get_view_names(schema=schema)

        if view_name not in available_views:
            raise ValueError(
                f"View '{schema}.{view_name}' does not exist "
                "or is not accessible."
            )

        columns = inspector.get_columns(
            table_name=view_name,
            schema=schema,
        )

        return {
            "view": f"{schema}.{view_name}",
            "column_count": len(columns),
            "columns": [
                {
                    "name": column["name"],
                    "type": str(column["type"]),
                    "nullable": column.get("nullable", True),
                    "default": column.get("default"),
                }
                for column in columns
            ],
        }

    def execute_query(
        self,
        query: str,
        max_rows: int = 100,
    ) -> dict:
        normalized_query = query.strip()

        if normalized_query.endswith(";"):
            normalized_query = normalized_query[:-1].strip()

        lowered_query = normalized_query.lower()

        if not lowered_query.startswith(("select", "with")):
            raise ValueError("Only read-only SELECT queries are allowed.")

        blocked_keywords = [
            " insert ",
            " update ",
            " delete ",
            " drop ",
            " alter ",
            " create ",
            " truncate ",
            " merge ",
            " exec ",
            " execute ",
        ]
        padded_query = f" {lowered_query} "

        if ";" in normalized_query or any(
            keyword in padded_query
            for keyword in blocked_keywords
        ):
            raise ValueError("Only one read-only SELECT statement is allowed.")
        
        self._assert_query_uses_allowed_views(normalized_query)

        row_limit = max(1, min(max_rows, 500))

        with self.engine.connect() as connection:
            result = connection.execute(text(normalized_query))
            rows = result.mappings().fetchmany(row_limit + 1)
            returned_rows = rows[:row_limit]

            return {
                "columns": list(result.keys()),
                "row_count": len(returned_rows),
                "truncated": len(rows) > row_limit,
                "max_rows": row_limit,
                "rows": [dict(row) for row in returned_rows],
            }

    @property
    def default_schema(self) -> str:
        return self.connection_config.default_schema if self.connection_config else "dbo"

    @property
    def allowed_views(self) -> set[str]:
        if not self.connection_config:
            return set()
        return {self._qualify_view_name(view, self.default_schema).lower() for view in self.connection_config.allowed_views}

    def dispose(self) -> None:
        self.engine.dispose()

    def _filter_allowed_views(self, views: list[str]) -> list[str]:
        allowed_views = self.allowed_views
        if not allowed_views:
            return views
        return [view for view in views if self._qualify_view_name(view, self.default_schema).lower() in allowed_views]

    def _assert_view_allowed(self, qualified_view_name: str) -> None:
        allowed_views = self.allowed_views
        if allowed_views and self._qualify_view_name(qualified_view_name, self.default_schema).lower() not in allowed_views:
            raise ValueError(f"View '{qualified_view_name}' is not approved for this organization.")

    def _assert_query_uses_allowed_views(self, query: str) -> None:
        referenced_views = re.findall(
            r"\b(?:from|join)\s+([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)?)",
            query,
            flags=re.IGNORECASE,
        )
        if not referenced_views:
            raise ValueError("The query must read from at least one approved view.")
        for view in referenced_views:
            self._assert_view_allowed(self._qualify_view_name(view, self.default_schema))

    @staticmethod
    def _split_view_name(view_name: str, default_schema: str) -> tuple[str, str]:
        cleaned = view_name.strip().strip("[]")
        parts = [part.strip("[]") for part in cleaned.split(".") if part]
        if len(parts) == 1:
            return default_schema, parts[0]
        if len(parts) == 2:
            return parts[0], parts[1]
        raise ValueError("View name must be unqualified or schema-qualified.")

    @classmethod
    def _qualify_view_name(cls, view_name: str, default_schema: str) -> str:
        schema, view = cls._split_view_name(view_name, default_schema)
        return f"{schema}.{view}"

from langchain.agents import create_agent

def create_database_agent(
    connection_config: AgentConnectionConfig | None = None,
    llm_config: AgentLLMConfig | None = None,
):
    return create_database_agent_runtime(connection_config, llm_config).agent


def create_database_agent_runtime(connection_config: AgentConnectionConfig | None = None,llm_config: AgentLLMConfig | None = None) -> DatabaseAgentRuntime:
    database_manager = AgentDatabase(connection_config)
    
    dialect = database_manager.get_dialect()
    
    system_prompt = """
    You are an agent designed to interact with a SQL database.
    Given an input question, create a syntactically correct {dialect} query to run,
    then look at the results of the query and return the answer. Unless the user
    specifies a specific number of examples they wish to obtain, always limit your
    query to at most {top_k} results.

    You can order the results by a relevant column to return the most interesting
    examples in the database. Never query for all the columns from a specific table,
    only ask for the relevant columns given the question.

    You MUST double check your query before executing it. If you get an error while
    executing a query, rewrite the query and try again.

    DO NOT make any DML statements (INSERT, UPDATE, DELETE, DROP etc.) to the
    database.

    To start you should ALWAYS look at the tables in the database to see what you
    can query. Do NOT skip this step.

    Then you should query the schema of the most relevant tables.

    """.format(
        dialect=dialect,
        top_k=5,
    )
    @tool
    def get_available_views(db_schema: str = "dbo") -> dict:
        """
        List all available SQL Server views in a schema.

        Args:
            db_schema: SQL Server schema name. Defaults to dbo.
        """
        try:
            views = database_manager.get_available_views(schema=db_schema)
            return {
                "schema": db_schema,
                "view_count": len(views),
                "views": views,
            }
        except Exception as exc:
            return {"error": f"Failed to retrieve views: {exc}"}

    @tool
    def get_view_schema(view_name: str, db_schema: str = "dbo") -> dict:
        """
        Return columns and data types for a SQL Server view.

        Args:
            view_name: View name without the schema, for example v_Revenue.
            db_schema: SQL Server schema name. Defaults to dbo.
        """
        try:
            return database_manager.get_view_schema(
                view_name=view_name,
                schema=db_schema,
            )
        except Exception as exc:
            return {"error": f"Failed to retrieve schema: {exc}"}

    @tool
    def execute_query(query: str, max_rows: int = 100) -> dict:
        """
        Execute a read-only SQL Server SELECT query and return result rows.
        """
        try:
            return database_manager.execute_query(
                query=query,
                max_rows=max_rows,
            )
        except Exception as exc:
            return {"error": f"Failed to execute query: {exc}"}

    llm = create_chat_model(llm_config)

    agent = create_agent(
        model=llm,
        tools=[get_available_views, get_view_schema, execute_query],
        system_prompt=system_prompt,
    )
    return DatabaseAgentRuntime(agent=agent, database=database_manager)


def create_chat_model(llm_config: AgentLLMConfig | None = None):
    config = llm_config or llm_config_from_environment()
    provider = normalize_provider(config.provider)
    temperature = config.temperature if config.temperature is not None else float(os.getenv("LLM_TEMPERATURE", "0"))

    if provider == "openai":
        if ChatOpenAI is None:
            raise RuntimeError("Install langchain-openai to use the OpenAI provider.")
        api_key = config.api_key or os.getenv("OPENAI_API_KEY")
        if not api_key:
            raise RuntimeError("OPENAI_API_KEY is required for the OpenAI provider.")
        kwargs = {
            "model": config.model or os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
            "api_key": api_key,
            "temperature": temperature,
        }
        base_url = config.base_url or os.getenv("OPENAI_BASE_URL")
        if base_url:
            kwargs["base_url"] = base_url
        if config.max_tokens:
            kwargs["max_tokens"] = config.max_tokens
        return ChatOpenAI(**kwargs)

    if provider == "gemini":
        if ChatGoogleGenerativeAI is None:
            raise RuntimeError("Install langchain-google-genai to use the Gemini provider.")
        api_key = config.api_key or os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY or GOOGLE_API_KEY is required for the Gemini provider.")
        kwargs = {
            "model": config.model or os.getenv("GEMINI_MODEL", "gemini-1.5-flash"),
            "google_api_key": api_key,
            "temperature": temperature,
        }
        if config.max_tokens:
            kwargs["max_output_tokens"] = config.max_tokens
        return ChatGoogleGenerativeAI(**kwargs)

    return ChatOllama(
        model=config.model or os.getenv("OLLAMA_MODEL", "llama3.2:3b"),
        base_url=config.base_url or os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
        temperature=temperature,
        num_predict=config.max_tokens if config.max_tokens is not None else int(os.getenv("OLLAMA_NUM_PREDICT", "-1")),
        verbose=os.getenv("OLLAMA_VERBOSE", "true").lower() == "true",
        keep_alive=os.getenv("OLLAMA_KEEP_ALIVE", "30m"),
    )


def llm_config_from_environment() -> AgentLLMConfig:
    provider = normalize_provider(os.getenv("LLM_PROVIDER", "ollama"))
    return AgentLLMConfig(
        provider=provider,
        model=os.getenv(f"{provider.upper()}_MODEL") or os.getenv("LLM_MODEL"),
        api_key=os.getenv(f"{provider.upper()}_API_KEY") or os.getenv("LLM_API_KEY"),
        base_url=os.getenv(f"{provider.upper()}_BASE_URL") or os.getenv("LLM_BASE_URL"),
        temperature=float(os.getenv("LLM_TEMPERATURE", os.getenv(f"{provider.upper()}_TEMPERATURE", "0"))),
        max_tokens=parse_optional_int(os.getenv("LLM_MAX_TOKENS") or os.getenv(f"{provider.upper()}_MAX_TOKENS")),
    )


def normalize_provider(provider: str | None) -> str:
    normalized = (provider or "ollama").strip().lower()
    if normalized == "google":
        normalized = "gemini"
    if normalized not in SUPPORTED_LLM_PROVIDERS:
        raise ValueError("LLM provider must be one of: gemini, openai, ollama.")
    return normalized


def parse_optional_int(value: str | None) -> int | None:
    if value in (None, ""):
        return None
    return int(value)
