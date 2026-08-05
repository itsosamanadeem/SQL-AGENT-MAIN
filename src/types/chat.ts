export type Role = "user" | "assistant";

export interface ChatMessage {
  id: string | number;
  role: Role;
  content: string;
  created_at?: string;
}

export interface ChatSummary {
  id: string;
  title: string;
  preview?: string;
  message_count?: number;
  updated_at?: string;
}

export interface ChatListResponse {
  chats: ChatSummary[];
}

export interface ChatDetailResponse {
  chat: ChatSummary;
  messages: ChatMessage[];
}

export interface ChatResponse {
  chat?: ChatSummary;
  messages?: ChatMessage[];
  answer?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  full_name?: string | null;
  organization_id?: string | null;
  organization_role?: string | null;
}

export interface AuthSession {
  access_token: string;
  token_type: "bearer";
  user: AuthUser;
}

export interface SignupPayload {
  email: string;
  password: string;
  full_name?: string;
  organization_name?: string;
  invitation_token?: string;
}

export interface DatabaseConnection {
  id: string;
  organization_id: string;
  name: string;
  database_type: "sqlserver";
  host: string;
  port: number;
  database_name: string;
  username: string;
  password_configured: boolean;
  driver: string;
  encrypt: string;
  trust_server_certificate: string;
  default_schema: string;
  allowed_views: string[];
  last_tested_at?: string | null;
  last_test_status?: "success" | "failed" | string | null;
  last_test_error?: string | null;
  created_by_user_id: string;
  updated_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DatabaseConnectionPayload {
  name: string;
  database_type: "sqlserver";
  host: string;
  port: number;
  database_name: string;
  username: string;
  password?: string;
  driver: string;
  encrypt: "yes" | "no" | "true" | "false";
  trust_server_certificate: "yes" | "no" | "true" | "false";
  default_schema: string;
  allowed_views: string[];
}

export interface DatabaseConnectionListResponse {
  connections: DatabaseConnection[];
}

export interface DatabaseConnectionResponse {
  connection: DatabaseConnection;
}

export interface DatabaseConnectionTestResponse {
  status: "success" | "failed";
  view_count?: number;
  sample_views?: string[];
  detail?: string;
}

export type LLMProvider = "ollama" | "openai" | "gemini";

export interface LLMIntegration {
  id?: string | null;
  organization_id?: string | null;
  name: string;
  provider: LLMProvider;
  model: string;
  api_key_configured: boolean;
  base_url?: string | null;
  temperature: number;
  max_tokens?: number | null;
  last_tested_at?: string | null;
  last_test_status?: "success" | "failed" | string | null;
  last_test_error?: string | null;
}

export interface LLMIntegrationPayload {
  name: string;
  provider: LLMProvider;
  model?: string | null;
  api_key?: string;
  base_url?: string | null;
  temperature: number;
  max_tokens?: number | null;
}

export interface LLMIntegrationResponse {
  integration: LLMIntegration;
}

export interface LLMIntegrationTestResponse {
  status: "success" | "failed";
  provider?: LLMProvider;
  model?: string | null;
  sample?: string;
  detail?: string;
}

export type OrganizationRole = "owner" | "admin" | "member";

export interface OrganizationMember {
  id: string;
  organization_id: string;
  user_id: string;
  email: string;
  full_name?: string | null;
  role: OrganizationRole;
  created_at: string;
}

export interface OrganizationInvitation {
  id: string;
  organization_id: string;
  email: string;
  role: OrganizationRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  expires_at: string;
  accepted_at?: string | null;
  revoked_at?: string | null;
  invited_by_user_id: string;
  accepted_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
  token?: string;
  accept_path?: string;
}

export interface InvitationPreview {
  email: string;
  role: OrganizationRole;
  expires_at: string;
  account_exists: boolean;
}
