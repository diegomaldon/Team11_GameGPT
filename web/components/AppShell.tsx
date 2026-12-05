"use client";

// The signed-in chrome (TM11-142): one header with the GameGPT wordmark, a centred pill
// for Discover · Library · History · Settings, and the account button showing the user's
// name. Below 390px the pill drops its icons and tightens its padding and text so all four
// fit at 320px (TM11-84).
// It replaces the old sidebar and the mobile top and bottom bars. Below 640px the pill
// moves to its own row under the wordmark and spreads across the screen.

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useMock } from "@/lib/mock/store";
import { useAuth } from "@/lib/auth/session";
import { displayNameFor } from "@/lib/auth/displayName";
import { Avatar, cx } from "./ui";
import { ChevronDown, Compass, Gear, History, Library, LogOut, Sliders } from "./icons";

const NAV = [
  { href: "/", label: "Discover", Icon: Compass },
  { href: "/library", label: "Library", Icon: Library },
  { href: "/history", label: "History", Icon: History }, // TM11-84
  { href: "/settings", label: "Settings", Icon: Sliders },
] as const;

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { state } = useMock();
  const { user, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  // No auth gate here any more: <RequireAuth> in app/(app)/layout.tsx owns that, and this
  // component never renders until it says the session is real.

  // The user's own name, else their email's local part; the mock profile only names
  // fixture runs with no user (lib/auth/displayName.ts, TM11-96).
  const displayName = displayNameFor(user, state.profile.name);
  const email = user?.email ?? state.profile.email;

  async function handleSignOut() {
    await signOut();
    router.replace("/signin");
  }

  return (
    <div className="min-h-dvh">
      {/* TM11-99 (WCAG 2.4.1): the first Tab stop on every page, so keyboard and screen
          reader users can jump past the header and nav straight to the page. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-[var(--accent)] focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-[var(--on-accent)]"
      >
        Skip to main content
      </a>
      {/* One row only from lg: logo, the four tabs and the account menu need about 790px, so
          from sm to md they overflowed by ~40px (the 768px quarantine in docs/E2E.md). Below
          lg the tabs get their own full-width row. */}
      <header className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-8 sm:py-5 lg:flex-nowrap lg:px-12">
        <Link
          href="/"
          className="flex-1 font-display text-[26px] leading-none text-[var(--heading)] lg:basis-0"
        >
          GameGPT
        </Link>

        <nav
          aria-label="Main"
          className="order-3 flex w-full justify-between gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-[5px] lg:order-none lg:w-auto lg:justify-start"
        >
          {NAV.map(({ href, label, Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm transition-colors max-sm:px-1.5 max-sm:text-[13px] lg:flex-none",
                  active
                    ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "font-medium text-[var(--ink-faint)] hover:bg-[var(--raised)] hover:text-[var(--heading)]",
                )}
              >
                <Icon className="h-[18px] w-[18px] max-sm:hidden" />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="flex flex-1 justify-end lg:basis-0">
          <AccountMenu name={displayName} email={email} onSignOut={handleSignOut} />
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1440px] px-4 pb-16 pt-4 outline-none sm:px-8 lg:px-12"
      >
        {children}
      </main>
    </div>
  );
}

/**
 * The account button at the top right: the user's name and initials. It opens a small
 * panel with their email, a Settings link and Sign out. A disclosure, not an ARIA menu:
 * the panel holds an ordinary link and button, so Tab moves through them as usual.
 */
function AccountMenu({
  name,
  email,
  onSignOut,
}: {
  name: string;
  email: string;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  // Close on navigation, on Escape, and on a click anywhere outside the menu.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 items-center gap-3 rounded-full border border-[var(--border)] py-1 pl-4 pr-1 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--raised)] max-[359px]:gap-1 max-[359px]:pl-1"
      >
        {/* Below 360px the name would push the menu onto its own row: only the avatar shows,
            and the name stays the button's accessible name. */}
        <span className="max-w-[14ch] truncate max-[359px]:sr-only">{name}</span>
        <ChevronDown className="h-4 w-4 text-[var(--ink-faint)] max-[359px]:order-last" />
        <Avatar name={name} size={34} />
      </button>

      {open && (
        <div
          id={panelId}
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-64 animate-fade-up rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-lift"
        >
          <div className="px-3 pb-3 pt-2">
            <p className="truncate text-sm font-semibold text-[var(--heading)]">{name}</p>
            <p className="truncate text-xs text-[var(--ink-faint)]">{email}</p>
          </div>
          <Link
            href="/settings"
            className="flex min-h-11 items-center gap-3 rounded-2xl px-3 text-sm text-[var(--ink)] hover:bg-[var(--raised)]"
          >
            <Gear className="h-[18px] w-[18px] text-[var(--ink-faint)]" />
            Account settings
          </Link>
          <button
            type="button"
            onClick={onSignOut}
            className="flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-sm text-[var(--ink)] hover:bg-[var(--raised)]"
          >
            <LogOut className="h-[18px] w-[18px] text-[var(--ink-faint)]" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
