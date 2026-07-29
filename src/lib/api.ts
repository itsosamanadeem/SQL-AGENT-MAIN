import type {
  AuthSession,
  AuthUser,
  ChatDetailResponse,
  ChatListResponse,
  ChatResponse,
} from "../types/chat";

const JSON_HEADERS = { "Content-Type": "application/json" };

interface AuthenticatedRequestOptions extends RequestInit {
  token?: string | null;
}

async function requestJSON<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const detail =
      typeof payload === "object" && payload !== null && "detail" in payload
        ? String(payload.detail)
        : String(payload || `Request failed with status ${response.status}`);
    throw new Error(detail);
  }

  return payload as T;
}

export function listChats(token: string): Promise<ChatListResponse> {
  return requestJSON<ChatListResponse>("/api/chats", {
    headers: buildHeaders({ token }),
  });
}

export function getChat(chatId: string, token: string): Promise<ChatDetailResponse> {
  return requestJSON<ChatDetailResponse>(`/api/chats/${encodeURIComponent(chatId)}`, {
    headers: buildHeaders({ token }),
  });
}

export function sendMessage(
  message: string,
  token: string,
  chatId?: string | null,
): Promise<ChatResponse> {
  return requestJSON<ChatResponse>("/api/chat", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify({
      question: message,
      chat_id: chatId,
    }),
  });
}

export function login(email: string, password: string): Promise<AuthSession> {
  return requestJSON<AuthSession>("/api/auth/login", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ email, password }),
  });
}

export function signup(payload: {
  email: string;
  password: string;
  full_name?: string;
  organization_name?: string;
}): Promise<AuthSession> {
  return requestJSON<AuthSession>("/api/auth/signup", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
}

export function getCurrentUser(token: string): Promise<AuthUser> {
  return requestJSON<AuthUser>("/api/me", {
    headers: buildHeaders({ token }),
  });
}

function buildHeaders(options: AuthenticatedRequestOptions = {}): HeadersInit {
  return {
    ...JSON_HEADERS,
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
  };
}
