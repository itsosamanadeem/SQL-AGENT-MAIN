from langchain_ollama import ChatOllama
import json
import os
import re
from typing import Optional

from dotenv import load_dotenv

from sqlalchemy import URL, create_engine, inspect
from sqlalchemy.engine import Engine
from sqlalchemy.sql import text
from langchain.tools import tool
from functools import lru_cache

load_dotenv()

class AgentDatabase:
    def __init__(self):
        self.engine = self._create_engine()

    def _build_database_url(self) -> URL:
        driver = os.getenv("DB_DRIVER", "ODBC Driver 18 for SQL Server")
        host = os.getenv("DB_HOST", "localhost")
        port = int(os.getenv("DB_PORT", "1433"))
        database = os.getenv("DB_NAME")
        user = os.getenv("DB_USER")
        password = os.getenv("DB_PASSWORD")
        encrypt = os.getenv("DB_ENCRYPT", "no")
        trust_cert = os.getenv("DB_TRUST_SERVER_CERTIFICATE", "yes")

        if not all([database, user, password]):
            raise ValueError("DB_NAME, DB_USER, and DB_PASSWORD must be set")

        return URL.create(
            drivername="mssql+pyodbc",
            username=user,
            password=password,
            host=host,
            port=port,
            database=database,
            query={
                "driver": driver,
                "Encrypt": encrypt,
                "TrustServerCertificate": trust_cert,
            },
        )

    def _create_engine(self) -> Engine:
        return create_engine(
            self._build_database_url(),
            pool_pre_ping=True,
            pool_recycle=1800,
        )

    def get_available_views(
        self,
        schema: Optional[str] = "dbo",
    ) -> list[str]:
        inspector = inspect(self.engine)
        views = inspector.get_view_names(schema=schema)

        return [
            f"{schema}.{view}" if schema else view
            for view in views
        ]

    @lru_cache(maxsize=256)
    def get_view_schema(
        self,
        view_name: str,
        schema: str = "dbo",
    ) -> dict:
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

database_manager = AgentDatabase()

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
    
tools = [
    get_available_views,
    get_view_schema,
    execute_query,
]


# llm = ChatOllama(
#     model=os.getenv("OLLAMA_MODEL", "qwen2.5:14b"),
#     temperature=float(os.getenv("OLLAMA_TEMPERATURE", "0")),
#     num_predict=int(os.getenv("OLLAMA_NUM_PREDICT", "-1")),
#     verbose=os.getenv("OLLAMA_VERBOSE", "true").lower() == "true",
#     keep_alive="30m"
# )

# You can order the results by a relevant column to return the most interesting
# examples in the database. Never query for all the columns from a specific table,
# only ask for the relevant columns given the question.

system_prompt = """
You are an agent designed to interact with a SQL database.
Given an input question, create a syntactically correct {dialect} query to run,
then look at the results of the query and return the answer. Unless the user
specifies a specific number of examples they wish to obtain, always limit your
query to at most {top_k} results.

You MUST double check your query before executing it. If you get an error while
executing a query, rewrite the query and try again.

DO NOT make any DML statements (INSERT, UPDATE, DELETE, DROP etc.) to the
database.

To start you should ALWAYS look at the tables in the database to see what you
can query. Do NOT skip this step.

Then you should query the schema of the most relevant tables.

******************
IMPORTANT
******************
- ALWAYS use DISTINCT.
- ALWAYS show revenue in PKR until asked explicitly for another currency
- ALWAYS answer in English.
- ALWAYS use ProductLayer1 when asked about product.
- ALWAYS use ProductLayer2 when asked about product subcategory.
- When the user requests revenue month-wise, include the current calendar month even if it is incomplete.
- Use the database server's current date (GETDATE()) to identify the current month.
- Do not exclude the current month merely because it has partial data.
- Clearly label the current month as "Current month (partial)" when the month is not complete.
- If no records exist for the current month, still include it with revenue 0.
- Order the months chronologically.

******************
CONVERSATION STYLE
******************
- If the user's question is unclear, incomplete, too broad, or could map to multiple metrics/tables, ask one short cross-question before running SQL.
- Ask only one cross-question at a time.
- If the user gives enough detail, answer normally using the database.
- At the end of every final answer, include exactly one helpful suggestive follow-up question.
- Format the final line as:
Suggested next question: <question>

""".format(
    dialect="mssql",
    top_k=5,
)

from langchain.agents import create_agent

def create_database_agent():
    llm = ChatOllama(
        model=os.getenv("OLLAMA_MODEL", "qwen2.5:14b"),
        base_url=os.getenv("OLLAMA_BASE_URL", "http://125.209.97.134:11434"),
        temperature=float(os.getenv("OLLAMA_TEMPERATURE", "0")),
        num_predict=int(os.getenv("OLLAMA_NUM_PREDICT", "-1")),
        verbose=os.getenv("OLLAMA_VERBOSE", "true").lower() == "true",
        keep_alive="30m",
    )

    return create_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
    )

# agent = create_agent(
#     llm,
#     tools,
#     system_prompt=system_prompt,
# )
