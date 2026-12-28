import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ROLE_LABELS,
  teamAccountsQuery,
  teamClient,
  teamOwnersQuery,
  type TeamAccount,
  type TeamOwner,
  type TeamRole,
} from "@/lib/team-management";

const selectClass = "rounded-lg border border-border bg-background px-3 py-2 text-sm";

export function TeamRoles({ accounts, userId }: { accounts: TeamAccount[]; userId: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  async function saveRole(event: FormEvent<HTMLFormElement>, account?: TeamAccount) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const role = values.get("role") as TeamRole;
    const email = account ? null : String(values.get("email") ?? "").trim();
    const label = account?.display_name || account?.email || email || "this account";
    if (account?.role === role || busy) return;
    if (
      role === "author" &&
      !window.confirm(
        `Remove team access for ${label}? Their assigned books will become unassigned.`,
      )
    )
      return;
    if (role === "admin" && !window.confirm(`Give ${label} administrator access?`)) return;

    setBusy(account?.user_id ?? "new");
    try {
      const { error } = await teamClient.rpc("set_team_role", {
        p_user_id: account?.user_id ?? null,
        p_email: email,
        p_role: role,
        p_expected_role: account?.role ?? "author",
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      if (!account) form.reset();
      toast.success(role === "author" ? "Team access removed" : "Team role saved");
    } finally {
      await Promise.all([
        queryClient.invalidateQueries(teamAccountsQuery),
        queryClient.invalidateQueries(teamOwnersQuery),
      ]);
      setBusy(null);
    }
  }

  return (
    <section
      className="mt-6 rounded-2xl border border-border bg-card p-5"
      aria-labelledby="team-roles-heading"
    >
      <h2 id="team-roles-heading" className="text-2xl font-medium">
        Team roles
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Add a verified Publish Plug account or change an existing team role.
      </p>
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => void saveRole(event)}
      >
        <div className="min-w-52 flex-1">
          <Label htmlFor="team-account-email">Account email</Label>
          <Input
            id="team-account-email"
            name="email"
            type="email"
            maxLength={254}
            required
            className="mt-1"
            disabled={!!busy}
          />
        </div>
        <div>
          <Label htmlFor="new-team-role">New team role</Label>
          <select
            id="new-team-role"
            className={`mt-1 block ${selectClass}`}
            name="role"
            defaultValue="staff"
            disabled={!!busy}
          >
            <option value="staff">Staff</option>
            <option value="admin">Administrator</option>
          </select>
        </div>
        <Button type="submit" variant="brand" disabled={!!busy}>
          Add team member
        </Button>
      </form>
      <ul className="mt-5 divide-y divide-border">
        {accounts.map((account) => {
          const label = account.display_name || account.email || "Team member";
          return (
            <li
              key={account.user_id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="break-words font-semibold">
                  {label}{" "}
                  {account.user_id === userId && (
                    <span className="text-sm font-normal text-muted-foreground">(you)</span>
                  )}
                </p>
                {account.email && account.display_name && (
                  <p className="break-all text-sm text-muted-foreground">{account.email}</p>
                )}
              </div>
              {account.user_id === userId ? (
                <span className="text-sm">{ROLE_LABELS[account.role]}</span>
              ) : (
                <form
                  key={account.role}
                  className="flex flex-wrap gap-2"
                  onSubmit={(event) => void saveRole(event, account)}
                >
                  <select
                    className={selectClass}
                    name="role"
                    defaultValue={account.role}
                    aria-label={`Role for ${label}`}
                    disabled={!!busy}
                  >
                    <option value="staff">Staff</option>
                    <option value="admin">Administrator</option>
                    <option value="author">Author · remove access</option>
                  </select>
                  <Button
                    type="submit"
                    variant="outline"
                    aria-label={`Save role for ${label}`}
                    disabled={!!busy}
                  >
                    Save role
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function BookTeamOwner({
  bookId,
  title,
  owner,
  accounts,
  unavailable,
}: {
  bookId: string;
  title: string;
  owner: TeamOwner | undefined;
  accounts?: TeamAccount[] | undefined;
  unavailable: boolean;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const userId = String(new FormData(event.currentTarget).get("owner") ?? "") || null;
    if (userId === (owner?.user_id ?? null)) return;
    setBusy(true);
    try {
      const { error } = await teamClient.rpc("assign_book_team_owner", {
        p_project_id: bookId,
        p_user_id: userId,
        p_expected_owner: owner?.user_id ?? null,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(userId ? "Book owner assigned" : "Book owner cleared");
    } finally {
      await queryClient.invalidateQueries(teamOwnersQuery);
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p className="text-sm">
        <span className="text-muted-foreground">Team owner </span>
        <strong>{unavailable ? "Unavailable" : owner?.display_name || "Unassigned"}</strong>
      </p>
      {accounts && !unavailable && (
        <form
          key={owner?.user_id ?? "unassigned"}
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => void assign(event)}
        >
          <select
            name="owner"
            className={selectClass}
            defaultValue={owner?.user_id ?? ""}
            aria-label={`Assign team owner for ${title}`}
            disabled={busy}
          >
            <option value="">Unassigned</option>
            {accounts.map((account) => (
              <option key={account.user_id} value={account.user_id}>
                {account.display_name || account.email || "Team member"} ·{" "}
                {ROLE_LABELS[account.role]}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            type="submit"
            disabled={busy}
            aria-label={`Save owner for ${title}`}
          >
            Save owner
          </Button>
        </form>
      )}
    </div>
  );
}
