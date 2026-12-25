import assert from "node:assert/strict";
import test from "node:test";
import {
  onRequestDelete,
  onRequestGet,
  onRequestPatch,
  onRequestPost,
} from "../functions/api/dashboard-data.js";

const env = {
  SUPABASE_URL: "https://project.example.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key",
  DASHBOARD_OWNER_EMAIL: "owner@example.test",
};

function context(method, body, data = { dashboardAccessToken: "owner-access-token" }) {
  return {
    request: new Request("https://dashboard.example/api/dashboard-data", {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
    data,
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

test("dashboard data is fetched through the owner JWT with an explicit table allowlist", async () => {
  await withFetch(async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://project.example.supabase.co");
    assert.match(url.pathname, /^\/rest\/v1\/(wealth_entries|hikes|goals|tasks|countdowns|dashboard_links)$/);
    assert.equal(options.headers.get("apikey"), "test-anon-key");
    assert.equal(options.headers.get("Authorization"), "Bearer owner-access-token");
    assert.ok(!url.searchParams.get("select").includes("owner_id"));
    return Response.json([]);
  }, async () => {
    const response = await onRequestGet(context("GET"));
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(await response.json()).sort(), [
      "countdowns",
      "dashboard_links",
      "goals",
      "hikes",
      "tasks",
      "wealth_entries",
    ]);
  });
});

test("wealth entries are validated and server-controlled ownership fields are discarded", async () => {
  await withFetch(async (input, options) => {
    assert.equal(new URL(input).pathname, "/rest/v1/wealth_entries");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.get("Prefer"), "return=representation");
    assert.deepEqual(JSON.parse(options.body), {
      entry_date: "2026-12-25",
      category: "Fond",
      amount: 1250.57,
    });
    return Response.json([{ id: "generated-id", ...JSON.parse(options.body) }]);
  }, async () => {
    const response = await onRequestPost(context("POST", {
      type: "wealth_entries",
      record: {
        entry_date: "2026-12-25",
        category: " Fond ",
        amount: 1250.567,
        owner_id: "attacker-controlled",
      },
    }));
    assert.equal(response.status, 201);
    assert.equal((await response.json()).record.id, "generated-id");
  });
});

test("malformed dates and unknown table types fail before database access", async () => {
  await withFetch(async () => {
    throw new Error("Invalid input must not reach Supabase");
  }, async () => {
    const badDate = await onRequestPost(context("POST", {
      type: "wealth_entries",
      record: { entry_date: "2026-02-31", category: "Fond", amount: 4 },
    }));
    assert.equal(badDate.status, 400);

    const unknownType = await onRequestPost(context("POST", {
      type: "auth.users",
      record: {},
    }));
    assert.equal(unknownType.status, 400);

    const invalidEnvelope = await onRequestPatch(context("PATCH", null));
    assert.equal(invalidEnvelope.status, 400);
  });
});

test("updates and deletes only address a validated row ID and request returned rows", async () => {
  const rowId = "d28750f5-82d7-42c5-98de-e5ce976988c7";
  await withFetch(async (input, options) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get("id"), `eq.${rowId}`);
    assert.equal(options.headers.get("Prefer"), "return=representation");
    if (options.method === "PATCH") {
      assert.deepEqual(JSON.parse(options.body), {
        title: "Ny topp",
        target_date: "2027-08-01",
        description: null,
      });
    }
    return Response.json([{ id: rowId }]);
  }, async () => {
    const updated = await onRequestPatch(context("PATCH", {
      type: "goals",
      id: rowId,
      record: { title: "Ny topp", target_date: "2027-08-01", description: "" },
    }));
    assert.equal(updated.status, 200);

    const deleted = await onRequestDelete(context("DELETE", {
      type: "goals",
      id: rowId,
    }));
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { deleted: true });
  });
});
