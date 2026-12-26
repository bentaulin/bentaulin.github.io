import {
  getSupabaseConfig,
  hasSameOrigin,
  signInWithPassword,
} from "../../_shared/auth.js";

function redirectToLogin(request, error) {
  const location = new URL("/login/", request.url);
  if (error) location.searchParams.set("error", error);
  return new Response(null, {
    status: 303,
    headers: {
      "Cache-Control": "no-store",
      Location: location.toString(),
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function readLoginForm(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") {
    return null;
  }
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > 16_384 || !request.body) return null;

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 16_384) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const form = new URLSearchParams(new TextDecoder().decode(body));
  return { email: form.get("email"), password: form.get("password") };
}

export async function onRequestPost({ request, env }) {
  if (!hasSameOrigin(request)) {
    return new Response("Forespørselen ble avvist.", {
      status: 403,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const form = await readLoginForm(request);
  if (!form) return redirectToLogin(request, "invalid");
  const { email, password } = form;
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    email.length > 254 ||
    password.length === 0 ||
    password.length > 1024
  ) {
    return redirectToLogin(request, "invalid");
  }

  if (!getSupabaseConfig(env)) return redirectToLogin(request, "setup");
  const result = await signInWithPassword(env, email, password);
  if (result.state === "unconfigured") return redirectToLogin(request, "setup");
  if (result.state === "unavailable") return redirectToLogin(request, "service");
  if (result.state !== "owner") return redirectToLogin(request, "invalid");

  const headers = new Headers({
    "Cache-Control": "no-store",
    Location: new URL("/", request.url).toString(),
    "Referrer-Policy": "no-referrer",
  });
  for (const cookie of result.cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
