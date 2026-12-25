import { getSupabaseConfig } from "../../_shared/auth.js";

export async function onRequestGet({ env }) {
  return Response.json(
    { configured: Boolean(getSupabaseConfig(env)) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
