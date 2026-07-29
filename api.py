from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

try:
    from .agent import create_database_agent
    from .auth import AuthContext, AuthStore, create_access_token, get_current_auth
    from .chat_history import ChatStore
except ImportError:
    from agent import create_database_agent
    from auth import AuthContext, AuthStore, create_access_token, get_current_auth
    from chat_history import ChatStore

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIST = BASE_DIR / "dist"


class ChatRequest(BaseModel):
    question: str = Field(min_length=1)
    chat_id: str | None = None


class ChatCreateRequest(BaseModel):
    title: str | None = None


class SignupRequest(BaseModel):
    email: str
    password: str = Field(min_length=10)
    full_name: str | None = None
    organization_name: str | None = None


class LoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=1)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict[str, Any]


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
    app.state.auth_store = AuthStore()
    app.state.auth_store.setup()
    app.state.chat_store = ChatStore()
    app.state.chat_store.setup()
    app.state.agent = create_database_agent()
    yield


app = FastAPI(lifespan=lifespan)

if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")
    app.mount(
        "/query-bot/assets",
        StaticFiles(directory=FRONTEND_DIST / "assets"),
        name="query_bot_assets",
    )


@app.get("/", include_in_schema=False)
@app.get("/query-bot", include_in_schema=False)
@app.get("/query-bot/", include_in_schema=False)
def serve_index():
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return FileResponse(BASE_DIR / "index.html")


@app.post("/api/auth/signup", response_model=TokenResponse)
@app.post("/query-bot/api/auth/signup", response_model=TokenResponse)
def signup(request: Request, payload: SignupRequest):
    auth = request.app.state.auth_store.create_user(
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        organization_name=payload.organization_name,
    )
    return build_token_response(auth)


@app.post("/api/auth/login", response_model=TokenResponse)
@app.post("/query-bot/api/auth/login", response_model=TokenResponse)
def login(request: Request, payload: LoginRequest):
    auth = request.app.state.auth_store.authenticate_user(payload.email, payload.password)
    return build_token_response(auth)


@app.post("/api/auth/token", response_model=TokenResponse)
@app.post("/query-bot/api/auth/token", response_model=TokenResponse)
def oauth_token(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    auth = request.app.state.auth_store.authenticate_user(form_data.username, form_data.password)
    return build_token_response(auth)


def build_token_response(auth: AuthContext) -> TokenResponse:
    return TokenResponse(access_token=create_access_token(auth), user=auth_to_user(auth))


def auth_to_user(auth: AuthContext) -> dict[str, Any]:
    return {
        "id": auth.user_id,
        "email": auth.email,
        "full_name": auth.full_name,
        "organization_id": auth.organization_id,
        "organization_role": auth.organization_role,
    }


def require_organization(auth: AuthContext) -> str:
    if not auth.organization_id:
        raise HTTPException(status_code=403, detail="Create or join an organization before using chats.")
    return auth.organization_id


@app.get("/api/chats")
@app.get("/query-bot/api/chats")
def list_chats(request: Request, auth: AuthContext = Depends(get_current_auth)):
    organization_id = require_organization(auth)
    return {"chats": request.app.state.chat_store.list_chats(organization_id)}


@app.post("/api/chats")
@app.post("/query-bot/api/chats")
def create_chat(
    request: Request,
    payload: ChatCreateRequest | None = None,
    auth: AuthContext = Depends(get_current_auth),
):
    organization_id = require_organization(auth)
    title = payload.title if payload else None
    chat = request.app.state.chat_store.create_chat(
        organization_id=organization_id,
        created_by_user_id=auth.user_id,
        title=title,
    )
    return {"chat": chat, "messages": []}


@app.get("/api/chats/{chat_id}")
@app.get("/query-bot/api/chats/{chat_id}")
def get_chat(
    request: Request,
    chat_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    organization_id = require_organization(auth)
    chat_store: ChatStore = request.app.state.chat_store
    chat = chat_store.get_chat(chat_id, organization_id=organization_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    return {"chat": chat, "messages": chat_store.get_messages(chat_id, organization_id=organization_id)}


@app.post("/api/chat")
@app.post("/query-bot/api/chat")
def query_database(
    request: Request,
    payload: ChatRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    organization_id = require_organization(auth)
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Question is required")

    chat_store: ChatStore = request.app.state.chat_store
    try:
        chat = chat_store.ensure_chat(
            organization_id=organization_id,
            created_by_user_id=auth.user_id,
            chat_id=payload.chat_id,
            title=question,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Chat not found") from None

    existing_messages = chat_store.get_messages(chat["id"], organization_id=organization_id)
    agent_messages = [{"role": message["role"], "content": message["content"]} for message in existing_messages]
    agent_messages.append({"role": "user", "content": question})

    user_message = chat_store.add_message(chat["id"], organization_id, "user", question)
    if len(existing_messages) == 0:
        chat_store.rename_chat_from_first_message(chat["id"], organization_id, question)
        chat = chat_store.get_chat(chat["id"], organization_id=organization_id) or chat

    result = request.app.state.agent.invoke({"messages": agent_messages})
    serializable_result = jsonable_encoder(result)
    assistant_text = extract_assistant_text(serializable_result)
    assistant_message = chat_store.add_message(chat["id"], organization_id, "assistant", assistant_text)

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


@app.get("/api/me")
@app.get("/query-bot/api/me")
def get_me(auth: AuthContext = Depends(get_current_auth)):
    return auth_to_user(auth)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api:app", host="0.0.0.0", port=8000, reload=False)
