import { Check, Copy, Loader2, MailPlus, Shield, Trash2, UserCog, X } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  createOrganizationInvitation,
  listOrganizationInvitations,
  listOrganizationMembers,
  removeOrganizationMember,
  revokeOrganizationInvitation,
  updateOrganizationMemberRole,
} from "../lib/api";
import type { AuthUser, OrganizationInvitation, OrganizationMember, OrganizationRole } from "../types/chat";

interface OrganizationAdminDashboardProps {
  token: string;
  user: AuthUser;
}

export function OrganizationAdminDashboard({ token, user }: OrganizationAdminDashboardProps) {
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitation[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrganizationRole>("member");
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [isLoading, setIsLoading] = useState(true);
  const [isInviting, setIsInviting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [latestInviteUrl, setLatestInviteUrl] = useState("");

  const isOwner = user.organization_role === "owner";
  const pendingInvitations = useMemo(
    () => invitations.filter((invitation) => invitation.status === "pending"),
    [invitations],
  );

  useEffect(() => {
    refresh();
  }, [token]);

  async function refresh() {
    setIsLoading(true);
    setError("");
    try {
      const [membersResponse, invitationsResponse] = await Promise.all([
        listOrganizationMembers(token),
        listOrganizationInvitations(token),
      ]);
      setMembers(membersResponse.members);
      setInvitations(invitationsResponse.invitations);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not load organization administration.");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsInviting(true);
    setError("");
    setNotice("");
    setLatestInviteUrl("");
    try {
      const response = await createOrganizationInvitation(token, {
        email,
        role,
        expires_in_days: expiresInDays,
      });
      setEmail("");
      setRole("member");
      setExpiresInDays(7);
      setNotice("Invitation created.");
      if (response.invitation.accept_path) {
        setLatestInviteUrl(`${window.location.origin}${response.invitation.accept_path}`);
      }
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not create invitation.");
    } finally {
      setIsInviting(false);
    }
  }

  async function handleRoleChange(member: OrganizationMember, nextRole: OrganizationRole) {
    setBusyId(member.id);
    setError("");
    setNotice("");
    try {
      await updateOrganizationMemberRole(token, member.id, nextRole);
      setNotice("Member role updated.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update member role.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemove(member: OrganizationMember) {
    const confirmed = window.confirm(`Remove ${member.email} from this organization?`);
    if (!confirmed) return;
    setBusyId(member.id);
    setError("");
    setNotice("");
    try {
      await removeOrganizationMember(token, member.id);
      setNotice("Member removed.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not remove member.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(invitation: OrganizationInvitation) {
    setBusyId(invitation.id);
    setError("");
    setNotice("");
    try {
      await revokeOrganizationInvitation(token, invitation.id);
      setNotice("Invitation revoked.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not revoke invitation.");
    } finally {
      setBusyId(null);
    }
  }

  async function copyInviteUrl() {
    if (!latestInviteUrl) return;
    await navigator.clipboard.writeText(latestInviteUrl);
    setNotice("Invitation link copied.");
  }

  return (
    <section className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
        <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[rgb(var(--muted))]">Admin</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight">Organization Members</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[rgb(var(--muted-strong))]">
            Invite teammates, assign roles, revoke pending invitations, and keep at least one owner on the workspace.
          </p>
        </div>

        {error && <Alert tone="danger" message={error} />}
        {notice && <Alert tone="success" message={notice} />}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">Members</h3>
                <p className="mt-1 text-sm text-[rgb(var(--muted))]">{members.length} active users</p>
              </div>
              {isLoading && <Loader2 className="h-5 w-5 animate-spin text-[rgb(var(--muted))]" />}
            </div>

            <div className="overflow-hidden rounded-2xl border border-[rgb(var(--border))]">
              <div className="hidden grid-cols-[1fr_10rem_9rem] bg-[rgb(var(--surface-soft))] px-4 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[rgb(var(--muted))] md:grid">
                <span>User</span>
                <span>Role</span>
                <span>Actions</span>
              </div>
              <div className="divide-y divide-[rgb(var(--border))]">
                {members.map((member) => (
                  <div key={member.id} className="grid gap-3 px-4 py-4 md:grid-cols-[1fr_10rem_9rem] md:items-center">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <UserCog className="h-4 w-4 text-[rgb(var(--muted))]" />
                        <strong className="truncate text-sm">{member.full_name || member.email}</strong>
                      </div>
                      <p className="mt-1 truncate text-xs text-[rgb(var(--muted))]">{member.email}</p>
                    </div>
                    <select
                      value={member.role}
                      disabled={!isOwner || busyId === member.id}
                      onChange={(event) => handleRoleChange(member, event.target.value as OrganizationRole)}
                      className="h-10 rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-3 text-sm outline-none disabled:opacity-60"
                    >
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemove(member)}
                      disabled={!isOwner || busyId === member.id || member.user_id === user.id}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-2xl border border-red-200 px-3 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950"
                    >
                      {busyId === member.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      Remove
                    </button>
                  </div>
                ))}
                {!members.length && (
                  <div className="p-6 text-center text-sm text-[rgb(var(--muted))]">No members found.</div>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-6">
            <form onSubmit={handleInvite} className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
              <div className="mb-4 flex items-center gap-2">
                <MailPlus className="h-5 w-5 text-[rgb(var(--primary))]" />
                <h3 className="text-lg font-semibold">Invite User</h3>
              </div>
              <label className="block">
                <span className="mb-2 block text-sm font-semibold">Email</span>
                <input
                  type="email"
                  value={email}
                  required
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10"
                />
              </label>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Role</span>
                  <select
                    value={role}
                    onChange={(event) => setRole(event.target.value as OrganizationRole)}
                    className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-3 text-sm outline-none"
                  >
                    {isOwner && <option value="owner">Owner</option>}
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Expires</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={expiresInDays}
                    onChange={(event) => setExpiresInDays(Number(event.target.value) || 7)}
                    className="h-11 w-full rounded-2xl border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] px-4 text-sm outline-none"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={isInviting}
                className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[rgb(var(--primary))] px-4 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 disabled:opacity-60"
              >
                {isInviting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailPlus className="h-4 w-4" />}
                Create invitation
              </button>
              {latestInviteUrl && (
                <button
                  type="button"
                  onClick={copyInviteUrl}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-[rgb(var(--border))] px-4 py-3 text-sm font-semibold"
                >
                  <Copy className="h-4 w-4" />
                  Copy latest invite link
                </button>
              )}
            </form>

            <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-semibold">Pending Invitations</h3>
                <span className="rounded-xl border border-[rgb(var(--border))] px-2 py-1 text-xs font-semibold text-[rgb(var(--muted))]">
                  {pendingInvitations.length}
                </span>
              </div>
              <div className="space-y-3">
                {pendingInvitations.map((invitation) => (
                  <div key={invitation.id} className="rounded-2xl border border-[rgb(var(--border))] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <strong className="block truncate text-sm">{invitation.email}</strong>
                        <p className="mt-1 text-xs text-[rgb(var(--muted))]">
                          {invitation.role} · expires {formatDate(invitation.expires_at)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRevoke(invitation)}
                        disabled={busyId === invitation.id}
                        className="grid h-9 w-9 place-items-center rounded-2xl border border-red-200 text-red-600 disabled:opacity-50 dark:border-red-900"
                        aria-label="Revoke invitation"
                      >
                        {busyId === invitation.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                ))}
                {!pendingInvitations.length && (
                  <div className="rounded-2xl border border-dashed border-[rgb(var(--border))] p-5 text-center text-sm text-[rgb(var(--muted))]">
                    No pending invitations.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] p-5 text-sm leading-6 text-[rgb(var(--muted-strong))]">
              <div className="mb-2 flex items-center gap-2 font-semibold text-[rgb(var(--foreground))]">
                <Shield className="h-4 w-4" />
                Role rules
              </div>
              <p>Owners can change roles and remove members. Admins can invite and view members. Members can use chat and settings.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Alert({ tone, message }: { tone: "success" | "danger"; message: string }) {
  const className =
    tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200";
  return (
    <div className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${className}`}>
      {tone === "success" ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
      {message}
    </div>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}
