import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loggedFetch } from "./console";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  client ??= createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    // Every request also shows in the room's console.
    { global: { fetch: loggedFetch } },
  );
  return client;
}

let signingIn: Promise<string> | null = null;

/** Signs in silently, reusing this device's identity. No account, no form. */
export function ensureUser(): Promise<string> {
  signingIn ??= (async () => {
    const { data } = await db().auth.getSession();
    let user = data.session?.user;
    if (!user) {
      const res = await db().auth.signInAnonymously();
      if (res.error) throw res.error;
      user = res.data.user!;
    }
    await db().realtime.setAuth();
    return user.id;
  })().catch((e) => {
    signingIn = null;
    throw e;
  });
  return signingIn;
}

/**
 * Forgets this device's saved guest, so the next ensureUser() signs in as a new one. For a saved
 * identity the server no longer accepts, as after maintenance on the project.
 */
export async function forgetUser() {
  signingIn = null;
  await db().auth.signOut({ scope: "local" }).catch(() => {});
}
