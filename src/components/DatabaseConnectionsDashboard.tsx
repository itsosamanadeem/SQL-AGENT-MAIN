import {
  AlertCircle,
  CheckCircle2,
  Database,
  EyeOff,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  createDatabaseConnection,
  deleteDatabaseConnection,
  listDatabaseConnections,
  testDatabaseConnection,
  testDatabaseConnectionPayload,
  updateDatabaseConnection,
} from "../lib/api";
import type {
  AuthUser,
  DatabaseConnection,
  DatabaseConnectionPayload,
  DatabaseConnectionTestResponse,
} from "../types/chat";

interface DatabaseConnectionsDashboardProps {
  token: string;
  user: AuthUser;
}

type FormState = DatabaseConnectionPayload;

const emptyForm: FormState = {
  name: "",
  database_type: "sqlserver",
  host: "",
  port: 1433,
  database_name: "",
  username: "",
  password: "",
  driver: "",
  encrypt: "yes",
  trust_server_certificate: "no",
  default_schema: "public",
  allowed_views: [],
};

export function DatabaseConnectionsDashboard({ token, user }: DatabaseConnectionsDashboardProps) {
  const [connections, setConnections] = useState<DatabaseConnection[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [allowedViewsText, setAllowedViewsText] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [isTestingDraft, setIsTestingDraft] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [testResult, setTestResult] = useState<DatabaseConnectionTestResponse | null>(null);

  const selectedConnection = useMemo(
    () => connections.find((connection) => connection.id === selectedId) ?? null,
    [connections, selectedId],
  );
  const canManage = user.organization_role === "owner" || user.organization_role === "admin";

  useEffect(() => {
    refreshConnections();
  }, [token]);

  async function refreshConnections() {
    setIsLoading(true);
    setError("");
    try {
      const response = await listDatabaseConnections(token);
      setConnections(response.connections);
      if (selectedId && !response.connections.some((connection) => connection.id === selectedId)) {
        resetForm();
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not load database connections.");
    } finally {
      setIsLoading(false);
    }
  }

  function selectConnection(connection: DatabaseConnection) {
    setSelectedId(connection.id);
    setForm({
      name: connection.name,
      database_type: connection.database_type,
      host: connection.host,
      port: connection.port,
      database_name: connection.database_name,
      username: connection.username,
      password: "",
      driver: connection.driver,
      encrypt: normalizeToggle(connection.encrypt),
      trust_server_certificate: normalizeToggle(connection.trust_server_certificate),
      default_schema: connection.default_schema,
      allowed_views: connection.allowed_views ?? [],
    });
    setAllowedViewsText((connection.allowed_views ?? []).join("\n"));
    setError("");
    setNotice("");
    setTestResult(null);
  }

  function resetForm() {
    setSelectedId(null);
    setForm(emptyForm);
    setAllowedViewsText("");
    setError("");
    setNotice("");
    setTestResult(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;

    setIsSaving(true);
    setError("");
    setNotice("");

    try {
      const payload = toPayload(form, allowedViewsText);
      const response = selectedConnection
        ? await updateDatabaseConnection(token, selectedConnection.id, removeEmptyPassword(payload))
        : await createDatabaseConnection(token, payload);
      setNotice(selectedConnection ? "Connection updated." : "Connection created.");
      await refreshConnections();
      selectConnection(response.connection);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not save this connection.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleTest(connection: DatabaseConnection) {
    if (!canManage) return;
    setTestingId(connection.id);
    setError("");
    setNotice("");
    setTestResult(null);
    try {
      const result = await testDatabaseConnection(token, connection.id);
      setTestResult(result);
      setNotice(result.status === "success" ? "Connection test passed." : "Connection test failed.");
      await refreshConnections();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not test this connection.");
    } finally {
      setTestingId(null);
    }
  }

  async function handleTestDraft() {
    if (!canManage) return;
    setIsTestingDraft(true);
    setError("");
    setNotice("");
    setTestResult(null);

    try {
      const payload = toPayload(form, allowedViewsText);
      if (selectedConnection && !payload.password) {
        setError("Enter the password override to test unsaved credential changes, or use the saved Test button.");
        return;
      }
      const result = await testDatabaseConnectionPayload(token, payload);
      setTestResult(result);
      setNotice(result.status === "success" ? "Entered connection details passed." : "Entered connection details failed.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not test these connection details.");
    } finally {
      setIsTestingDraft(false);
    }
  }

  async function handleDelete(connection: DatabaseConnection) {
    if (!canManage) return;
    const confirmed = window.confirm(`Disable "${connection.name}" for this organization?`);
    if (!confirmed) return;

    setError("");
    setNotice("");
    try {
      await deleteDatabaseConnection(token, connection.id);
      setNotice("Connection disabled.");
      resetForm();
      await refreshConnections();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not disable this connection.");
    }
  }

  return (
    <section className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
        <div className="flex flex-col gap-4 rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
              Organization settings
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">Database Connections</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[rgb(var(--muted-strong))]">
              Connect read-only SQL Server sources and restrict the agent to approved database views.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <StatusPill icon={<ShieldCheck className="h-4 w-4" />} label={canManage ? "Admin access" : "View only"} />
            <button
              type="button"
              onClick={refreshConnections}
              className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-4 text-sm font-semibold text-[rgb(var(--muted-strong))] shadow-sm transition hover:-translate-y-0.5"
            >
              <RefreshCw className="h-4 w-4" />
              Refresh
            </button>
          </div>
        </div>

        {error && <Alert tone="danger" message={error} />}
        {notice && <Alert tone={testResult?.status === "failed" ? "danger" : "success"} message={notice} />}

        <div className="grid min-h-0 gap-6 xl:grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)]">
          <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-4 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Connections</h3>
              <button
                type="button"
                onClick={resetForm}
                disabled={!canManage}
                className="inline-flex h-9 items-center gap-2 rounded-2xl bg-[rgb(var(--primary))] px-3 text-xs font-semibold text-white shadow-lg shadow-blue-600/20 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>

            {isLoading ? (
              <ConnectionSkeleton />
            ) : connections.length ? (
              <div className="space-y-2">
                {connections.map((connection) => (
                  <button
                    key={connection.id}
                    type="button"
                    onClick={() => selectConnection(connection)}
                    className={`w-full rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm ${
                      selectedId === connection.id
                        ? "border-blue-300 bg-blue-50/70 dark:border-blue-900 dark:bg-blue-950/40"
                        : "border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <strong className="block truncate text-sm">{connection.name}</strong>
                        <span className="mt-1 block truncate text-xs text-[rgb(var(--muted))]">
                          {connection.host}:{connection.port}/{connection.database_name}
                        </span>
                      </div>
                      <ConnectionStatus status={connection.last_test_status} />
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-3xl border border-dashed border-[rgb(var(--border))] p-6 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-blue-50 text-[rgb(var(--primary))] dark:bg-blue-950">
                  <PlugZap className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-semibold">No connections yet</p>
                <p className="mt-1 text-xs leading-5 text-[rgb(var(--muted))]">
                  Add a read-only database connection for this organization.
                </p>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
            <div className="mb-5 flex flex-col gap-3 border-b border-[rgb(var(--border))] pb-5 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">
                  {selectedConnection ? "Edit connection" : "New connection"}
                </p>
                <h3 className="mt-2 text-xl font-semibold">
                  {selectedConnection?.name ?? "Connect SQL Server"}
                </h3>
              </div>
              {selectedConnection && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleTest(selectedConnection)}
                    disabled={!canManage || testingId === selectedConnection.id}
                    className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[rgb(var(--border))] px-4 text-sm font-semibold transition hover:-translate-y-0.5 disabled:opacity-50"
                  >
                    {testingId === selectedConnection.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <PlugZap className="h-4 w-4" />
                    )}
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(selectedConnection)}
                    disabled={!canManage}
                    className="grid h-10 w-10 place-items-center rounded-2xl border border-red-200 text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950"
                    aria-label="Disable connection"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {!canManage && (
              <Alert
                tone="neutral"
                message="Your current role can view database connections, but only owners and admins can manage them."
              />
            )}

            {testResult && (
              <div className="mb-5 rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  {testResult.status === "success" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-red-600" />
                  )}
                  Test result: {testResult.status}
                </div>
                {testResult.status === "success" ? (
                  <p className="mt-2 text-sm text-[rgb(var(--muted-strong))]">
                    Found {testResult.view_count ?? 0} accessible views.
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-red-600">{testResult.detail}</p>
                )}
                {!!testResult.sample_views?.length && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {testResult.sample_views.slice(0, 12).map((view) => (
                      <span key={view} className="rounded-xl border border-[rgb(var(--border))] px-2 py-1 text-xs">
                        {view}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <TextField label="Connection name" value={form.name} onChange={(name) => setForm({ ...form, name })} disabled={!canManage} required />
              <SelectField
                label="Database type"
                value={form.database_type}
                onChange={(database_type) => setForm({ ...form, database_type: database_type as "sqlserver" })}
                disabled={!canManage}
                options={[["sqlserver", "SQL Server"],["postgresql", "PostgreSQL"],["mysql", "MySQL"],["mariadb", "MariaDB"],["oracle", "Oracle"],["sqlite", "SQLite"]]}
              />
              <TextField label="Host" value={form.host} onChange={(host) => setForm({ ...form, host })} disabled={!canManage} required />
              <TextField
                label="Port"
                type="number"
                value={String(form.port)}
                onChange={(port) => setForm({ ...form, port: Number(port) || 1433 })}
                disabled={!canManage}
                required
              />
              <TextField label="Database" value={form.database_name} onChange={(database_name) => setForm({ ...form, database_name })} disabled={!canManage} required />
              <TextField label="Username" value={form.username} onChange={(username) => setForm({ ...form, username })} disabled={!canManage} required />
              <TextField
                label={selectedConnection ? "Password override" : "Password"}
                type="password"
                value={form.password ?? ""}
                onChange={(password) => setForm({ ...form, password })}
                disabled={!canManage}
                placeholder={selectedConnection ? "Leave blank to keep current password" : ""}
                required={!selectedConnection}
              />
              <TextField label="Default schema" value={form.default_schema} onChange={(default_schema) => setForm({ ...form, default_schema })} disabled={!canManage} required />
              <TextField label="ODBC driver" value={form.driver} onChange={(driver) => setForm({ ...form, driver })} disabled={!canManage} />
              <div className="grid grid-cols-2 gap-3">
                <SelectField
                  label="Encrypt"
                  value={form.encrypt}
                  onChange={(encrypt) => setForm({ ...form, encrypt: encrypt as FormState["encrypt"] })}
                  disabled={!canManage}
                  options={[["yes", "Yes"], ["no", "No"]]}
                />
                <SelectField
                  label="Trust cert"
                  value={form.trust_server_certificate}
                  onChange={(trust_server_certificate) =>
                    setForm({ ...form, trust_server_certificate: trust_server_certificate as FormState["trust_server_certificate"] })
                  }
                  disabled={!canManage}
                  options={[["no", "No"], ["yes", "Yes"]]}
                />
            </div>
              {/* {form.database_type === "sqlserver" && (

              )} */}
            </div>

            <label className="mt-4 block">
              <span className="mb-2 block text-sm font-semibold">Allowed views</span>
              <textarea
                value={allowedViewsText}
                onChange={(event) => setAllowedViewsText(event.target.value)}
                disabled={!canManage}
                rows={5}
                placeholder="dbo.v_SalesSummary&#10;dbo.v_Customers"
                className="w-full resize-y rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 disabled:opacity-60"
              />
              <span className="mt-2 flex items-center gap-2 text-xs text-[rgb(var(--muted))]">
                <EyeOff className="h-3.5 w-3.5" />
                Leave empty to allow every view returned by the read-only database user.
              </span>
            </label>

            <div className="mt-6 flex flex-col-reverse gap-3 border-t border-[rgb(var(--border))] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-[rgb(var(--border))] px-4 text-sm font-semibold text-[rgb(var(--muted-strong))]"
              >
                <X className="h-4 w-4" />
                Clear
              </button>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={handleTestDraft}
                  disabled={!canManage || isSaving || isTestingDraft}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-[rgb(var(--border))] px-4 text-sm font-semibold text-[rgb(var(--muted-strong))] transition hover:-translate-y-0.5 disabled:opacity-50"
                >
                  {isTestingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
                  {selectedConnection ? "Test entered details" : "Test before saving"}
                </button>
                <button
                  type="submit"
                  disabled={!canManage || isSaving || isTestingDraft}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[rgb(var(--primary))] px-5 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                  {selectedConnection ? "Save changes" : "Create connection"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

function toPayload(form: FormState, allowedViewsText: string): DatabaseConnectionPayload {
  return {
    ...form,
    allowed_views: allowedViewsText
      .split(/\r?\n|,/)
      .map((view) => view.trim())
      .filter(Boolean),
  };
}

function removeEmptyPassword(payload: DatabaseConnectionPayload): Partial<DatabaseConnectionPayload> {
  if (payload.password) return payload;
  const { password, ...rest } = payload;
  return rest;
}

function normalizeToggle(value: string): FormState["encrypt"] {
  return value === "no" || value === "false" ? "no" : "yes";
}

function TextField({
  label,
  value,
  onChange,
  type = "text",
  disabled = false,
  required = false,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 disabled:opacity-60"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 disabled:opacity-60"
      >
        {options.map(([optionValue, labelText]) => (
          <option key={optionValue} value={optionValue}>
            {labelText}
          </option>
        ))}
      </select>
    </label>
  );
}

function ConnectionStatus({ status }: { status?: string | null }) {
  if (status === "success") {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />;
  }
  if (status === "failed") {
    return <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />;
  }
  return <Database className="h-4 w-4 shrink-0 text-[rgb(var(--muted))]" />;
}

function StatusPill({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] px-3 text-sm font-semibold text-[rgb(var(--muted-strong))]">
      {icon}
      {label}
    </span>
  );
}

function Alert({ tone, message }: { tone: "success" | "danger" | "neutral"; message: string }) {
  const className =
    tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : tone === "danger"
        ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        : "border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] text-[rgb(var(--muted-strong))]";
  return <div className={`rounded-2xl border px-4 py-3 text-sm ${className}`}>{message}</div>;
}

function ConnectionSkeleton() {
  return (
    <div className="space-y-2">
      {[0, 1, 2].map((item) => (
        <div key={item} className="h-20 animate-pulse rounded-2xl bg-[rgb(var(--surface-soft))]" />
      ))}
    </div>
  );
}
