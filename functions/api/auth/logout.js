import {
  clearedSessionCookies,
  hasSameOrigin,
  readSessionCookies,
  revokeSession,
} from "../../_shared/auth.js";

export async function onRequestPost({ request, env }) {
  if (!hasSameOrigin(request)) {
    return new Response("Forespørselen ble avvist.", {
      status: 403,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const { accessToken } = readSessionCookies(request);
  const revoked = await revokeSession(env, accessToken);
  const location = new URL("/login/", request.url);
  location.searchParams.set("signedOut", revoked ? "1" : "local");
  const headers = new Headers({
    "Cache-Control": "no-store",
    Location: location.toString(),
    "Referrer-Policy": "no-referrer",
  });
  for (const cookie of clearedSessionCookies()) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
