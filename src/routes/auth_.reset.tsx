import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth_/reset")({
  head: () => ({ meta: [{ title: "Reset password — Publish Plug" }] }),
  component: PasswordReset,
});

type Recovery =
  | { step: "request" | "checking" | "sent" | "expired" }
  | { step: "change"; userId: string };

const titles: Record<Recovery["step"], string> = {
  request: "Reset your password",
  checking: "Checking your reset link",
  sent: "Check your inbox",
  expired: "Request a new reset link",
  change: "Set a new password",
};

function PasswordReset() {
  const navigate = useNavigate();
  const [recovery, setRecovery] = useState<Recovery>({ step: "request" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const { step } = recovery;

  useEffect(() => {
    const url = new URL(window.location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const callback = fragment.get("type") === "recovery" || url.searchParams.has("code");
    const callbackError = [fragment, url.searchParams].some((params) =>
      params.has("error") || params.has("error_code"),
    );

    if (callbackError) setRecovery({ step: "expired" });
    else if (callback) setRecovery({ step: "checking" });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        setRecovery({ step: "change", userId: session.user.id });
      } else if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        setRecovery((current) => current.step === "change" && current.userId !== session?.user.id
          ? { step: "expired" }
          : current);
      }
    });

    let active = true;
    let timer: number | undefined;
    if (callback && !callbackError) {
      const finish = () => {
        if (!active) return;
        // Supabase dispatches PASSWORD_RECOVERY on the next tick after parsing the callback.
        timer = window.setTimeout(() => {
          setRecovery((current) => current.step === "checking" ? { step: "expired" } : current);
        }, 0);
      };
      void supabase.auth.getSession().then(finish, finish);
    }

    return () => {
      active = false;
      window.clearTimeout(timer);
      subscription.unsubscribe();
    };
  }, []);

  async function requestLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + "/auth/reset",
      });
      if (error) throw error;
      setRecovery({ step: "sent" });
    } catch {
      toast.error("Couldn’t request a reset link. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (recovery.step !== "change") return;
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user.id !== recovery.userId) {
        setRecovery({ step: "expired" });
        return;
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success("Password updated");
      await navigate({ to: "/dashboard", replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t update your password. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background px-6 py-8 sm:px-12">
      <Logo />
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 py-12">
        <h1 className="text-4xl font-medium">{titles[step]}</h1>
        {step === "checking" && <p role="status" className="text-muted-foreground">Verifying your link…</p>}
        {step === "sent" && (
          <p role="status" className="text-muted-foreground">
            If a Publish Plug account uses that email address, you’ll receive a link to set a new password.
          </p>
        )}
        {(step === "request" || step === "expired") && (
          <form onSubmit={requestLink} className="space-y-4">
            {step === "expired" && (
              <p role="alert" className="text-sm text-destructive">This reset link expired or is invalid.</p>
            )}
            <p className="text-sm text-muted-foreground">Enter the email address you use to sign in.</p>
            <div className="space-y-1.5">
              <Label htmlFor="reset-email">Email</Label>
              <Input id="reset-email" type="email" autoComplete="email" value={email}
                onChange={(event) => setEmail(event.target.value)} required />
            </div>
            <Button type="submit" variant="brand" className="w-full" disabled={busy}>
              {busy ? "Requesting link…" : "Send reset link"}
            </Button>
          </form>
        )}
        {step === "change" && (
          <form onSubmit={savePassword} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <PasswordInput id="new-password" autoComplete="new-password" value={password} minLength={6}
                onChange={(event) => setPassword(event.target.value)} required />
            </div>
            <Button type="submit" variant="brand" className="w-full" disabled={busy}>
              {busy ? "Saving password…" : "Save new password"}
            </Button>
          </form>
        )}
        <Link to="/auth" className="text-sm font-medium text-brand-deep hover:underline">Back to sign in</Link>
      </main>
    </div>
  );
}
