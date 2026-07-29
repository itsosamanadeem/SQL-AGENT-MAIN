import { LogOut, Menu, Moon, Search, Sun, UserCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthScreen } from "./components/AuthScreen";
import { Composer } from "./components/Composer";
import { MessageBubble } from "./components/MessageBubble";
import { Sidebar } from "./components/Sidebar";
import { TypingIndicator } from "./components/TypingIndicator";
import { getChat, getCurrentUser, listChats, login, sendMessage, signup } from "./lib/api";
import type { AuthSession, ChatMessage, ChatSummary } from "./types/chat";

const AUTH_STORAGE_KEY = "sql-agent-auth-session";

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => loadStoredSession());
  const [isAuthLoading, setIsAuthLoading] = useState(Boolean(loadStoredSession()));
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isWaiting, setIsWaiting] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => localStorage.getItem("theme") === "dark");
  const scrollRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    localStorage.setItem("theme", isDark ? "dark" : "light");
  }, [isDark]);

  useEffect(() => {
    if (!session) {
      setChats([]);
      return;
    }
    refreshChats(session.access_token);
  }, [session]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, isWaiting]);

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
        startNewChat();
      }

      if (!isTyping && event.key === "/") {
        event.preventDefault();
        document.querySelector<HTMLTextAreaElement>("#composer")?.focus();
      }

      if (event.key === "Escape") {
        setIsSidebarOpen(false);
      }
    }

    document.addEventListener("keydown", handleShortcuts);
    return () => document.removeEventListener("keydown", handleShortcuts);
  }, []);

  async function refreshChats(token = session?.access_token) {
    if (!token) return;
    try {
      const response = await listChats(token);
      setChats(response.chats);
    } catch {
      setChats([]);
    }
  }

  function startNewChat() {
    if (isWaiting) return;
    setActiveChatId(null);
    setMessages([]);
    setInput("");
    setIsSidebarOpen(false);
  }

  async function loadChat(chatId: string) {
    if (isWaiting || !session) return;

    try {
      const response = await getChat(chatId, session.access_token);
      setActiveChatId(response.chat.id);
      setMessages(response.messages);
      setIsSidebarOpen(false);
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
      const response = await sendMessage(question, session.access_token, activeChatId);
      if (response.chat?.id) {
        setActiveChatId(response.chat.id);
      }
      const answer = response.answer || findAssistantAnswer(response.messages) || "The backend returned an empty answer.";
      await streamAssistantAnswer(answer);
      await refreshChats(session.access_token);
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

  function handleAuthenticated(nextSession: AuthSession) {
    setSession(nextSession);
    storeSession(nextSession);
  }

  function handleLogout() {
    clearStoredSession();
    setSession(null);
    setChats([]);
    setActiveChatId(null);
    setMessages([]);
    setInput("");
  }

  if (isAuthLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[rgb(var(--background))]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[rgb(var(--border-strong))] border-t-[rgb(var(--primary))]" />
      </div>
    );
  }

  if (!session) {
    return <AuthScreen onLogin={login} onSignup={signup} onAuthenticated={handleAuthenticated} />;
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
    <div className="min-h-screen bg-[rgb(var(--background))] text-[rgb(var(--foreground))]">
      <div className="grid min-h-screen lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Sidebar
          chats={chats}
          activeChatId={activeChatId}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          onNewChat={startNewChat}
          onSelectChat={loadChat}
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
                <h2 className="text-base font-semibold sm:text-lg">
                  {activeChatId ? "Active conversation" : "New chat"}
                </h2>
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
                onClick={handleLogout}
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

          <Composer
            value={input}
            disabled={isWaiting}
            onChange={setInput}
            onSubmit={handleSubmit}
          />
        </main>
      </div>
    </div>
  );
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
