import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { LinkedPlatformsProvider } from "@/components/account/LinkedPlatformsProvider";

// Wraps the authenticated pages (Discover, Library, History, Settings) in the auth gate and
// then the app shell. The route group "(app)" keeps URLs clean: /, /library, /history,
// /settings.
//
// The Suspense boundary is required, not stylistic: RequireAuth reads useSearchParams,
// and Next refuses to prerender a page that does so outside one.
//
// LinkedPlatformsProvider (TM11-80) shares the player's linked platforms with the game
// detail panel, which every one of these pages can open.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center text-sm text-[var(--ink-faint)]">
          Loading…
        </div>
      }
    >
      <RequireAuth>
        <LinkedPlatformsProvider>
          <AppShell>{children}</AppShell>
        </LinkedPlatformsProvider>
      </RequireAuth>
    </Suspense>
  );
}
