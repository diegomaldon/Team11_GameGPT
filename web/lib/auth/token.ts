// The current access token, readable from outside React.
//
// `lib/auth/session.tsx` is the single source of truth for the session and says
// so explicitly: nothing else should call `supabase.auth.getSession()`, because
// two readers drift apart the moment a token refreshes and the one that missed
// the event starts sending a stale JWT.
//
// `lib/api/client.ts` is not a component and cannot call `useAuth()`, but it
// needs a token to attach so server log lines can name the user (AC-1). This
// module is the bridge: AuthProvider publishes on every session change, the
// fetch client reads. Still one subscriber, still one source of truth.
//
// TM11-131: the API now refuses a token it can't verify. When that happens the
// client asks for a refresh through here, and AuthProvider does it, so the client
// still never touches the Supabase session itself.

let accessToken: string | null = null;

/** Called by AuthProvider on every session change. Do not call elsewhere. */
export function publishAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

type SessionRefresher = () => Promise<string | null>;

let refresher: SessionRefresher | null = null;
let inFlight: Promise<string | null> | null = null;

/** Called by AuthProvider while it's mounted, and with null when it unmounts. */
export function registerSessionRefresher(next: SessionRefresher | null): void {
  refresher = next;
}

/**
 * A fresh access token, or null if there's no session to refresh. Calls that arrive
 * together share one refresh, so a page of parallel 401s refreshes once.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!refresher) return Promise.resolve(null);
  inFlight ??= refresher()
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
