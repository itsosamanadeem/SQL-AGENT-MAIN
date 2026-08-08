# SQL AI Query Agent

An AI-powered SQL Server Query Assistant built with **LangChain**, **LangGraph**, **FastAPI**, **Ollama**, and **PostgreSQL (PGVector)**.

The agent allows users to ask questions in plain English and automatically generates, validates, and executes SQL queries against Microsoft SQL Server views while maintaining conversation context.

---

## Features

* AI-powered natural language to SQL
* Microsoft SQL Server support
* LangGraph Agent with persistent conversation memory
* PostgreSQL checkpoint storage
* Tool-calling architecture
* View discovery
* Schema inspection
* Safe read-only SQL execution
* Follow-up conversation support
* FastAPI REST API
* Docker support
* PGVector database
* Responsive web UI
* Local LLM using Ollama
* Organization-level LLM provider settings
* OpenAI, Gemini, and Ollama provider support

---

## Tech Stack

### Backend

* FastAPI
* LangChain
* LangGraph
* SQLAlchemy
* PyODBC
* PostgreSQL
* PGVector
* Ollama
* Python 3.12

### Database

* Microsoft SQL Server
* PostgreSQL (PGVector)

### LLM

* Ollama
* Llama 3.2
* MXBAI Embed Large
* OpenAI
* Gemini

---

# Architecture

```text
                User
                  │
                  ▼
          FastAPI REST API
                  │
                  ▼
        LangGraph SQL Agent
                  │
        ┌─────────┴─────────┐
        │                   │
        ▼                   ▼
   SQL Server Tools    PostgreSQL
                        Checkpointer
        │
        ▼
 Microsoft SQL Server
```

---

## Project Structure

```text
.
├── app/
│   ├── api.py
│   ├── agent.py
│   ├── auth.py
│   ├── chat_history.py
│   ├── connector.py
│   ├── database_connections.py
│   ├── llm_integrations.py
│   └── organization_members.py
├── migrations/
│   ├── env.py
│   └── versions/
├── src/
│   ├── components/
│   ├── lib/
│   └── main.tsx
├── index.html
├── package.json
├── requirements.txt
├── Dockerfile
├── docker-compose.yaml
├── alembic.ini
├── .env.example
└── README.md
```

The production backend entrypoint is `app.api:app`. The React frontend builds to `dist/` and is served by FastAPI in the production container.

---

# Agent Workflow

1. User asks a question.
2. Agent loads previous conversation using the thread ID.
3. Agent discovers available SQL Server views.
4. Agent retrieves the schema of the required view.
5. Agent generates a SQL query.
6. Agent validates the generated query.
7. Agent executes the query.
8. Agent formats the result into natural language.
9. Conversation state is saved automatically.

---

# Available Tools

### 1. Get Available Views

Returns every SQL Server view available within the configured schema.

---

### 2. Get View Schema

Returns:

* Column names
* Data types
* Nullable information
* Default values

---

### 3. Execute Query

Executes only read-only SQL statements.

Restrictions include:

* SELECT only
* CTE (WITH) support
* No INSERT
* No UPDATE
* No DELETE
* No DROP
* No ALTER
* No CREATE
* No TRUNCATE
* No EXECUTE

---

# Prerequisites

Install:

* Python 3.12+
* Docker
* Docker Compose
* Ollama
* Microsoft ODBC Driver 18
* Microsoft SQL Server

---

# Install Ollama

Download and install Ollama:

https://ollama.com

Pull the required models:

```bash
ollama pull llama3.2:3b
ollama pull mxbai-embed-large
```

Start Ollama:

```bash
ollama serve
```

---

# Environment Variables

Create a `.env` file.

```env
# PostgreSQL
PGVECTOR_PASSWORD=postgres
PGVECTOR_USER=postgres
PGVECTOR_DB=postgres
PGVECTOR_HOST=localhost
PGVECTOR_PORT=5435

# SQL Server
DB_DRIVER=ODBC Driver 18 for SQL Server
DB_USER=YOUR_SQL_USER
DB_PASSWORD=YOUR_PASSWORD
DB_HOST=YOUR_SERVER
DB_PORT=1433
DB_NAME=YOUR_DATABASE
DB_ENCRYPT=no
DB_TRUST_SERVER_CERTIFICATE=yes

# Ollama
OLLAMA_MODEL=llama3.2:3b
OLLAMA_EMBEDDING_MODEL=mxbai-embed-large:latest
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_TEMPERATURE=0
OLLAMA_VERBOSE=False

# LLM provider defaults
LLM_PROVIDER=ollama
LLM_TEMPERATURE=0
OPENAI_MODEL=gpt-4o-mini
OPENAI_API_KEY=
GEMINI_MODEL=gemini-1.5-flash
GEMINI_API_KEY=

# Chat History
CHAT_HISTORY_CONTEXT_LIMIT=12
```

> **Note:** Never commit real passwords, API keys, or production connection details to GitHub. Keep them only in your local `.env` file.

---

# LLM Provider Setup

The app defaults to Ollama. If an organization owner or admin does not configure OpenAI or Gemini in **Settings**, the SQL agent uses the local Ollama provider.

Owners and admins can open **Settings → LLM Integration** to choose:

* **Ollama** for local inference
* **OpenAI** with an OpenAI API key
* **Gemini** with a Gemini API key

Cloud provider API keys are encrypted before storage and are never returned by the API. In production, set a stable `DATABASE_CONNECTION_KEY` Fernet key before saving database or LLM secrets:

```bash
python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

---

## Production Docker

Build and run the API, web UI, and PostgreSQL/PGVector database:

```bash
docker compose up --build
```

Run in the background:

```bash
docker compose up -d
```

Before using production data, run migrations against the database:

```bash
docker compose exec app alembic upgrade head
```

Health check:

```bash
curl http://localhost:8000/api/health
```

Stop containers:

```bash
docker compose down
```

Production notes:

* Keep `APP_ENV=production`.
* Keep `DB_AUTO_CREATE_TABLES=false`; use Alembic migrations.
* Set strong values for `AUTH_JWT_SECRET`, `DATABASE_CONNECTION_KEY`, SMTP credentials, and provider API keys.
* The compose file binds PostgreSQL to localhost on `${PGVECTOR_PORT:-5435}` and lets the app reach it internally at `db:5432`.
* `postgres_data/` is local persistent database storage and is intentionally ignored by git and Docker build context.

---

## Local Development

Install Python dependencies:

```bash
python3 -m pip install -r requirements.txt
```

Install frontend dependencies and build assets:

```bash
npm ci
npm run build
```

Run the API:

```bash
python3 -m uvicorn app.api:app --reload
```

The application will be available at `http://localhost:8000`.

For frontend-only development:

```bash
npm run dev
```

---

# REST API

## Chat

```
POST /api/chat
```

Parameters

```
question
thread_id
```

Example

```
POST /api/chat?question=Top%2010%20customers&thread_id=abc123
```

---

# Persistent Memory

Conversation history is stored in PostgreSQL using LangGraph's `PostgresSaver`.

Benefits include:

* Multi-turn conversations
* Persistent chat history
* Follow-up questions
* Survives application restarts
* Multiple conversation threads

---

# Security

The SQL execution tool enforces:

* Read-only queries
* Single statement execution
* Blocked DML commands
* Blocked DDL commands
* Maximum row limits

---

## Future Improvements

* Query visualization
* CSV export
* Chart generation
* Embedding-based schema retrieval
* Redis caching
* Streaming responses

---

# Dependencies

Main packages:

* FastAPI
* LangChain
* LangGraph
* LangGraph PostgreSQL Checkpointer
* SQLAlchemy
* PyODBC
* Psycopg
* LangChain Ollama
* Pandas
* Python Dotenv
* Uvicorn

---

# License

This project is released under the MIT License.

---

# Contributing

Contributions, feature requests, and bug reports are welcome.

Feel free to fork the repository and submit a pull request.

---

# Author

**Osama Nadeem**

Software Developer | AI Engineer | Odoo Developer

If you find this project useful, consider giving it a ⭐ on GitHub.
