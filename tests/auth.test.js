import assert from "node:assert/strict";
import test from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { onRequestGet as getAuthStatus } from "../functions/api/auth/status.js";
import { onRequestPost as login } from "../functions/api/auth/login.js";

const env = {
  SUPABASE_URL: "https://project.example.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key",
  DASHBOARD_OWNER_EMAIL: "owner@example.test",
};

const ownerUser = {
  email: "owner@example.test",
  app_metadata: { dashboard_owner: true },
};

function context(url, { method = "GET", headers = {}, body } = {}, bindings = env) {
  return {
    request: new Request(url, { method, headers, body }),
    env: bindings,
    data: {},
    next: async () => new Response("private dashboard", {
      headers: { "Cache-Control": "public, max-age=3600" },
    }),
  };
}

async function withFetch(mock, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function sessionResponse(user = ownerUser) {
  return Response.json({
    access_token: "access-token-test",
    refresh_token: "refresh-token-test",
    expires_in: 3600,
    user,
  });
}

test("private page and data API reject requests without an owner session", async () => {
  const page = await middleware(context("https://dashboard.example/"));
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("Location"), "https://dashboard.example/login/?error=session");
  assert.equal(page.headers.get("Cache-Control"), "private, no-store, max-age=0");

  const api = await middleware(context("https://dashboard.example/api/weather"));
  assert.equal(api.status, 401);
  assert.match((await api.json()).error, /logge inn/);
});

test("site stays closed when Supabase configuration is missing", async () => {
  const response = await middleware(context("https://dashboard.example/", {}, {}));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "https://dashboard.example/login/?error=setup");

  const status = await getAuthStatus({ env: {} });
  assert.deepEqual(await status.json(), { configured: false });
});

test("owner session is checked with Supabase and private responses are not cacheable", async () => {
  await withFetch(async (input, options) => {
    assert.equal(new URL(input).pathname, "/auth/v1/user");
    assert.equal(options.headers.get("apikey"), "test-anon-key");
    assert.equal(options.headers.get("Authorization"), "Bearer access-token-test");
    return Response.json(ownerUser);
  }, async () => {
    const requestContext = context(
      "https://dashboard.example/",
      { headers: { Cookie: "__Host-dashboard-access=access-token-test" } },
    );
    const response = await middleware(requestContext);
    assert.equal(response.status, 200);
    assert.equal(requestContext.data.dashboardAccessToken, "access-token-test");
    assert.equal(await response.text(), "private dashboard");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  });
});

test("a non-owner or an account without the admin-only owner claim is denied", async () => {
  await withFetch(async () => Response.json({
    email: "other@example.test",
    app_metadata: { dashboard_owner: true },
  }), async () => {
    const response = await middleware(context("https://dashboard.example/", {
      headers: { Cookie: "__Host-dashboard-access=access-token-test" },
    }));
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"), "https://dashboard.example/login/?error=session");
    assert.equal(response.headers.getSetCookie().length, 2);
  });

  await withFetch(async () => Response.json({
    email: "owner@example.test",
    app_metadata: {},
  }), async () => {
    const response = await middleware(context("https://dashboard.example/", {
      headers: { Cookie: "__Host-dashboard-access=access-token-test" },
    }));
    assert.equal(response.status, 302);
    assert.equal(response.headers.getSetCookie().length, 2);
  });
});

test("login allows only the configured owner and issues secure HttpOnly cookies", async () => {
  await withFetch(async (input, options) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/auth/v1/token");
    assert.equal(url.searchParams.get("grant_type"), "password");
    assert.equal(options.headers.get("apikey"), "test-anon-key");
    assert.deepEqual(JSON.parse(options.body), {
      email: "owner@example.test",
      password: "example-password",
    });
    return sessionResponse();
  }, async () => {
    const request = context("https://dashboard.example/api/auth/login", {
      method: "POST",
      headers: { Origin: "https://dashboard.example" },
      body: new URLSearchParams({
        email: "OWNER@example.test",
        password: "example-password",
      }),
    });
    const response = await login(request);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("Location"), "https://dashboard.example/");
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every((cookie) => /HttpOnly/.test(cookie) && /Secure/.test(cookie) && /SameSite=Lax/.test(cookie)));
    assert.ok(cookies.every((cookie) => !/Domain=/i.test(cookie)));
  });
});

test("cross-origin login attempts are rejected before reaching Supabase", async () => {
  await withFetch(async () => {
    throw new Error("Supabase must not be called for a cross-origin form");
  }, async () => {
    const request = context("https://dashboard.example/api/auth/login", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
      body: new URLSearchParams({ email: "owner@example.test", password: "guess" }),
    });
    const response = await login(request);
    assert.equal(response.status, 403);
  });
});

test("expired access token is refreshed and rotated cookies are returned", async () => {
  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return new Response("", { status: 401 });
    if (url.pathname === "/auth/v1/token") {
      assert.equal(url.searchParams.get("grant_type"), "refresh_token");
      return Response.json({
        access_token: "rotated-access",
        refresh_token: "rotated-refresh",
        expires_in: 1800,
        user: ownerUser,
      });
    }
    throw new Error(`Unexpected Supabase route ${url.pathname}`);
  }, async () => {
    const requestContext = context("https://dashboard.example/", {
      headers: {
        Cookie: "__Host-dashboard-access=expired; __Host-dashboard-refresh=refresh-token-test",
      },
    });
    const response = await middleware(requestContext);
    assert.equal(response.status, 200);
    assert.equal(requestContext.data.dashboardAccessToken, "rotated-access");
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.some((cookie) => cookie.includes("rotated-access")));
    assert.ok(cookies.some((cookie) => cookie.includes("rotated-refresh")));
  });
});
