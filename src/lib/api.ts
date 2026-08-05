import type {
  AuthSession,
  AuthUser,
  ChatDetailResponse,
  ChatListResponse,
  ChatResponse,
  DatabaseConnectionListResponse,
  DatabaseConnectionPayload,
  DatabaseConnectionResponse,
  DatabaseConnectionTestResponse,
  OrganizationInvitation,
  InvitationPreview,
  LLMIntegrationPayload,
  LLMIntegrationResponse,
  LLMIntegrationTestResponse,
  OrganizationMember,
  OrganizationRole,
  SignupPayload,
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
  databaseConnectionId?: string | null,
): Promise<ChatResponse> {
  return requestJSON<ChatResponse>("/api/chat", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify({
      question: message,
      chat_id: chatId,
      database_connection_id: databaseConnectionId,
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

export function signup(payload: SignupPayload): Promise<AuthSession> {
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

export function listDatabaseConnections(token: string): Promise<DatabaseConnectionListResponse> {
  return requestJSON<DatabaseConnectionListResponse>("/api/database-connections", {
    headers: buildHeaders({ token }),
  });
}

export function createDatabaseConnection(
  token: string,
  payload: DatabaseConnectionPayload,
): Promise<DatabaseConnectionResponse> {
  return requestJSON<DatabaseConnectionResponse>("/api/database-connections", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function updateDatabaseConnection(
  token: string,
  connectionId: string,
  payload: Partial<DatabaseConnectionPayload>,
): Promise<DatabaseConnectionResponse> {
  return requestJSON<DatabaseConnectionResponse>(`/api/database-connections/${encodeURIComponent(connectionId)}`, {
    method: "PATCH",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function deleteDatabaseConnection(token: string, connectionId: string): Promise<{ deleted: boolean; id: string }> {
  return requestJSON<{ deleted: boolean; id: string }>(`/api/database-connections/${encodeURIComponent(connectionId)}`, {
    method: "DELETE",
    headers: buildHeaders({ token }),
  });
}

export function testDatabaseConnection(
  token: string,
  connectionId: string,
): Promise<DatabaseConnectionTestResponse> {
  return requestJSON<DatabaseConnectionTestResponse>(
    `/api/database-connections/${encodeURIComponent(connectionId)}/test`,
    {
      method: "POST",
      headers: buildHeaders({ token }),
    },
  );
}

export function testDatabaseConnectionPayload(
  token: string,
  payload: DatabaseConnectionPayload,
): Promise<DatabaseConnectionTestResponse> {
  return requestJSON<DatabaseConnectionTestResponse>("/api/database-connections/test", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function getLLMIntegration(token: string): Promise<LLMIntegrationResponse> {
  return requestJSON<LLMIntegrationResponse>("/api/llm-integration", {
    headers: buildHeaders({ token }),
  });
}

export function saveLLMIntegration(
  token: string,
  payload: LLMIntegrationPayload,
): Promise<LLMIntegrationResponse> {
  return requestJSON<LLMIntegrationResponse>("/api/llm-integration", {
    method: "PUT",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function deleteLLMIntegration(token: string): Promise<{ deleted: boolean; id?: string }> {
  return requestJSON<{ deleted: boolean; id?: string }>("/api/llm-integration", {
    method: "DELETE",
    headers: buildHeaders({ token }),
  });
}

export function testLLMIntegrationPayload(
  token: string,
  payload: LLMIntegrationPayload,
): Promise<LLMIntegrationTestResponse> {
  return requestJSON<LLMIntegrationTestResponse>("/api/llm-integration/test", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function testSavedLLMIntegration(token: string): Promise<LLMIntegrationTestResponse> {
  return requestJSON<LLMIntegrationTestResponse>("/api/llm-integration/test-saved", {
    method: "POST",
    headers: buildHeaders({ token }),
  });
}

export function listOrganizationMembers(token: string): Promise<{ members: OrganizationMember[] }> {
  return requestJSON<{ members: OrganizationMember[] }>("/api/organization/members", {
    headers: buildHeaders({ token }),
  });
}

export function updateOrganizationMemberRole(
  token: string,
  memberId: string,
  role: OrganizationRole,
): Promise<{ member: OrganizationMember }> {
  return requestJSON<{ member: OrganizationMember }>(`/api/organization/members/${encodeURIComponent(memberId)}`, {
    method: "PATCH",
    headers: buildHeaders({ token }),
    body: JSON.stringify({ role }),
  });
}

export function removeOrganizationMember(token: string, memberId: string): Promise<{ removed: boolean; id: string }> {
  return requestJSON<{ removed: boolean; id: string }>(`/api/organization/members/${encodeURIComponent(memberId)}`, {
    method: "DELETE",
    headers: buildHeaders({ token }),
  });
}

export function listOrganizationInvitations(token: string): Promise<{ invitations: OrganizationInvitation[] }> {
  return requestJSON<{ invitations: OrganizationInvitation[] }>("/api/organization/invitations", {
    headers: buildHeaders({ token }),
  });
}

export function createOrganizationInvitation(
  token: string,
  payload: { email: string; role: OrganizationRole; expires_in_days: number },
): Promise<{ invitation: OrganizationInvitation }> {
  return requestJSON<{ invitation: OrganizationInvitation }>("/api/organization/invitations", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify(payload),
  });
}

export function revokeOrganizationInvitation(token: string, invitationId: string): Promise<{ revoked: boolean; id: string }> {
  return requestJSON<{ revoked: boolean; id: string }>(
    `/api/organization/invitations/${encodeURIComponent(invitationId)}/revoke`,
    {
      method: "POST",
      headers: buildHeaders({ token }),
    },
  );
}

export function previewOrganizationInvitation(inviteToken: string): Promise<{ invitation: InvitationPreview }> {
  return requestJSON<{ invitation: InvitationPreview }>(
    `/api/invitations/preview?token=${encodeURIComponent(inviteToken)}`,
  );
}

export function acceptOrganizationInvitation(token: string, inviteToken: string): Promise<AuthSession & { accepted: boolean }> {
  return requestJSON<AuthSession & { accepted: boolean }>("/api/invitations/accept", {
    method: "POST",
    headers: buildHeaders({ token }),
    body: JSON.stringify({ token: inviteToken }),
  });
}

function buildHeaders(options: AuthenticatedRequestOptions = {}): HeadersInit {
  return {
    ...JSON_HEADERS,
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
  };
}
