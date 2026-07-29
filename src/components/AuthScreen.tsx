import { DatabaseZap, ShieldCheck, Sparkles } from "lucide-react";
import { FormEvent, ReactNode, useState } from "react";
import type { AuthSession, SignupPayload } from "../types/chat";

interface AuthScreenProps {
  initialMode?: AuthMode;
  invitationToken?: string | null;
  onLogin: (email: string, password: string) => Promise<AuthSession>;
  onSignup: (payload: SignupPayload) => Promise<AuthSession>;
  onAuthenticated: (session: AuthSession, mode: AuthMode) => void;
}

type AuthMode = "login" | "signup";

export function AuthScreen({ initialMode = "login", invitationToken, onLogin, onSignup, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const session =
        mode === "login"
          ? await onLogin(email, password)
          : await onSignup({
              email,
              password,
              full_name: fullName,
              organization_name: invitationToken ? undefined : organizationName,
              invitation_token: invitationToken || undefined,
            });
      onAuthenticated(session, mode);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Authentication failed.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[rgb(var(--background))] px-4 py-10 text-[rgb(var(--foreground))]">
      <section className="w-full max-w-6xl overflow-hidden rounded-[2rem] border border-[rgb(var(--border))] bg-[rgb(var(--surface))] shadow-panel">
        <div className="grid lg:grid-cols-[1fr_0.95fr]">
          <div className="p-8 sm:p-10 lg:p-12">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white shadow-lg shadow-blue-600/20">
                <Sparkles className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
                  Secure AI workspace
                </p>
                <h1 className="text-xl font-semibold">NEWTON SQL Agent</h1>
              </div>
            </div>
            <h2 className="mt-10 text-4xl font-semibold tracking-tight sm:text-5xl">
              Sign in to query approved database views.
            </h2>
            <p className="mt-5 max-w-2xl text-base leading-8 text-[rgb(var(--muted-strong))]">
              Your account and workspace are managed by your own backend with
              OAuth2 bearer tokens and Argon2 password hashing.
            </p>
            <div className="mt-8 space-y-4">
              <Feature
                icon={<ShieldCheck className="h-5 w-5" />}
                title="First-party auth"
                description="No external auth vendor. Users live in your Postgres database."
              />
              <Feature
                icon={<DatabaseZap className="h-5 w-5" />}
                title="Tenant-aware chats"
                description="Each signup creates a workspace that owns its own chat history."
              />
            </div>
          </div>

          <div className="border-t border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] p-6 lg:border-l lg:border-t-0 lg:p-10">
            <form onSubmit={handleSubmit} className="rounded-[1.75rem] border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-6 shadow-soft">
              <div className="mb-6 grid grid-cols-2 rounded-2xl bg-[rgb(var(--surface-soft))] p-1">
                <ModeButton active={mode === "login"} onClick={() => setMode("login")}>
                  Sign in
                </ModeButton>
                <ModeButton active={mode === "signup"} onClick={() => setMode("signup")}>
                  Create account
                </ModeButton>
              </div>
              <div className="space-y-4">
                {mode === "signup" && (
                  <>
                    <TextField label="Full name" value={fullName} onChange={setFullName} autoComplete="name" />
                    {!invitationToken && (
                      <TextField label="Organization" value={organizationName} onChange={setOrganizationName} autoComplete="organization" />
                    )}
                  </>
                )}
                <TextField label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" required />
                <TextField
                  label="Password"
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={10}
                  required
                />
              </div>
              {error && (
                <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={isSubmitting}
                className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[rgb(var(--primary))] px-6 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 disabled:opacity-60"
              >
                {isSubmitting ? (
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                ) : mode === "login" ? (
                  "Sign in"
                ) : (
                  "Create workspace"
                )}
              </button>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
        active ? "bg-[rgb(var(--surface))] text-[rgb(var(--foreground))] shadow-sm" : "text-[rgb(var(--muted))]"
      }`}
    >
      {children}
    </button>
  );
}

function TextField({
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

function Feature({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
      <div className="mb-3 grid h-10 w-10 place-items-center rounded-2xl bg-blue-50 text-[rgb(var(--primary))] dark:bg-blue-950">
        {icon}
      </div>
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-[rgb(var(--muted-strong))]">{description}</p>
    </div>
  );
}
