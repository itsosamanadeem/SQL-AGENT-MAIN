import { DatabaseZap, MessageSquarePlus, PlugZap, Settings, Shield } from "lucide-react";
import { NavLink } from "react-router-dom";
import type { ChatSummary } from "../types/chat";

interface SidebarProps {
  chats: ChatSummary[];
  activeChatId: string | null;
  isOpen: boolean;
  userRole?: string | null;
  onClose: () => void;
  onNewChat: () => void;
  onSelectChat: (chatId: string) => void;
}

export function Sidebar({
  chats,
  activeChatId,
  isOpen,
  userRole,
  onClose,
  onNewChat,
  onSelectChat,
}: SidebarProps) {
  const canManageDatabases = userRole === "owner" || userRole === "admin";
  const canOpenAdmin = userRole === "owner" || userRole === "admin";

  return (
    <>
      <div
        className={`fixed inset-0 z-30 bg-slate-950/30 backdrop-blur-sm transition lg:hidden ${
          isOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[min(21rem,88vw)] flex-col overflow-hidden border-r border-[rgb(var(--border))] bg-[rgb(var(--sidebar))] px-4 py-5 shadow-soft transition-transform duration-300 lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:w-80 lg:translate-x-0 lg:shadow-none ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white shadow-lg shadow-blue-600/20">
            <DatabaseZap className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
              AI workspace
            </p>
            <h1 className="mt-1 text-lg font-semibold">NEWTON SQL Agent</h1>
          </div>
        </div>

        <p className="mt-4 text-sm leading-6 text-[rgb(var(--muted-strong))]">
          Ask questions over your SQL Server views and keep every answer in a clean history.
        </p>

        <button
          type="button"
          onClick={onNewChat}
          className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[rgb(var(--primary))] px-4 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5"
        >
          <MessageSquarePlus className="h-4 w-4" />
          New Chat
        </button>

        <nav className="mt-3 grid gap-2">
          {canManageDatabases && (
            <SidebarLink to="/database-connections" icon={<PlugZap className="h-4 w-4" />}>
              Database Connections
            </SidebarLink>
          )}
          <SidebarLink to="/settings" icon={<Settings className="h-4 w-4" />}>
            Settings
          </SidebarLink>
          {canOpenAdmin && (
            <SidebarLink to="/admin" icon={<Shield className="h-4 w-4" />}>
              Admin
            </SidebarLink>
          )}
        </nav>

        <section className="mt-7 flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
              Chat history
            </h2>
            <span className="rounded-lg border border-[rgb(var(--border))] px-2 py-1 text-[11px] font-semibold text-[rgb(var(--muted))]">
              Ctrl K
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {chats.length ? (
              chats.map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => onSelectChat(chat.id)}
                  className={`w-full rounded-2xl border px-3 py-3 text-left transition hover:border-[rgb(var(--border))] hover:bg-[rgb(var(--surface-soft))] ${
                    activeChatId === chat.id
                      ? "border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))]"
                      : "border-transparent"
                  }`}
                >
                  <strong className="block truncate text-sm">{chat.title || "New chat"}</strong>
                  <span className="mt-1 block truncate text-xs text-[rgb(var(--muted))]">
                    {chat.preview || "No messages yet"}
                  </span>
                </button>
              ))
            ) : (
              <div className="rounded-2xl border border-dashed border-[rgb(var(--border))] p-4 text-center text-sm text-[rgb(var(--muted))]">
                Your future conversations will appear here.
              </div>
            )}
          </div>
        </section>
      </aside>
    </>
  );
}

function SidebarLink({
  to,
  icon,
  children,
}: {
  to: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `inline-flex h-11 items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-semibold transition hover:-translate-y-0.5 ${
          isActive
            ? "border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] text-[rgb(var(--foreground))] shadow-sm"
            : "border-[rgb(var(--border))] bg-transparent text-[rgb(var(--muted-strong))]"
        }`
      }
    >
      {icon}
      {children}
    </NavLink>
  );
}
