"use client";

// The platforms the signed-in player has linked, for the detail panel's store rows
// (TM11-80, REQ008). LinkedPlatformsProvider fills it in the signed-in layout.
//
// Kept apart from the provider, which reads platform_accounts through supabase-js, so a
// component can read it without pulling in the database client. With no provider (a test,
// or before the accounts load) nothing is linked, so no row offers a purchase by mistake.

import { createContext, useContext } from "react";

/** Lowercase platforms, e.g. ["steam", "epic"]. */
export const LinkedPlatformsContext = createContext<readonly string[]>([]);

export function useLinkedPlatforms(): readonly string[] {
  return useContext(LinkedPlatformsContext);
}
