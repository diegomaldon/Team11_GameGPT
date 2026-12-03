"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMock } from "@/lib/mock/store";
import { useAuth } from "@/lib/auth/session";
import { displayNameFor } from "@/lib/auth/displayName";
import { supabase } from "@/lib/supabase";
import {
  confirmationMatches,
  deleteMyAccount,
  DELETE_CONFIRMATION,
} from "@/lib/account/delete";
import { LinkedAccountsCard } from "@/components/account/LinkedAccountsCard";
import {
  Avatar,
  Button,
  Card,
  Field,
  Modal,
  PageHeader,
  TextInput,
  Toggle,
  cx,
} from "@/components/ui";
import { Check, LogOut } from "@/components/icons";

export default function SettingsPage() {
  const { state } = useMock();
  // The session is real even when NEXT_PUBLIC_USE_FIXTURES is on — only the game data
  // is canned. Reading the email off the mock profile put a fake address in the footer
  // while the sidebar showed the real one, on the same screen.
  const { user } = useAuth();
  return (
    <>
      <PageHeader title="Settings" subtitle="Manage your profile, linked platforms, and preferences." />
      <div className="flex flex-col gap-5">
        <ProfileCard />
        <LinkedAccountsCard />
        <PreferencesCard />
        <DangerCard />
      </div>
      <p className="mt-6 text-center text-xs text-[var(--ink-faint)]">
        Signed in as {user?.email ?? state.profile.email}
      </p>
    </>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="p-6 sm:p-8">
      <div className="mb-4">
        <h2 className="font-display text-[28px] leading-tight">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-[var(--ink-faint)]">{description}</p>
        )}
      </div>
      {children}
    </Card>
  );
}

// The signed-in user's own name and email, as in the header (TM11-96 bug bash, B14).
// Saving writes display_name to the Supabase user, and the session hook picks up the
// USER_UPDATED event, so the header and this card change together.
function ProfileCard() {
  const { state } = useMock();
  const { user } = useAuth();
  const current = displayNameFor(user, state.profile.name);
  const email = user?.email ?? state.profile.email;
  const [name, setName] = useState(current);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = name.trim() !== current;

  async function save() {
    if (!dirty || !name.trim()) return;
    setSaving(true);
    setError(null);
    const { error: failed } = await supabase.auth.updateUser({
      data: { display_name: name.trim() },
    });
    setSaving(false);
    if (failed) {
      setError("Couldn't save your name. Try again.");
      return;
    }
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2000);
  }

  return (
    <SectionCard title="Profile">
      <div className="flex items-center gap-4">
        <Avatar name={current} size={56} />
        <div>
          <p className="font-display text-2xl">{current}</p>
          <p className="text-sm text-[var(--ink-faint)]">{email}</p>
        </div>
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="Display name" htmlFor="name">
          <TextInput id="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="email" hint="Managed by your sign-in provider">
          <TextInput id="email" value={email} disabled />
        </Field>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button size="sm" onClick={save} loading={saving} disabled={!dirty}>
          Save changes
        </Button>
        {saved && (
          <span className="inline-flex items-center gap-1 text-[13px] font-medium text-emerald-700">
            <Check className="h-4 w-4" /> Saved
          </span>
        )}
        {error && (
          <span role="alert" className="text-[13px] font-medium text-rose-700">
            {error}
          </span>
        )}
      </div>
    </SectionCard>
  );
}

function PreferencesCard() {
  const { state, updatePrefs } = useMock();
  const rows: { key: keyof typeof state.prefs; label: string; desc: string }[] = [
    { key: "autoSync", label: "Auto-sync libraries", desc: "Refresh owned games from linked platforms daily." },
    { key: "emailUpdates", label: "Email updates", desc: "New features and occasional recommendations." },
    { key: "matureContent", label: "Show mature content", desc: "Include 18+ titles in recommendations." },
  ];
  return (
    <SectionCard title="Preferences">
      <ul className="flex flex-col divide-y divide-[var(--border)]">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
            <div>
              <p className="text-sm font-medium">{r.label}</p>
              <p className="text-xs text-[var(--ink-faint)]">{r.desc}</p>
            </div>
            <Toggle
              checked={state.prefs[r.key]}
              onChange={(v) => updatePrefs({ [r.key]: v })}
              label={r.label}
            />
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

function DangerCard() {
  const { signOut } = useAuth();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canDelete = confirmationMatches(typed) && !busy;

  function closeModal() {
    if (busy) return;
    setConfirm(false);
    setTyped("");
    setError(null);
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);

    const result = await deleteMyAccount();

    if (result.status === "deleted") {
      // The account is gone; this only clears the now-orphaned local session.
      // Failing here must not leave the user staring at an app backed by
      // nothing, so the redirect happens either way.
      await signOut().catch(() => {});
      router.replace("/signin");
      return;
    }

    if (result.status === "unauthenticated") {
      router.replace("/signin");
      return;
    }

    setError(result.message);
    setBusy(false);
  }

  return (
    <Card className={cx("p-6 sm:p-8")}>
      <h2 className="font-display text-[28px] leading-tight">Account</h2>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Sign out</p>
          <p className="text-xs text-[var(--ink-faint)]">End your session on this device.</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            await signOut();
            router.replace("/signin");
          }}
        >
          <LogOut className="h-4 w-4" /> Sign out
        </Button>
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-rose-600">Delete account</p>
          <p className="text-xs text-[var(--ink-faint)]">
            Permanently remove your data. This can&apos;t be undone.
          </p>
        </div>
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
          Delete account
        </Button>
      </div>

      <Modal
        open={confirm}
        onClose={closeModal}
        title="Delete account?"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={closeModal} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleDelete}
              loading={busy}
              disabled={!canDelete}
            >
              Delete everything
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-[var(--ink-soft)]">
            This permanently removes your profile, linked platform accounts, game
            library, search history, recommendations and feedback. It cannot be
            undone and there is no recovery.
          </p>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">
              {error}
            </p>
          )}

          {/* A second click is not a decision. Typing the word is. */}
          <Field label={`Type ${DELETE_CONFIRMATION} to confirm`} htmlFor="delete-confirm">
            <TextInput
              id="delete-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              placeholder={DELETE_CONFIRMATION}
              disabled={busy}
            />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}
