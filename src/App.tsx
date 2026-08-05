import {
  AlertCircle,
  Bot,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Save,
  Search,
  Sun,
  Trash2,
  UserCircle,
} from "lucide-react";
import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router-dom";
import { AuthScreen } from "./components/AuthScreen";
import { Composer } from "./components/Composer";
import { DatabaseConnectionsDashboard } from "./components/DatabaseConnectionsDashboard";
import { MessageBubble } from "./components/MessageBubble";
import { OrganizationAdminDashboard } from "./components/OrganizationAdminDashboard";
import { Sidebar } from "./components/Sidebar";
import { TypingIndicator } from "./components/TypingIndicator";
import {
  acceptOrganizationInvitation,
  deleteLLMIntegration,
  getChat,
  getCurrentUser,
  getLLMIntegration,
  listChats,
  login,
  previewOrganizationInvitation,
  saveLLMIntegration,
  sendMessage,
  signup,
  testLLMIntegrationPayload,
} from "./lib/api";
import type {
  AuthSession,
  ChatMessage,
  ChatSummary,
  InvitationPreview,
  LLMIntegrationPayload,
  LLMIntegrationTestResponse,
  LLMProvider,
} from "./types/chat";

const AUTH_STORAGE_KEY = "sql-agent-auth-session";
const DATABASE_SELECTION_STORAGE_PREFIX = "sql-agent-selected-database";

interface AuthState {
  session: AuthSession | null;
  isAuthLoading: boolean;
  setAuthenticatedSession: (session: AuthSession) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/signin" element={<PublicAuthPage mode="login" />} />
        <Route path="/signup" element={<PublicAuthPage mode="signup" />} />
        <Route path="/invitations/accept" element={<InvitationOnboardingPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/database-connections" element={<RequireRole allowedRoles={["owner", "admin"]} />}>
              <Route index element={<DatabaseConnectionsRoute />} />
            </Route>
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/admin" element={<RequireRole allowedRoles={["owner", "admin"]} />}>
              <Route index element={<AdminPage />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Routes>
    </AuthProvider>
  );
}

function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => loadStoredSession());
  const [isAuthLoading, setIsAuthLoading] = useState(Boolean(loadStoredSession()));

  useEffect(() => {
    const storedSession = loadStoredSession();
    if (!storedSession) {
      setIsAuthLoading(false);
      return;
    }

    getCurrentUser(storedSession.access_token)
      .then((user) => {
        const refreshedSession = { ...storedSession, user };
        setSession(refreshedSession);
        storeSession(refreshedSession);
      })
      .catch(() => {
        clearStoredSession();
        setSession(null);
      })
      .finally(() => setIsAuthLoading(false));
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      session,
      isAuthLoading,
      setAuthenticatedSession: (nextSession) => {
        setSession(nextSession);
        storeSession(nextSession);
      },
      logout: () => {
        clearStoredSession();
        setSession(null);
      },
    }),
    [session, isAuthLoading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return context;
}

function RootRedirect() {
  const { session, isAuthLoading } = useAuth();
  if (isAuthLoading) return <FullScreenSpinner />;
  return <Navigate to={session ? "/chat" : "/signin"} replace />;
}

function PublicAuthPage({ mode }: { mode: "login" | "signup" }) {
  const { session, isAuthLoading, setAuthenticatedSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  if (isAuthLoading) return <FullScreenSpinner />;
  if (session) return <Navigate to="/chat" replace />;

  const redirectTo = typeof location.state === "object" && location.state && "from" in location.state
    ? String(location.state.from)
    : "/chat";
  const invitationToken = new URLSearchParams(redirectTo.split("?", 2)[1] ?? location.search).get("token");

  return (
    <AuthScreen
      initialMode={mode}
      invitationToken={invitationToken}
      onLogin={login}
      onSignup={signup}
      onAuthenticated={(nextSession, authMode) => {
        setAuthenticatedSession(nextSession);
        navigate(invitationToken && authMode === "signup" ? "/chat" : redirectTo, { replace: true });
      }}
    />
  );
}

function RequireAuth() {
  const { session, isAuthLoading } = useAuth();
  const location = useLocation();
  if (isAuthLoading) return <FullScreenSpinner />;
  if (!session) {
    return <Navigate to="/signin" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <Outlet />;
}

function RequireRole({ allowedRoles }: { allowedRoles: string[] }) {
  const { session } = useAuth();
  const role = session?.user.organization_role ?? "";
  if (!allowedRoles.includes(role)) {
    return <AccessDenied allowedRoles={allowedRoles} />;
  }
  return <Outlet />;
}

function AppShell() {
  const { session, logout } = useAuth();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [selectedDatabaseConnectionId, setSelectedDatabaseConnectionId] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => localStorage.getItem("theme") === "dark");
  const navigate = useNavigate();
  const location = useLocation();
  const databaseSelectionStorageKey = `${DATABASE_SELECTION_STORAGE_PREFIX}:${
    session?.user.organization_id ?? session?.user.id ?? "anonymous"
  }`;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    localStorage.setItem("theme", isDark ? "dark" : "light");
  }, [isDark]);

  useEffect(() => {
    if (!session) return;
    listChats(session.access_token)
      .then((response) => setChats(response.chats))
      .catch(() => setChats([]));
  }, [session]);

  useEffect(() => {
    if (!session) return;
    setSelectedDatabaseConnectionId(localStorage.getItem(databaseSelectionStorageKey));
  }, [databaseSelectionStorageKey, session]);

  useEffect(() => {
    function handleShortcuts(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping = target?.tagName === "TEXTAREA" || target?.tagName === "INPUT";

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsSidebarOpen((value) => !value);
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setActiveChatId(null);
        navigate("/chat");
        setIsSidebarOpen(false);
      }

      if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        navigate("/database-connections");
        setIsSidebarOpen(false);
      }

      if (!isTyping && event.key === "/" && location.pathname === "/chat") {
        event.preventDefault();
        document.querySelector<HTMLTextAreaElement>("#composer")?.focus();
      }

      if (event.key === "Escape") {
        setIsSidebarOpen(false);
      }
    }

    document.addEventListener("keydown", handleShortcuts);
    return () => document.removeEventListener("keydown", handleShortcuts);
  }, [location.pathname, navigate]);

  if (!session) return null;

  function refreshChats() {
    if (!session) return;
    listChats(session.access_token)
      .then((response) => setChats(response.chats))
      .catch(() => setChats([]));
  }

  function handleNewChat() {
    setActiveChatId(null);
    navigate("/chat");
    setIsSidebarOpen(false);
  }

  function handleSelectChat(chatId: string) {
    setActiveChatId(chatId);
    navigate("/chat", { state: { chatId } });
    setIsSidebarOpen(false);
  }

  function handleSelectDatabaseConnection(connectionId: string) {
    setSelectedDatabaseConnectionId(connectionId);
    localStorage.setItem(databaseSelectionStorageKey, connectionId);
    setActiveChatId(null);
    navigate("/chat");
    setIsSidebarOpen(false);
  }

  const title = pageTitle(location.pathname, activeChatId);

  return (
    <div className="min-h-screen bg-[rgb(var(--background))] text-[rgb(var(--foreground))]">
      <div className="grid min-h-screen lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Sidebar
          token={session.access_token}
          chats={chats}
          activeChatId={activeChatId}
          isOpen={isSidebarOpen}
          userRole={session.user.organization_role}
          selectedDatabaseConnectionId={selectedDatabaseConnectionId}
          onClose={() => setIsSidebarOpen(false)}
          onNewChat={handleNewChat}
          onSelectChat={handleSelectChat}
          onSelectDatabaseConnection={handleSelectDatabaseConnection}
        />

        <main className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[rgb(var(--border))] bg-[rgb(var(--surface-glass))] px-4 backdrop-blur-xl sm:px-6 lg:px-10">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="grid h-10 w-10 place-items-center rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] text-[rgb(var(--muted))] lg:hidden"
                aria-label="Open sidebar"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
                  Assistant
                </p>
                <h2 className="text-base font-semibold sm:text-lg">{title}</h2>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden h-10 items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-3 text-sm text-[rgb(var(--muted))] shadow-sm sm:flex">
                <Search className="h-4 w-4" />
                <span>Search later</span>
              </div>
              <div className="hidden items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-3 py-2 text-sm shadow-sm md:flex">
                <UserCircle className="h-4 w-4 text-[rgb(var(--muted))]" />
                <span className="max-w-44 truncate">{session.user.email}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate("/signin", { replace: true });
                }}
                className="grid h-10 w-10 place-items-center rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] text-[rgb(var(--muted))] shadow-sm"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsDark((value) => !value)}
                className="grid h-10 w-10 place-items-center rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] text-[rgb(var(--muted))] shadow-sm"
                aria-label="Toggle dark mode"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </header>

          <Outlet context={{ activeChatId, setActiveChatId, refreshChats, selectedDatabaseConnectionId }} />
        </main>
      </div>
    </div>
  );
}

function ChatPage() {
  const { session } = useAuth();
  const { activeChatId, setActiveChatId, refreshChats, selectedDatabaseConnectionId } = useShellContext();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isWaiting, setIsWaiting] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => {
    const chatId = typeof location.state === "object" && location.state && "chatId" in location.state
      ? String(location.state.chatId)
      : null;
    if (!chatId || !session) return;
    loadChat(chatId);
  }, [location.state, session]);

  useEffect(() => {
    if (!activeChatId) {
      setMessages([]);
    }
  }, [activeChatId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, isWaiting]);

  if (!session) return null;

  async function loadChat(chatId: string) {
    if (isWaiting || !session) return;
    try {
      const response = await getChat(chatId, session.access_token);
      setActiveChatId(response.chat.id);
      setMessages(response.messages);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Could not load chat.";
      setMessages((current) => [
        ...current,
        localMessage("assistant", `I could not load that chat.\n\n\`${detail}\``),
      ]);
    }
  }

  async function handleSubmit() {
    const question = input.trim();
    if (!question || isWaiting || !session) return;

    setMessages((current) => [...current, localMessage("user", question)]);
    setInput("");
    setIsWaiting(true);

    try {
      const response = await sendMessage(question, session.access_token, activeChatId, selectedDatabaseConnectionId);
      if (response.chat?.id) {
        setActiveChatId(response.chat.id);
      }
      const answer = response.answer || findAssistantAnswer(response.messages) || "The backend returned an empty answer.";
      await streamAssistantAnswer(answer);
      refreshChats();
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown error";
      setMessages((current) => [
        ...current,
        localMessage("assistant", `I could not complete that request.\n\n\`${detail}\``),
      ]);
    } finally {
      setIsWaiting(false);
    }
  }

  async function streamAssistantAnswer(content: string) {
    const message = localMessage("assistant", "");
    setMessages((current) => [...current, message]);

    let visible = "";
    const parts = content.split(/(\s+)/);
    for (let index = 0; index < parts.length; index += 3) {
      visible += parts.slice(index, index + 3).join("");
      setMessages((current) =>
        current.map((item) => (item.id === message.id ? { ...item, content: visible } : item)),
      );
      await new Promise((resolve) => window.setTimeout(resolve, 12));
    }
  }

  return (
    <>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 && !isWaiting ? (
          <EmptyState onPrompt={setInput} />
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-8 sm:px-6 lg:px-10">
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
            {isWaiting && <TypingIndicator />}
          </div>
        )}
      </div>

      <Composer value={input} disabled={isWaiting} onChange={setInput} onSubmit={handleSubmit} />
    </>
  );
}

function DatabaseConnectionsRoute() {
  const { session } = useAuth();
  if (!session) return null;
  return <DatabaseConnectionsDashboard token={session.access_token} user={session.user} />;
}

const defaultLLMForm: LLMIntegrationPayload = {
  name: "Organization LLM",
  provider: "ollama",
  model: "llama3.2:3b",
  api_key: "",
  base_url: "http://localhost:11434",
  temperature: 0,
  max_tokens: null,
};

const providerDefaults: Record<LLMProvider, Pick<LLMIntegrationPayload, "model" | "base_url">> = {
  ollama: { model: "llama3.2:3b", base_url: "http://localhost:11434" },
  openai: { model: "gpt-4o-mini", base_url: "" },
  gemini: { model: "gemini-1.5-flash", base_url: "" },
};

function SettingsPage() {
  const { session } = useAuth();
  const [form, setForm] = useState<LLMIntegrationPayload>(defaultLLMForm);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [testResult, setTestResult] = useState<LLMIntegrationTestResponse | null>(null);
  const canManage = session?.user.organization_role === "owner" || session?.user.organization_role === "admin";

  useEffect(() => {
    if (!session) return;
    setIsLoading(true);
    getLLMIntegration(session.access_token)
      .then((response) => {
        setForm({
          name: response.integration.name,
          provider: response.integration.provider,
          model: response.integration.model,
          api_key: "",
          base_url: response.integration.base_url ?? providerDefaults[response.integration.provider].base_url,
          temperature: response.integration.temperature,
          max_tokens: response.integration.max_tokens ?? null,
        });
        setApiKeyConfigured(response.integration.api_key_configured);
      })
      .catch((requestError) => {
        setError(requestError instanceof Error ? requestError.message : "Could not load LLM settings.");
      })
      .finally(() => setIsLoading(false));
  }, [session]);

  if (!session) return null;

  function updateProvider(provider: LLMProvider) {
    setForm({
      ...form,
      provider,
      model: providerDefaults[provider].model,
      base_url: providerDefaults[provider].base_url,
      api_key: "",
    });
    setApiKeyConfigured(false);
    setTestResult(null);
    setNotice("");
    setError("");
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;
    setIsSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await saveLLMIntegration(session.access_token, normalizeLLMForm(form));
      setApiKeyConfigured(response.integration.api_key_configured);
      setForm((current) => ({ ...current, api_key: "" }));
      setNotice("LLM integration saved.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save LLM integration.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleTestDraft() {
    if (!canManage) return;
    if ((form.provider === "openai" || form.provider === "gemini") && !apiKeyConfigured && !form.api_key) {
      setError("Enter an API key before testing this provider.");
      return;
    }
    setIsTesting(true);
    setError("");
    setNotice("");
    setTestResult(null);
    try {
      const result = await testLLMIntegrationPayload(session.access_token, normalizeLLMForm(form));
      setTestResult(result);
      setNotice(result.status === "success" ? "LLM test passed." : "LLM test failed.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not test LLM integration.");
    } finally {
      setIsTesting(false);
    }
  }

  async function handleReset() {
    if (!canManage) return;
    const confirmed = window.confirm("Reset this organization to the Ollama fallback?");
    if (!confirmed) return;
    setError("");
    setNotice("");
    try {
      await deleteLLMIntegration(session.access_token);
      setForm(defaultLLMForm);
      setApiKeyConfigured(false);
      setTestResult(null);
      setNotice("Ollama fallback restored.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not reset LLM integration.");
    }
  }

  return (
    <section className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-10">
        <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-6 shadow-sm">
          <div className="flex flex-col gap-4 border-b border-[rgb(var(--border))] pb-5 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
                Organization AI
              </p>
              <h2 className="mt-2 text-2xl font-semibold">LLM Integration</h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-[rgb(var(--muted-strong))]">
                Choose the model provider used by the SQL agent. If no cloud provider is configured, chats use Ollama.
              </p>
            </div>
            <div className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] px-3 text-sm font-semibold text-[rgb(var(--muted-strong))]">
              <Bot className="h-4 w-4" />
              {canManage ? "Admin access" : "View only"}
            </div>
          </div>

          {error && <LLMAlert tone="danger" message={error} />}
          {notice && <LLMAlert tone={testResult?.status === "failed" ? "danger" : "success"} message={notice} />}

          {isLoading ? (
            <div className="mt-6 h-64 animate-pulse rounded-3xl bg-[rgb(var(--surface-soft))]" />
          ) : (
            <form onSubmit={handleSave} className="mt-6 space-y-5">
              {!canManage && (
                <LLMAlert
                  tone="neutral"
                  message="Your role can view the active LLM provider, but only owners and admins can change it."
                />
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                {(["ollama", "openai", "gemini"] as LLMProvider[]).map((provider) => (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => updateProvider(provider)}
                    disabled={!canManage}
                    className={`min-h-20 rounded-2xl border p-4 text-left transition disabled:opacity-60 ${
                      form.provider === provider
                        ? "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100"
                        : "border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))]"
                    }`}
                  >
                    <span className="block text-sm font-semibold">{providerLabel(provider)}</span>
                    <span className="mt-1 block text-xs leading-5 text-[rgb(var(--muted))]">
                      {providerDescription(provider)}
                    </span>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <LLMTextField label="Integration name" value={form.name} onChange={(name) => setForm({ ...form, name })} disabled={!canManage} required />
                <LLMTextField label="Model" value={form.model ?? ""} onChange={(model) => setForm({ ...form, model })} disabled={!canManage} required />
                <LLMTextField
                  label={apiKeyConfigured ? "API key override" : "API key"}
                  type="password"
                  value={form.api_key ?? ""}
                  onChange={(api_key) => setForm({ ...form, api_key })}
                  disabled={!canManage || form.provider === "ollama"}
                  placeholder={form.provider === "ollama" ? "Not required for Ollama" : apiKeyConfigured ? "Leave blank to keep current key" : ""}
                  required={canManage && form.provider !== "ollama" && !apiKeyConfigured}
                />
                <LLMTextField
                  label="Base URL"
                  value={form.base_url ?? ""}
                  onChange={(base_url) => setForm({ ...form, base_url })}
                  disabled={!canManage}
                  placeholder={form.provider === "ollama" ? "http://localhost:11434" : "Optional"}
                />
                <LLMTextField
                  label="Temperature"
                  type="number"
                  value={String(form.temperature)}
                  onChange={(temperature) => setForm({ ...form, temperature: Number(temperature) })}
                  disabled={!canManage}
                  min={0}
                  max={2}
                  step={0.1}
                />
                <LLMTextField
                  label="Max tokens"
                  type="number"
                  value={form.max_tokens ? String(form.max_tokens) : ""}
                  onChange={(max_tokens) => setForm({ ...form, max_tokens: max_tokens ? Number(max_tokens) : null })}
                  disabled={!canManage}
                  placeholder="Provider default"
                  min={1}
                />
              </div>

              <div className="flex items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] px-4 py-3 text-sm text-[rgb(var(--muted-strong))]">
                <KeyRound className="h-4 w-4 text-[rgb(var(--muted))]" />
                {form.provider === "ollama"
                  ? "Ollama runs without an API key. The base URL is resolved from the backend server."
                  : apiKeyConfigured
                    ? "An encrypted API key is configured."
                    : "No API key is configured yet."}
              </div>

              {testResult && (
                <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    {testResult.status === "success" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-red-600" />
                    )}
                    Test result: {testResult.status}
                  </div>
                  <p className="mt-2 text-sm text-[rgb(var(--muted-strong))]">
                    {testResult.status === "success" ? testResult.sample : testResult.detail}
                  </p>
                </div>
              )}

              <div className="flex flex-col-reverse gap-3 border-t border-[rgb(var(--border))] pt-5 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={!canManage || isSaving || isTesting}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-red-200 px-4 text-sm font-semibold text-red-600 disabled:opacity-50 dark:border-red-900"
                >
                  <Trash2 className="h-4 w-4" />
                  Use Ollama fallback
                </button>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={handleTestDraft}
                    disabled={!canManage || isSaving || isTesting}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-[rgb(var(--border))] px-4 text-sm font-semibold text-[rgb(var(--muted-strong))] transition hover:-translate-y-0.5 disabled:opacity-50"
                  >
                    {isTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                    Test provider
                  </button>
                  <button
                    type="submit"
                    disabled={!canManage || isSaving || isTesting}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[rgb(var(--primary))] px-5 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 disabled:opacity-50"
                  >
                    {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Save provider
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

function normalizeLLMForm(form: LLMIntegrationPayload): LLMIntegrationPayload {
  return {
    ...form,
    model: form.model?.trim() || providerDefaults[form.provider].model,
    base_url: form.base_url?.trim() || null,
    api_key: form.api_key?.trim() || "",
    max_tokens: form.max_tokens || null,
  };
}

function providerLabel(provider: LLMProvider) {
  return {
    ollama: "Ollama",
    openai: "OpenAI",
    gemini: "Gemini",
  }[provider];
}

function providerDescription(provider: LLMProvider) {
  return {
    ollama: "Local default when cloud keys are not configured.",
    openai: "Use an OpenAI API key and model name.",
    gemini: "Use a Gemini API key and model name.",
  }[provider];
}

function LLMTextField({
  label,
  value,
  onChange,
  type = "text",
  disabled,
  placeholder,
  required,
  min,
  max,
  step,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        required={required}
        min={min}
        max={max}
        step={step}
        className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 disabled:opacity-60"
      />
    </label>
  );
}

function LLMAlert({ tone, message }: { tone: "success" | "danger" | "neutral"; message: string }) {
  const styles = {
    success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
    danger: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
    neutral: "border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] text-[rgb(var(--muted-strong))]",
  }[tone];
  return <div className={`mt-5 rounded-2xl border px-4 py-3 text-sm ${styles}`}>{message}</div>;
}

function AdminPage() {
  const { session } = useAuth();
  if (!session) return null;
  return <OrganizationAdminDashboard token={session.access_token} user={session.user} />;
}

function InvitationOnboardingPage() {
  const { session, setAuthenticatedSession } = useAuth();
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "success" | "failed">("loading");
  const [message, setMessage] = useState("Loading invitation...");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const inviteToken = new URLSearchParams(location.search).get("token");

  useEffect(() => {
    if (!inviteToken) {
      setStatus("failed");
      setMessage("Invitation token is missing.");
      return;
    }

    previewOrganizationInvitation(inviteToken)
      .then((response) => {
        setPreview(response.invitation);
        setStatus("ready");
        setMessage("");
      })
      .catch((error) => {
        setStatus("failed");
        setMessage(error instanceof Error ? error.message : "Could not load invitation.");
      });
  }, [inviteToken]);

  async function handleCreatePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !inviteToken || isSubmitting) return;
    if (password !== confirmPassword) {
      setStatus("failed");
      setMessage("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    setStatus("ready");
    setMessage("");
    try {
      const nextSession = await signup({
        email: preview.email,
        password,
        full_name: fullName,
        invitation_token: inviteToken,
      });
      setAuthenticatedSession(nextSession);
      setStatus("success");
      setMessage("Password created. Signing you in...");
      window.setTimeout(() => navigate("/chat", { replace: true }), 900);
    } catch (error) {
      setStatus("failed");
      setMessage(error instanceof Error ? error.message : "Could not create your account.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAcceptExistingAccount() {
    if (!session || !inviteToken || isSubmitting) return;
    setIsSubmitting(true);
    setMessage("");
    try {
      const acceptedSession = await acceptOrganizationInvitation(session.access_token, inviteToken);
      setAuthenticatedSession(acceptedSession);
      setStatus("success");
      setMessage("Invitation accepted.");
      window.setTimeout(() => navigate("/chat", { replace: true }), 900);
    } catch (error) {
      setStatus("failed");
      setMessage(error instanceof Error ? error.message : "Could not accept invitation.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (status === "loading") {
    return <FullScreenSpinner />;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[rgb(var(--background))] px-4 py-10 text-[rgb(var(--foreground))]">
      <section className="w-full max-w-xl rounded-[2rem] border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-6 shadow-panel sm:p-8">
        <div className="mx-auto mb-6 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white shadow-lg shadow-blue-600/20">
          <CheckCircle2 className="h-7 w-7" />
        </div>
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
            Workspace invitation
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">Create your teammate account</h1>
          {preview && (
            <p className="mt-3 text-sm leading-6 text-[rgb(var(--muted-strong))]">
              You were invited as <strong>{preview.role}</strong>. Your email is locked to this invitation.
            </p>
          )}
        </div>

        {message && (
          <div className={`mt-5 rounded-2xl border px-4 py-3 text-sm ${
            status === "failed"
              ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
          }`}>
            {message}
          </div>
        )}

        {preview?.account_exists ? (
          <div className="mt-6 space-y-4">
            <ReadonlyField label="Invited email" value={preview.email} />
            <p className="text-sm leading-6 text-[rgb(var(--muted-strong))]">
              An account already exists for this email. Sign in with that email and password, then open this invitation link again to join the workspace.
            </p>
            {session?.user.email === preview.email ? (
              <button
                type="button"
                onClick={handleAcceptExistingAccount}
                disabled={isSubmitting}
                className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[rgb(var(--primary))] px-6 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 disabled:opacity-60"
              >
                Accept invitation
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/signin", { state: { from: `${location.pathname}${location.search}` } })}
                className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[rgb(var(--primary))] px-6 text-sm font-semibold text-white shadow-lg shadow-blue-600/20"
              >
                Sign in to accept
              </button>
            )}
          </div>
        ) : preview ? (
          <form onSubmit={handleCreatePassword} className="mt-6 space-y-4">
            <ReadonlyField label="Invited email" value={preview.email} />
            <TextInput label="Name" value={fullName} onChange={setFullName} autoComplete="name" required />
            <TextInput label="Password" value={password} onChange={setPassword} type="password" autoComplete="new-password" minLength={10} required />
            <TextInput label="Check password" value={confirmPassword} onChange={setConfirmPassword} type="password" autoComplete="new-password" minLength={10} required />
            <button
              type="submit"
              disabled={isSubmitting || status === "success"}
              className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[rgb(var(--primary))] px-6 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 disabled:opacity-60"
            >
              {isSubmitting ? "Signing in..." : "Sign in"}
            </button>
          </form>
        ) : null}
      </section>
    </main>
  );
}

function ReadonlyField({ label, value }: { label: string; value: string }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <input
        value={value}
        readOnly
        className="h-12 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface-soft))] px-4 text-sm text-[rgb(var(--muted-strong))] outline-none"
      />
    </label>
  );
}

function TextInput({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  minLength,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  minLength?: number;
  autoComplete?: string;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        minLength={minLength}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        className="h-12 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10"
      />
    </label>
  );
}

function AccessDenied({ allowedRoles }: { allowedRoles: string[] }) {
  return (
    <section className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid min-h-[calc(100vh-8rem)] w-full max-w-3xl place-items-center px-4 py-8 text-center">
        <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-8 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">Access restricted</p>
          <h2 className="mt-3 text-2xl font-semibold">You do not have access to this page.</h2>
          <p className="mt-3 text-sm leading-6 text-[rgb(var(--muted-strong))]">
            Required role: {allowedRoles.join(" or ")}.
          </p>
        </div>
      </div>
    </section>
  );
}

function FullScreenSpinner() {
  return (
    <div className="grid min-h-screen place-items-center bg-[rgb(var(--background))]">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-[rgb(var(--border-strong))] border-t-[rgb(var(--primary))]" />
    </div>
  );
}

function EmptyState({ onPrompt }: { onPrompt: (prompt: string) => void }) {
  const prompts = [
    "Show top customers this month",
    "Summarize product sales by region",
    "Find unusual revenue changes",
    "Create a concise daily KPI report",
  ];

  return (
    <section className="mx-auto grid min-h-[calc(100vh-13rem)] max-w-3xl place-items-center px-4 py-12 text-center animate-fade-in">
      <div>
        <div className="mx-auto mb-6 grid h-28 w-28 place-items-center rounded-[2rem] border border-[rgb(var(--border))] bg-[rgb(var(--surface))] shadow-panel">
          <div className="grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-blue-600 to-cyan-500 text-2xl font-bold text-white">
            SQL
          </div>
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[rgb(var(--muted))]">
          Start with a question
        </p>
        <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">
          What would you like to know about your data?
        </h2>
        <p className="mx-auto mt-4 max-w-2xl leading-7 text-[rgb(var(--muted-strong))]">
          Ask for sales trends, customer behavior, product performance, or a report-ready table.
        </p>
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onPrompt(prompt)}
              className="min-h-20 rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-4 text-left text-sm font-medium shadow-sm transition hover:-translate-y-0.5 hover:shadow-panel"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

interface ShellOutletContext {
  activeChatId: string | null;
  setActiveChatId: (chatId: string | null) => void;
  refreshChats: () => void;
  selectedDatabaseConnectionId: string | null;
}

function useShellContext() {
  return useOutletContext<ShellOutletContext>();
}

function pageTitle(pathname: string, activeChatId: string | null) {
  if (pathname === "/database-connections") return "Database connections";
  if (pathname === "/settings") return "Settings";
  if (pathname === "/admin") return "Admin";
  if (pathname === "/invitations/accept") return "Invitation";
  return activeChatId ? "Active conversation" : "New chat";
}

function loadStoredSession(): AuthSession | null {
  try {
    const rawValue = localStorage.getItem(AUTH_STORAGE_KEY);
    return rawValue ? (JSON.parse(rawValue) as AuthSession) : null;
  } catch {
    return null;
  }
}

function storeSession(session: AuthSession) {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}

function clearStoredSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
}

function localMessage(role: "user" | "assistant", content: string): ChatMessage {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    content,
  };
}

function findAssistantAnswer(messages?: ChatMessage[]): string | null {
  return [...(messages ?? [])].reverse().find((message) => message.role === "assistant")?.content ?? null;
}
