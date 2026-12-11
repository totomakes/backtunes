// Runs every hour (scheduled with pg_cron, see README). Removes voice notes and sound files that no dot
// plays any more, through the Storage API so the bytes really go, then forgets their records.
import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const secret = Deno.env.get("SWEEP_SECRET");
  if (!secret || req.headers.get("x-sweep-secret") !== secret) return new Response("Not allowed", { status: 401 });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await db.rpc("orphan_sounds");
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const paths = (data as { path: string }[]).map((r) => r.path);
  if (!paths.length) return Response.json({ removed: 0 });

  const removed = await db.storage.from("voice-clips").remove(paths);
  if (removed.error) return Response.json({ error: removed.error.message }, { status: 500 });
  const forgot = await db.rpc("forget_sounds", { paths });
  return Response.json({ removed: paths.length, records: forgot.data ?? 0 });
});
