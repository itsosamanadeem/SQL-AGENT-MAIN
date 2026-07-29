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
