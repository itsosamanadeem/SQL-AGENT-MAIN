import { CheckCircle2, LogOut, Menu, Moon, Search, Sun, UserCircle } from "lucide-react";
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
import { acceptOrganizationInvitation, getChat, getCurrentUser, listChats, login, previewOrganizationInvitation, sendMessage, signup } from "./lib/api";
import type { AuthSession, ChatMessage, ChatSummary, InvitationPreview } from "./types/chat";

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

function SettingsPage() {
  return (
    <section className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-10">
        <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">User settings</p>
          <h2 className="mt-2 text-2xl font-semibold">Preferences</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[rgb(var(--muted-strong))]">
            Theme controls are already available in the header. This page is ready for font scale, color theme,
            notification, and account preferences.
          </p>
        </div>
      </div>
    </section>
  );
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
