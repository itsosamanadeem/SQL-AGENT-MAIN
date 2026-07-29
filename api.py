from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

try:
    from .agent import create_database_agent
    from .chat_history import ChatStore, build_chat_db_uri
except ImportError:
    from agent import create_database_agent
    from chat_history import ChatStore, build_chat_db_uri

load_dotenv()


CHAT_DB_URI = build_chat_db_uri()
BASE_DIR = Path(__file__).resolve().parent


class ChatRequest(BaseModel):
    question: str = Field(min_length=1)
    chat_id: str | None = None


class ChatCreateRequest(BaseModel):
    title: str | None = None


def extract_assistant_text(result: dict[str, Any]) -> str:
    messages = result.get("messages")
    if not isinstance(messages, list):
        return "The agent returned no response."

    for message in reversed(messages):
        role = message.get("role") or message.get("type")
        if role not in {"assistant", "ai"}:
            continue

        content = message.get("content")
        if isinstance(content, str):
            return content

        if isinstance(content, list):
            parts = []
            for item in content:
                if isinstance(item, str):
                    parts.append(item)
                elif isinstance(item, dict) and isinstance(item.get("text"), str):
                    parts.append(item["text"])
            return "\n".join(parts).strip()

    return "The agent returned no final answer."


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.chat_store = ChatStore(CHAT_DB_URI)
    app.state.chat_store.setup()
    app.state.agent = create_database_agent()
    yield


app = FastAPI(lifespan=lifespan)


@app.get("/", include_in_schema=False)
@app.get("/query-bot", include_in_schema=False)
@app.get("/query-bot/", include_in_schema=False)
def serve_index():
    return FileResponse(BASE_DIR / "index.html")


@app.get("/styles.css", include_in_schema=False)
@app.get("/query-bot/styles.css", include_in_schema=False)
def serve_styles():
    return FileResponse(BASE_DIR / "styles.css")


@app.get("/script.js", include_in_schema=False)
@app.get("/query-bot/script.js", include_in_schema=False)
def serve_script():
    return FileResponse(BASE_DIR / "script.js")


@app.get("/api/chats")
@app.get("/query-bot/api/chats")
def list_chats(request: Request):
    return {"chats": request.app.state.chat_store.list_chats()}


@app.post("/api/chats")
@app.post("/query-bot/api/chats")
def create_chat(request: Request, payload: ChatCreateRequest | None = None):
    title = payload.title if payload else None
    chat = request.app.state.chat_store.create_chat(title=title)
    return {"chat": chat, "messages": []}


@app.get("/api/chats/{chat_id}")
@app.get("/query-bot/api/chats/{chat_id}")
def get_chat(request: Request, chat_id: str):
    chat_store: ChatStore = request.app.state.chat_store
    chat = chat_store.get_chat(chat_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    return {
        "chat": chat,
        "messages": chat_store.get_messages(chat_id),
    }


@app.post("/api/chat")
@app.post("/query-bot/api/chat")
def query_database(request: Request, payload: ChatRequest):
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Question is required")

    chat_store: ChatStore = request.app.state.chat_store
    chat = chat_store.ensure_chat(payload.chat_id, title=question)
    existing_messages = chat_store.get_messages(chat["id"])
    agent_messages = [
        {
            "role": message["role"],
            "content": message["content"],
        }
        for message in existing_messages
    ]
    agent_messages.append({"role": "user", "content": question})

    user_message = chat_store.add_message(chat["id"], "user", question)
    if len(existing_messages) == 0:
        chat_store.rename_chat_from_first_message(chat["id"], question)
        chat = chat_store.get_chat(chat["id"]) or chat

    result = request.app.state.agent.invoke({"messages": agent_messages})
    serializable_result = jsonable_encoder(result)
    assistant_text = extract_assistant_text(serializable_result)
    assistant_message = chat_store.add_message(
        chat["id"],
        "assistant",
        assistant_text,
    )

    return JSONResponse(
        content=jsonable_encoder(
            {
                "chat": chat,
                "messages": [user_message, assistant_message],
                "answer": assistant_text,
                "agent_result": serializable_result,
            }
        )
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "api:app",
        host="0.0.0.0",
        port=8000,
        reload=False,
    )
