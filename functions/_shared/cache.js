export async function getCachedJson(context, key, url, { ttlSeconds, staleSeconds, headers = {} }) {
  const cache = globalThis.caches?.default;
  const cacheUrl = new URL(context.request.url);
  cacheUrl.pathname = `/__source-cache/${key}`;
  cacheUrl.search = "";
  const cacheKey = new Request(cacheUrl);
  let staleRecord;
  const cacheErrors = [];

  if (cache) {
    try {
      const cachedResponse = await cache.match(cacheKey);
      if (cachedResponse) {
        const record = await cachedResponse.json();
        const age = (Date.now() - Date.parse(record.fetchedAt)) / 1000;
        if (record.data !== undefined && Number.isFinite(age) && age < ttlSeconds) {
          return { data: record.data, fetchedAt: record.fetchedAt, stale: false, error: null };
        }
        if (record.data !== undefined && Number.isFinite(age) && age < staleSeconds) {
          staleRecord = record;
        }
      }
    } catch {
      cacheErrors.push("Mellomlageret kunne ikke leses.");
    }
  }

  let data;
  try {
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    data = await response.json();
  } catch (error) {
    if (staleRecord) {
      return {
        data: staleRecord.data,
        fetchedAt: staleRecord.fetchedAt,
        stale: true,
        error: "Kilden svarer ikke. Viser sist lagrede data.",
      };
    }
    throw error;
  }

  const fetchedAt = new Date().toISOString();
  if (cache) {
    try {
      const cacheResponse = new Response(JSON.stringify({ data, fetchedAt }), {
        headers: {
          "Cache-Control": `public, max-age=${staleSeconds}`,
          "Content-Type": "application/json; charset=utf-8",
        },
      });
      await cache.put(cacheKey, cacheResponse);
    } catch {
      cacheErrors.push("Mellomlageret kunne ikke oppdateres.");
    }
  }

  return {
    data,
    fetchedAt,
    stale: false,
    error: cacheErrors.length ? cacheErrors.join(" ") : null,
  };
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

export function sourceError(error, sourceName) {
  const detail = error instanceof Error && /^HTTP \d+$/.test(error.message)
    ? ` svarte med ${error.message}`
    : " kunne ikke nås";
  if (
    error instanceof Error &&
    /^(MET Norway|Fnugg\.no|Varsom\/NVE) (leverte|mangler|fant ikke)/.test(error.message)
  ) {
    return error.message;
  }
  return `${sourceName}${detail}.`;
}
