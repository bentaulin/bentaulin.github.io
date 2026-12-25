import { getSupabaseConfig } from "../_shared/auth.js";

const TABLES = {
  wealth_entries: {
    order: "entry_date.desc,created_at.desc",
    fields: ["entry_date", "category", "amount"],
  },
  hikes: {
    order: "hike_date.desc,created_at.desc",
    fields: ["title", "location", "hike_date", "elevation_m", "notes"],
  },
  goals: {
    order: "target_date.asc,created_at.asc",
    fields: ["title", "target_date", "description"],
  },
  tasks: {
    order: "due_date.asc.nullslast,created_at.desc",
    fields: ["title", "due_date", "category", "completed"],
  },
  countdowns: {
    order: "target_date.asc,created_at.asc",
    fields: ["title", "target_date", "description"],
  },
  dashboard_links: {
    order: "created_at.asc",
    fields: ["label", "url"],
  },
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 16_384;

class ValidationError extends Error {}
class DashboardAuthError extends Error {}

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function validatedString(value, name, maxLength, { optional = false } = {}) {
  if (typeof value !== "string") {
    if (optional && (value === null || value === undefined)) return null;
    throw new ValidationError(`${name} mangler eller har ugyldig format.`);
  }
  const result = value.trim();
  if (!result && optional) return null;
  if (!result || result.length > maxLength) {
    throw new ValidationError(`${name} må være mellom 1 og ${maxLength} tegn.`);
  }
  return result;
}

function validatedDate(value, name, { optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === "")) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError(`${name} må være en gyldig dato.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ValidationError(`${name} må være en gyldig dato.`);
  }
  return value;
}

function normalizeRecord(type, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("Dataene har ugyldig format.");
  }

  switch (type) {
    case "wealth_entries": {
      if (value.amount === "" || value.amount === null || value.amount === undefined) {
        throw new ValidationError("Beløpet må være et gyldig tall.");
      }
      const amount = Number(value.amount);
      if (!Number.isFinite(amount) || Math.abs(amount) > 999_999_999_999.99) {
        throw new ValidationError("Beløpet må være et gyldig tall.");
      }
      return {
        entry_date: validatedDate(value.entry_date, "Dato"),
        category: validatedString(value.category, "Kategori", 80),
        amount: Number(amount.toFixed(2)),
      };
    }
    case "hikes": {
      let elevation = null;
      if (value.elevation_m !== "" && value.elevation_m !== null && value.elevation_m !== undefined) {
        elevation = Number(value.elevation_m);
        if (!Number.isInteger(elevation) || elevation < 0 || elevation > 10_000) {
          throw new ValidationError("Høyden må være et heltall mellom 0 og 10 000 meter.");
        }
      }
      return {
        title: validatedString(value.title, "Tittel", 200),
        location: validatedString(value.location, "Sted", 200, { optional: true }),
        hike_date: validatedDate(value.hike_date, "Dato"),
        elevation_m: elevation,
        notes: validatedString(value.notes, "Notat", 2000, { optional: true }),
      };
    }
    case "goals":
      return {
        title: validatedString(value.title, "Mål", 200),
        target_date: validatedDate(value.target_date, "Måldato"),
        description: validatedString(value.description, "Beskrivelse", 2000, { optional: true }),
      };
    case "tasks":
      if (typeof value.completed !== "boolean") {
        throw new ValidationError("Oppgavestatus har ugyldig format.");
      }
      return {
        title: validatedString(value.title, "Oppgave", 200),
        due_date: validatedDate(value.due_date, "Frist", { optional: true }),
        category: validatedString(value.category, "Kategori", 80, { optional: true }),
        completed: value.completed,
      };
    case "countdowns":
      return {
        title: validatedString(value.title, "Nedtelling", 200),
        target_date: validatedDate(value.target_date, "Dato"),
        description: validatedString(value.description, "Beskrivelse", 2000, { optional: true }),
      };
    case "dashboard_links": {
      const label = validatedString(value.label, "Navn", 80);
      const rawUrl = validatedString(value.url, "Lenke", 2000);
      let url;
      try {
        url = new URL(rawUrl);
      } catch {
        throw new ValidationError("Lenken må være en gyldig HTTPS-adresse.");
      }
      if (url.protocol !== "https:" || url.username || url.password) {
        throw new ValidationError("Lenken må bruke HTTPS.");
      }
      return { label, url: url.href };
    }
    default:
      throw new ValidationError("Ukjent type data.");
  }
}

async function readJsonBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
    throw new ValidationError("Forespørselen må sendes som JSON.");
  }
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES || !request.body) {
    throw new ValidationError("Forespørselen er tom eller for stor.");
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ValidationError("Forespørselen er for stor.");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError("Kunne ikke lese forespørselen.");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(body);
  } catch {
    throw new ValidationError("Forespørselen inneholder ugyldig JSON.");
  }
}

function supabaseHeaders(config, accessToken, method) {
  const headers = new Headers({
    Accept: "application/json",
    apikey: config.anonKey,
    Authorization: `Bearer ${accessToken}`,
  });
  if (method !== "GET") {
    headers.set("Prefer", "return=representation");
  }
  if (method === "POST" || method === "PATCH") {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

async function requestTable(context, type, { method = "GET", id, record } = {}) {
  const config = getSupabaseConfig(context.env);
  const accessToken = context.data?.dashboardAccessToken;
  if (!config || !accessToken) throw new DashboardAuthError("Innloggingen er utløpt. Logg inn på nytt.");

  const url = new URL(`/rest/v1/${type}`, config.baseUrl);
  if (method === "GET") {
    url.searchParams.set(
      "select",
      ["id", "created_at", ...TABLES[type].fields].join(","),
    );
    url.searchParams.set("order", TABLES[type].order);
  } else if (method === "POST") {
    url.searchParams.set(
      "select",
      ["id", "created_at", ...TABLES[type].fields].join(","),
    );
  } else {
    url.searchParams.set("id", `eq.${id}`);
    url.searchParams.set("select", "id");
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: supabaseHeaders(config, accessToken, method),
      ...(record ? { body: JSON.stringify(record) } : {}),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error("Supabase kunne ikke nås. Prøv igjen om litt.");
  }
  if (!response.ok) {
    throw new Error(`Supabase avviste forespørselen (HTTP ${response.status}).`);
  }
  const text = await response.text();
  if (!text) return [];
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new Error("Supabase svarte med data i et ugyldig format.");
  }
}

function failure(error) {
  return error instanceof ValidationError
    ? json({ error: error.message }, 400)
    : error instanceof DashboardAuthError
      ? json({ error: error.message }, 401)
    : json({ error: error.message || "Kunne ikke lagre dataene. Prøv igjen." }, 502);
}

function validateEnvelope(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("Dataene har ugyldig format.");
  }
  if (typeof body.type !== "string" || !Object.hasOwn(TABLES, body.type)) {
    throw new ValidationError("Ukjent type data.");
  }
}

export async function onRequestGet(context) {
  try {
    const entries = await Promise.all(
      Object.keys(TABLES).map(async (type) => [type, await requestTable(context, type)]),
    );
    return json(Object.fromEntries(entries));
  } catch (error) {
    return failure(error);
  }
}

export async function onRequestPost(context) {
  try {
    const body = await readJsonBody(context.request);
    validateEnvelope(body);
    const record = normalizeRecord(body.type, body.record);
    const rows = await requestTable(context, body.type, { method: "POST", record });
    if (!rows[0]) throw new Error("Supabase lagret ikke registreringen.");
    return json({ record: rows[0] }, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function onRequestPatch(context) {
  try {
    const body = await readJsonBody(context.request);
    validateEnvelope(body);
    if (typeof body.id !== "string" || !UUID_PATTERN.test(body.id)) {
      throw new ValidationError("Registreringen har ugyldig ID.");
    }
    const record = normalizeRecord(body.type, body.record);
    const rows = await requestTable(context, body.type, { method: "PATCH", id: body.id, record });
    if (!rows[0]) return json({ error: "Registreringen finnes ikke eller er ikke tilgjengelig." }, 404);
    return json({ record: rows[0] });
  } catch (error) {
    return failure(error);
  }
}

export async function onRequestDelete(context) {
  try {
    const body = await readJsonBody(context.request);
    validateEnvelope(body);
    if (typeof body.id !== "string" || !UUID_PATTERN.test(body.id)) {
      throw new ValidationError("Registreringen har ugyldig ID.");
    }
    const rows = await requestTable(context, body.type, { method: "DELETE", id: body.id });
    if (!rows[0]) return json({ error: "Registreringen finnes ikke eller er ikke tilgjengelig." }, 404);
    return json({ deleted: true });
  } catch (error) {
    return failure(error);
  }
}
