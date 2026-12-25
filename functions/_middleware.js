import {
  authenticateRequest,
  hasSameOrigin,
} from "./_shared/auth.js";

const PUBLIC_PATHS = new Set([
  "/login",
  "/login/",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/status",
]);
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isPublicPath(path) {
  return PUBLIC_PATHS.has(path) || path.startsWith("/_astro/");
}

function secureResponse(response, cookies = []) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "same-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function deniedResponse(request, state, cookies) {
  const isApi = new URL(request.url).pathname.startsWith("/api/");
  if (isApi) {
    const status = state === "unavailable" ? 503 : state === "unconfigured" ? 503 : 401;
    const message = state === "unconfigured"
      ? "Privat tilgang er ikke konfigurert."
      : state === "unavailable"
        ? "Innloggingstjenesten er midlertidig utilgjengelig."
        : "Du må logge inn for å åpne denne siden.";
    return secureResponse(Response.json({ error: message }, { status }), cookies);
  }

  const loginUrl = new URL("/login/", request.url);
  if (state === "unconfigured") loginUrl.searchParams.set("error", "setup");
  else if (state === "unavailable") loginUrl.searchParams.set("error", "service");
  else loginUrl.searchParams.set("error", "session");
  return secureResponse(
    new Response(null, { status: 302, headers: { Location: loginUrl.toString() } }),
    cookies,
  );
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (isPublicPath(url.pathname)) {
    const response = await context.next();
    return url.pathname.startsWith("/_astro/") ? response : secureResponse(response);
  }

  const auth = await authenticateRequest(request, context.env);
  if (auth.state !== "owner") {
    return deniedResponse(request, auth.state, auth.cookies);
  }

  context.data ??= {};
  context.data.dashboardAccessToken = auth.accessToken;

  if (url.pathname.startsWith("/api/") && UNSAFE_METHODS.has(request.method) && !hasSameOrigin(request)) {
    return secureResponse(Response.json({ error: "Forespørselen ble avvist." }, { status: 403 }));
  }

  return secureResponse(await context.next(), auth.cookies);
}
