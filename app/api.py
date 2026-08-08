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

from .agent import create_database_agent_runtime
from .auth import AuthContext, AuthStore, create_access_token, get_current_auth
from .chat_history import ChatStore
from .database_connections import DatabaseConnectionStore
from .llm_integrations import LLMIntegrationStore
from .organization_members import OrganizationMemberStore

load_dotenv()

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = PROJECT_ROOT / "dist"


class ChatRequest(BaseModel):
    question: str = Field(min_length=1)
    chat_id: str | None = None
    database_connection_id: str | None = None


class ChatCreateRequest(BaseModel):
    title: str | None = None


class SignupRequest(BaseModel):
    email: str
    password: str = Field(min_length=10)
    full_name: str | None = None
    organization_name: str | None = None
    invitation_token: str | None = None


class LoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=1)


class DatabaseConnectionRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    database_type: str = "sqlserver"
    host: str = Field(default="", max_length=255)
    port: int = Field(default=1433, ge=0, le=65535)
    database_name: str = Field(min_length=1, max_length=160)
    username: str = Field(default="", max_length=160)
    password: str | None = Field(default=None, max_length=2048)
    driver: str = "ODBC Driver 18 for SQL Server"
    encrypt: str = "yes"
    trust_server_certificate: str = "no"
    default_schema: str = "dbo"
    allowed_views: list[str] = Field(default_factory=list)


class DatabaseConnectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    database_type: str | None = None
    host: str | None = Field(default=None, min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=0, le=65535)
    database_name: str | None = Field(default=None, min_length=1, max_length=160)
    username: str | None = Field(default=None, min_length=1, max_length=160)
    password: str | None = Field(default=None, min_length=1, max_length=2048)
    driver: str | None = None
    encrypt: str | None = None
    trust_server_certificate: str | None = None
    default_schema: str | None = None
    allowed_views: list[str] | None = None


class LLMIntegrationRequest(BaseModel):
    name: str = Field(default="Organization LLM", min_length=1, max_length=120)
    provider: str = "ollama"
    model: str | None = Field(default=None, max_length=160)
    api_key: str | None = Field(default=None, max_length=4096)
    base_url: str | None = Field(default=None, max_length=512)
    temperature: float = Field(default=0, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=200000)


class InvitationCreateRequest(BaseModel):
    email: str
    role: str = "member"
    expires_in_days: int = Field(default=7, ge=1, le=30)


class InvitationAcceptRequest(BaseModel):
    token: str = Field(min_length=16)


class MemberRoleUpdateRequest(BaseModel):
    role: str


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
    app.state.database_connection_store = DatabaseConnectionStore()
    app.state.database_connection_store.setup()
    app.state.llm_integration_store = LLMIntegrationStore()
    app.state.llm_integration_store.setup()
    app.state.organization_member_store = OrganizationMemberStore()
    app.state.organization_member_store.setup()
    yield


app = FastAPI(lifespan=lifespan)

if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")
    app.mount(
        "/query-bot/assets",
        StaticFiles(directory=FRONTEND_DIST / "assets"),
        name="query_bot_assets",
    )


@app.get("/favicon.ico", include_in_schema=False)
@app.get("/query-bot/favicon.ico", include_in_schema=False)
def serve_favicon():
    icon_candidates = [
        FRONTEND_DIST / "favicon.ico",
        FRONTEND_DIST / "favicon.svg",
        PROJECT_ROOT / "public" / "favicon.svg",
    ]
    for icon_file in icon_candidates:
        if icon_file.exists():
            media_type = "image/svg+xml" if icon_file.suffix == ".svg" else "image/x-icon"
            return FileResponse(icon_file, media_type=media_type)
    raise HTTPException(status_code=404, detail="Favicon not found")


@app.get("/", include_in_schema=False)
@app.get("/signin", include_in_schema=False)
@app.get("/signup", include_in_schema=False)
@app.get("/chat", include_in_schema=False)
@app.get("/database-connections", include_in_schema=False)
@app.get("/settings", include_in_schema=False)
@app.get("/admin", include_in_schema=False)
@app.get("/invitations/accept", include_in_schema=False)
@app.get("/query-bot", include_in_schema=False)
@app.get("/query-bot/", include_in_schema=False)
def serve_index():
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return FileResponse(PROJECT_ROOT / "index.html")


@app.get("/api/health", include_in_schema=False)
@app.get("/query-bot/api/health", include_in_schema=False)
def health_check():
    return {"status": "ok"}


@app.post("/api/auth/signup", response_model=TokenResponse)
@app.post("/query-bot/api/auth/signup", response_model=TokenResponse)
def signup(request: Request, payload: SignupRequest):
    invite_context = None
    if payload.invitation_token:
        invite_context = request.app.state.organization_member_store.preview_invitation_for_signup(
            payload.invitation_token,
            payload.email,
        )

    auth = request.app.state.auth_store.create_user(
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        organization_name=payload.organization_name,
        invited_organization_id=invite_context["organization_id"] if invite_context else None,
        invited_role=invite_context["role"] if invite_context else None,
    )
    if payload.invitation_token:
        request.app.state.organization_member_store.mark_invitation_accepted(
            payload.invitation_token,
            auth.user_id,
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


def request_payload(model: BaseModel, exclude_unset: bool = False) -> dict[str, Any]:
    return model.dict(exclude_unset=exclude_unset)


@app.get("/api/organization/members")
@app.get("/query-bot/api/organization/members")
def list_organization_members(request: Request, auth: AuthContext = Depends(get_current_auth)):
    return {"members": request.app.state.organization_member_store.list_members(auth)}


@app.patch("/api/organization/members/{member_id}")
@app.patch("/query-bot/api/organization/members/{member_id}")
def update_organization_member_role(
    request: Request,
    member_id: str,
    payload: MemberRoleUpdateRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    member = request.app.state.organization_member_store.update_member_role(auth, member_id, payload.role)
    return {"member": member}


@app.delete("/api/organization/members/{member_id}")
@app.delete("/query-bot/api/organization/members/{member_id}")
def remove_organization_member(
    request: Request,
    member_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.organization_member_store.remove_member(auth, member_id)


@app.get("/api/organization/invitations")
@app.get("/query-bot/api/organization/invitations")
def list_organization_invitations(request: Request, auth: AuthContext = Depends(get_current_auth)):
    return {"invitations": request.app.state.organization_member_store.list_invitations(auth)}


@app.post("/api/organization/invitations")
@app.post("/query-bot/api/organization/invitations")
def create_organization_invitation(
    request: Request,
    payload: InvitationCreateRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    invitation = request.app.state.organization_member_store.create_invitation(
        auth,
        email=payload.email,
        role=payload.role,
        expires_in_days=payload.expires_in_days,
    )
    return {"invitation": invitation}


@app.post("/api/organization/invitations/{invitation_id}/revoke")
@app.post("/query-bot/api/organization/invitations/{invitation_id}/revoke")
def revoke_organization_invitation(
    request: Request,
    invitation_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.organization_member_store.revoke_invitation(auth, invitation_id)


@app.get("/api/invitations/preview")
@app.get("/query-bot/api/invitations/preview")
def preview_invitation(request: Request, token: str):
    return {"invitation": request.app.state.organization_member_store.preview_invitation(token)}


@app.post("/api/invitations/accept")
@app.post("/query-bot/api/invitations/accept")
def accept_invitation(
    request: Request,
    payload: InvitationAcceptRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    result = request.app.state.organization_member_store.accept_invitation(auth, payload.token)
    membership = result["membership"]
    invited_auth = AuthContext(
        user_id=auth.user_id,
        email=auth.email,
        full_name=auth.full_name,
        organization_id=membership["organization_id"],
        organization_role=membership["role"],
        session_id=None,
        claims=auth.claims,
    )
    return {"accepted": True, **build_token_response(invited_auth).dict()}


@app.get("/api/database-connections")
@app.get("/query-bot/api/database-connections")
def list_database_connections(request: Request, auth: AuthContext = Depends(get_current_auth)):
    return {
        "connections": request.app.state.database_connection_store.list_connections(auth),
    }


@app.post("/api/database-connections")
@app.post("/query-bot/api/database-connections")
def create_database_connection(
    request: Request,
    payload: DatabaseConnectionRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    connection = request.app.state.database_connection_store.create_connection(
        auth,
        request_payload(payload),
    )
    return {"connection": connection}


@app.post("/api/database-connections/test")
@app.post("/query-bot/api/database-connections/test")
def test_database_connection_payload(
    request: Request,
    payload: DatabaseConnectionRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.database_connection_store.test_connection_payload(
        auth,
        request_payload(payload),
    )


@app.get("/api/database-connections/{connection_id}")
@app.get("/query-bot/api/database-connections/{connection_id}")
def get_database_connection(
    request: Request,
    connection_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    connection = request.app.state.database_connection_store.get_connection(auth, connection_id)
    return {"connection": connection}


@app.patch("/api/database-connections/{connection_id}")
@app.patch("/query-bot/api/database-connections/{connection_id}")
def update_database_connection(
    request: Request,
    connection_id: str,
    payload: DatabaseConnectionUpdateRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    connection = request.app.state.database_connection_store.update_connection(
        auth,
        connection_id,
        request_payload(payload, exclude_unset=True),
    )
    return {"connection": connection}


@app.delete("/api/database-connections/{connection_id}")
@app.delete("/query-bot/api/database-connections/{connection_id}")
def delete_database_connection(
    request: Request,
    connection_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.database_connection_store.delete_connection(auth, connection_id)


@app.post("/api/database-connections/{connection_id}/test")
@app.post("/query-bot/api/database-connections/{connection_id}/test")
def test_database_connection(
    request: Request,
    connection_id: str,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.database_connection_store.test_connection(auth, connection_id)


@app.get("/api/llm-integration")
@app.get("/query-bot/api/llm-integration")
def get_llm_integration(request: Request, auth: AuthContext = Depends(get_current_auth)):
    require_organization(auth)
    return {"integration": request.app.state.llm_integration_store.get_integration(auth)}


@app.put("/api/llm-integration")
@app.put("/query-bot/api/llm-integration")
def upsert_llm_integration(
    request: Request,
    payload: LLMIntegrationRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    integration = request.app.state.llm_integration_store.upsert_integration(
        auth,
        request_payload(payload),
    )
    return {"integration": integration}


@app.delete("/api/llm-integration")
@app.delete("/query-bot/api/llm-integration")
def delete_llm_integration(request: Request, auth: AuthContext = Depends(get_current_auth)):
    return request.app.state.llm_integration_store.delete_integration(auth)


@app.post("/api/llm-integration/test")
@app.post("/query-bot/api/llm-integration/test")
def test_llm_integration_payload(
    request: Request,
    payload: LLMIntegrationRequest,
    auth: AuthContext = Depends(get_current_auth),
):
    return request.app.state.llm_integration_store.test_integration_payload(
        auth,
        request_payload(payload),
    )


@app.post("/api/llm-integration/test-saved")
@app.post("/query-bot/api/llm-integration/test-saved")
def test_saved_llm_integration(request: Request, auth: AuthContext = Depends(get_current_auth)):
    return request.app.state.llm_integration_store.test_integration(auth)


@app.get("/api/chats")
@app.get("/query-bot/api/chats")
def list_chats(request: Request, auth: AuthContext = Depends(get_current_auth)):
    organization_id = require_organization(auth)
    return {"chats": request.app.state.chat_store.list_chats(organization_id, auth.user_id)}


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
    chat = chat_store.get_chat(chat_id, organization_id=organization_id, user_id=auth.user_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    return {
        "chat": chat,
        "messages": chat_store.get_messages(chat_id, organization_id=organization_id, user_id=auth.user_id),
    }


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

    existing_messages = chat_store.get_messages(chat["id"], organization_id=organization_id, user_id=auth.user_id)
    agent_messages = [{"role": message["role"], "content": message["content"]} for message in existing_messages]
    agent_messages.append({"role": "user", "content": question})

    user_message = chat_store.add_message(chat["id"], organization_id, auth.user_id, "user", question)
    if len(existing_messages) == 0:
        chat_store.rename_chat_from_first_message(chat["id"], organization_id, auth.user_id, question)
        chat = chat_store.get_chat(chat["id"], organization_id=organization_id, user_id=auth.user_id) or chat

    connection_config = request.app.state.database_connection_store.get_agent_connection_config(
        auth,
        connection_id=payload.database_connection_id,
    )
    llm_config = request.app.state.llm_integration_store.get_agent_llm_config(auth)
    tenant_agent_runtime = create_database_agent_runtime(connection_config, llm_config)
    try:
        result = tenant_agent_runtime.agent.invoke({"messages": agent_messages}) #type: ignore
    finally:
        tenant_agent_runtime.dispose()
    serializable_result = jsonable_encoder(result)
    assistant_text = extract_assistant_text(serializable_result)
    assistant_message = chat_store.add_message(chat["id"], organization_id, auth.user_id, "assistant", assistant_text)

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

    uvicorn.run("app.api:app", host="0.0.0.0", port=8000, reload=False)
