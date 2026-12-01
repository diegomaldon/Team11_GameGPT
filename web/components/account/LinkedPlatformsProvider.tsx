"use client";

// Loads the signed-in player's linked platforms once for the signed-in pages and shares
// them through LinkedPlatformsContext (TM11-80, REQ008). The detail panel uses them to
// choose between "Buy on" (linked) and "View on" (not linked).
//
// They're read again after each page change, so a platform linked in Settings shows up
// on Discover without a reload. While loading, or if the read fails, nothing counts as
// linked, which only makes a row more neutral.

import { useEffect, useMemo, useRef } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth/session";
import { useLinkedAccounts } from "@/lib/account/useLinkedAccounts";
import { LinkedPlatformsContext } from "@/lib/account/linkedPlatformsContext";

export function LinkedPlatformsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { state, reload } = useLinkedAccounts(user?.id ?? null);
  const pathname = usePathname();
  const lastPath = useRef(pathname);

  useEffect(() => {
    // useLinkedAccounts loads on its own for the first page; only later pages reload.
    if (pathname !== lastPath.current) {
      lastPath.current = pathname;
      reload();
    }
  }, [pathname, reload]);

  const linked = useMemo(
    () =>
      state.status === "ready"
        ? state.accounts.filter((a) => a.connected).map((a) => a.platform)
        : [],
    [state],
  );

  return (
    <LinkedPlatformsContext.Provider value={linked}>{children}</LinkedPlatformsContext.Provider>
  );
}
