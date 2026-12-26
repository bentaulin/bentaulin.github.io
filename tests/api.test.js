import assert from "node:assert/strict";
import test from "node:test";
import { getCachedJson } from "../functions/_shared/cache.js";
import { onRequestGet as getMountain } from "../functions/api/mountain.js";
import { onRequestGet as getWeather } from "../functions/api/weather.js";

const requestContext = (path) => ({
  request: new Request(`https://dashboard.example${path}`),
});

const jsonResponse = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function withFetch(mock, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function forecastResponse(temperature, symbol = "lightrain") {
  return jsonResponse({
    properties: {
      meta: { updated_at: "2026-12-25T12:00:00Z" },
      timeseries: [{
        time: new Date(Date.now() + 60_000).toISOString(),
        data: {
          instant: { details: { air_temperature: temperature } },
          next_1_hours: { summary: { symbol_code: symbol } },
        },
      }],
    },
  });
}

function sunriseResponse() {
  return jsonResponse({
    properties: {
      sunrise: { time: "2026-12-25T09:45+01:00" },
      sunset: { time: "2026-12-25T15:31+01:00" },
    },
  });
}

function fnuggResponse() {
  return jsonResponse({
    found: true,
    _source: {
      name: "Myrkdalen Fjellheiser",
      conditions: { combined: { top: { snow: { depth_slope: 55, today: 8, last_updated: "2026-12-25T12:00:00Z" } } } },
      lifts: { open: 8, count: 11 },
      slopes: { open: 10, count: 26 },
    },
  });
}

test("weather endpoint returns MET forecast and sun times for both places", async () => {
  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.met.no" && url.pathname.includes("locationforecast")) {
      return forecastResponse(url.searchParams.get("lat") === "60.39299" ? 8 : -3);
    }
    if (url.hostname === "api.met.no" && url.pathname.includes("/sun")) return sunriseResponse();
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const response = await getWeather(requestContext("/api/weather"));
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.locations.bergen.forecast.data.temperature, 8);
    assert.equal(payload.locations.bergen.forecast.data.summary, "Lett regn");
    assert.equal(payload.locations.myrkdalen.forecast.data.temperature, -3);
    assert.equal(payload.locations.bergen.sun.data.sunrise, "2026-12-25T09:45+01:00");
    assert.equal(payload.locations.myrkdalen.sun.data.sunset, "2026-12-25T15:31+01:00");
  });
});

test("weather endpoint reports a failed forecast independently from sunrise", async () => {
  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.met.no" && url.pathname.includes("locationforecast")) {
      return url.searchParams.get("lat") === "60.39299"
        ? new Response("", { status: 503 })
        : forecastResponse(-3);
    }
    if (url.hostname === "api.met.no" && url.pathname.includes("/sun")) return sunriseResponse();
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const response = await getWeather(requestContext("/api/weather"));
    const payload = await response.json();

    assert.equal(payload.locations.bergen.forecast.data, null);
    assert.match(payload.locations.bergen.forecast.error, /HTTP 503/);
    assert.equal(payload.locations.bergen.sun.data.sunrise, "2026-12-25T09:45+01:00");
    assert.equal(payload.locations.myrkdalen.forecast.data.temperature, -3);
  });
});

test("mountain endpoint distinguishes no published warning from an active danger level", async () => {
  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.fnugg.no") return fnuggResponse();
    if (url.hostname === "api01.nve.no") return jsonResponse([]);
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const response = await getMountain(requestContext("/api/mountain"));
    const payload = await response.json();

    assert.equal(payload.fnugg.data.snowDepth, 55);
    assert.equal(payload.fnugg.data.newSnow, 8);
    assert.deepEqual(payload.fnugg.data.lifts, { open: 8, total: 11 });
    assert.deepEqual(payload.fnugg.data.slopes, { open: 10, total: 26 });
    assert.equal(payload.varsom.data.state, "none");
    assert.equal(payload.varsom.data.region.name, "Voss");
    assert.equal(payload.varsom.data.warning, null);
    assert.equal(payload.varsom.error, null);
  });
});

test("mountain endpoint exposes the regional warning and does not turn NVE failure into no warning", async () => {
  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.fnugg.no") return fnuggResponse();
    if (url.hostname === "api01.nve.no") {
      return jsonResponse([{
        RegId: 123,
        RegionId: 3031,
        RegionName: "Voss",
        DangerLevel: "3",
        ValidFrom: "2026-12-25T00:00:00",
        ValidTo: "2026-12-25T23:59:59",
        PublishTime: "2026-12-24T15:30:00",
        MainText: "Det er fare for skred.",
      }]);
    }
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const payload = await (await getMountain(requestContext("/api/mountain"))).json();
    assert.equal(payload.varsom.data.state, "available");
    assert.equal(payload.varsom.data.warning.dangerLevel, 3);
    assert.equal(payload.varsom.data.warning.summary, "Det er fare for skred.");
  });

  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.fnugg.no") return fnuggResponse();
    if (url.hostname === "api01.nve.no") {
      return jsonResponse([{
        RegId: 0,
        RegionId: 3031,
        RegionName: "Voss",
        DangerLevel: "0",
      }]);
    }
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const payload = await (await getMountain(requestContext("/api/mountain"))).json();
    assert.equal(payload.varsom.data.state, "unrated");
    assert.equal(payload.varsom.data.warning, null);
  });

  await withFetch(async (input) => {
    const url = new URL(input);
    if (url.hostname === "api.fnugg.no") return fnuggResponse();
    if (url.hostname === "api01.nve.no") return new Response("", { status: 503 });
    throw new Error(`Unexpected source ${url}`);
  }, async () => {
    const payload = await (await getMountain(requestContext("/api/mountain"))).json();
    assert.equal(payload.varsom.data, null);
    assert.match(payload.varsom.error, /HTTP 503/);
    assert.equal(payload.fnugg.data.snowDepth, 55);
  });
});

test("source cache reuses fresh data and returns stale data with an explicit error", async () => {
  const originalCache = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const records = new Map();
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      default: {
        async match(key) {
          return records.get(key.url)?.clone() ?? null;
        },
        async put(key, response) {
          records.set(key.url, response.clone());
        },
      },
    },
  });

  try {
    let calls = 0;
    await withFetch(async () => {
      calls += 1;
      return jsonResponse({ result: "live" });
    }, async () => {
      const context = requestContext("/api/test");
      const options = { ttlSeconds: 30, staleSeconds: 300 };
      const first = await getCachedJson(context, "weather-test", "https://source.example/weather", options);
      const second = await getCachedJson(context, "weather-test", "https://source.example/weather", options);
      assert.equal(first.data.result, "live");
      assert.equal(second.data.result, "live");
      assert.equal(calls, 1);
    });

    await withFetch(async () => new Response("", { status: 503 }), async () => {
      const stale = await getCachedJson(
        requestContext("/api/test"),
        "weather-test",
        "https://source.example/weather",
        { ttlSeconds: 0, staleSeconds: 300 },
      );
      assert.equal(stale.data.result, "live");
      assert.equal(stale.stale, true);
      assert.match(stale.error, /Viser sist lagrede data/);
    });
  } finally {
    if (originalCache) {
      Object.defineProperty(globalThis, "caches", originalCache);
    } else {
      delete globalThis.caches;
    }
  }
});
