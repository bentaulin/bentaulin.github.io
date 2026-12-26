const ACCESS_COOKIE = "__Host-dashboard-access";
const REFRESH_COOKIE = "__Host-dashboard-refresh";
const ACCESS_MAX_AGE = 60 * 60;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

export function getSupabaseConfig(env) {
  const urlValue = env.SUPABASE_URL?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim();
  const ownerEmail = env.DASHBOARD_OWNER_EMAIL?.trim().toLowerCase();
  if (!urlValue || !anonKey || !ownerEmail) return null;

  let url;
  try {
    url = new URL(urlValue);
  } catch {
    return null;
  }
  const localHost = ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(localHost && url.protocol === "http:")) || url.username || url.password) {
    return null;
  }

  return { baseUrl: url.origin, anonKey, ownerEmail };
}

export function isDashboardOwner(user, ownerEmail) {
  return (
    typeof user?.email === "string" &&
    user.email.trim().toLowerCase() === ownerEmail &&
    user.app_metadata?.dashboard_owner === true
  );
}

export function hasSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function readSessionCookies(request) {
  const values = new Map();
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      values.set(name, decodeURIComponent(value));
    } catch {
      values.set(name, "");
    }
  }
  return {
    accessToken: values.get(ACCESS_COOKIE) ?? "",
    refreshToken: values.get(REFRESH_COOKIE) ?? "",
  };
}

function sessionCookies(session) {
  const accessMaxAge = Math.max(60, Math.min(Number(session.expires_in) || ACCESS_MAX_AGE, ACCESS_MAX_AGE));
  return [
    `${ACCESS_COOKIE}=${encodeURIComponent(session.access_token)}; Path=/; Max-Age=${accessMaxAge}; HttpOnly; Secure; SameSite=Lax`,
    `${REFRESH_COOKIE}=${encodeURIComponent(session.refresh_token)}; Path=/; Max-Age=${REFRESH_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
  ];
}

export function clearedSessionCookies() {
  return [
    `${ACCESS_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${REFRESH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  ];
}

function authUrl(config, path, query = {}) {
  const url = new URL(`/auth/v1/${path}`, config.baseUrl);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url;
}

function authHeaders(config, accessToken) {
  const headers = new Headers({
    Accept: "application/json",
    apikey: config.anonKey,
  });
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  return headers;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function hasSessionTokens(session) {
  return (
    typeof session?.access_token === "string" &&
    session.access_token.length > 0 &&
    typeof session?.refresh_token === "string" &&
    session.refresh_token.length > 0
  );
}

async function verifyAccessToken(config, accessToken) {
  try {
    const response = await fetch(authUrl(config, "user"), {
      headers: authHeaders(config, accessToken),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401) return { state: "expired" };
    if (!response.ok) return { state: "unavailable" };
    const user = await readJson(response);
    if (!user) return { state: "unavailable" };
    return isDashboardOwner(user, config.ownerEmail)
      ? { state: "owner" }
      : { state: "denied" };
  } catch {
    return { state: "unavailable" };
  }
}

async function refreshSession(config, refreshToken) {
  try {
    const response = await fetch(authUrl(config, "token", { grant_type: "refresh_token" }), {
      method: "POST",
      headers: new Headers({
        ...Object.fromEntries(authHeaders(config)),
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 400 || response.status === 401) return { state: "expired" };
    if (!response.ok) return { state: "unavailable" };
    const session = await readJson(response);
    if (!hasSessionTokens(session) || !session.user) return { state: "unavailable" };
    return isDashboardOwner(session.user, config.ownerEmail)
      ? {
          state: "owner",
          cookies: sessionCookies(session),
          accessToken: session.access_token,
        }
      : { state: "denied" };
  } catch {
    return { state: "unavailable" };
  }
}

export async function authenticateRequest(request, env) {
  const config = getSupabaseConfig(env);
  if (!config) return { state: "unconfigured", cookies: [] };

  const { accessToken, refreshToken } = readSessionCookies(request);
  if (accessToken) {
    const verification = await verifyAccessToken(config, accessToken);
    if (verification.state === "owner") {
      return { state: "owner", cookies: [], accessToken };
    }
    if (verification.state === "denied") {
      return { state: "denied", cookies: clearedSessionCookies() };
    }
    if (verification.state === "unavailable") return { state: "unavailable", cookies: [] };
  }

  if (refreshToken) {
    const refreshed = await refreshSession(config, refreshToken);
    if (refreshed.state === "owner") return refreshed;
    if (refreshed.state === "unavailable") return { ...refreshed, cookies: [] };
    return { state: "denied", cookies: clearedSessionCookies() };
  }

  return { state: "missing", cookies: clearedSessionCookies() };
}

export async function signInWithPassword(env, email, password) {
  const config = getSupabaseConfig(env);
  if (!config) return { state: "unconfigured" };
  if (email.trim().toLowerCase() !== config.ownerEmail) return { state: "denied" };

  try {
    const response = await fetch(authUrl(config, "token", { grant_type: "password" }), {
      method: "POST",
      headers: new Headers({
        ...Object.fromEntries(authHeaders(config)),
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({ email: config.ownerEmail, password }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429 || response.status >= 500) return { state: "unavailable" };
    if (!response.ok) return { state: "denied" };
    const session = await readJson(response);
    if (!hasSessionTokens(session) || !isDashboardOwner(session.user, config.ownerEmail)) {
      return { state: "denied" };
    }
    return {
      state: "owner",
      cookies: sessionCookies(session),
      accessToken: session.access_token,
    }
  } catch {
    return { state: "unavailable" };
  }
}

export async function revokeSession(env, accessToken) {
  const config = getSupabaseConfig(env);
  if (!config || !accessToken) return false;
  try {
    const response = await fetch(authUrl(config, "logout"), {
      method: "POST",
      headers: authHeaders(config, accessToken),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
