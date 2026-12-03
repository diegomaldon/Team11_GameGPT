// The name the header shows for the signed-in user (TM11-142, fixed in the TM11-96 bug bash).
//
// Same coalesce order as handle_new_user() in migration 20260922120000: our registration
// form sends display_name, Google sends full_name and name. The display name is optional
// at sign-up, so a user who skipped it has none of the three. They used to fall through to
// the mock profile, and the header showed "Alex Rivera" next to their real email. Now the
// part of their email before the @ stands in, which is theirs and still reads as a name.

type UserLike = { email?: string | null; user_metadata?: unknown } | null | undefined;

// user_metadata is provider-supplied JSON, so every field is unknown until checked.
// Blank strings count as absent: an empty full_name should fall through, not render.
function pickName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** The user's own name, else their email's local part, else `fallback`. */
export function displayNameFor(user: UserLike, fallback: string): string {
  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const local = pickName(user?.email?.split("@")[0]);
  return (
    pickName(meta.display_name) ??
    pickName(meta.full_name) ??
    pickName(meta.name) ??
    local ??
    fallback
  );
}
