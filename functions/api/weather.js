import { getCachedJson, jsonResponse, sourceError } from "../_shared/cache.js";
import { osloDate, osloOffset } from "../_shared/time.js";

const LOCATIONS = {
  bergen: { name: "Bergen", lat: 60.39299, lon: 5.32415 },
  myrkdalen: { name: "Myrkdalen", lat: 60.856881, lon: 6.491708 },
};

const WEATHER_SYMBOLS = {
  clearsky_day: "Klart",
  clearsky_night: "Klart",
  fair_day: "Lettskyet",
  fair_night: "Lettskyet",
  partlycloudy_day: "Delvis skyet",
  partlycloudy_night: "Delvis skyet",
  cloudy: "Skyet",
  fog: "Tåke",
  lightrain: "Lett regn",
  rain: "Regn",
  heavyrain: "Kraftig regn",
  lightrainshowers_day: "Lette regnbyger",
  rainshowers_day: "Regnbyger",
  heavyrainshowers_day: "Kraftige regnbyger",
  sleet: "Sludd",
  lightsleet: "Lett sludd",
  snow: "Snø",
  lightsnow: "Lett snø",
  heavysnow: "Kraftig snø",
  lightsnowshowers_day: "Lette snøbyger",
  snowshowers_day: "Snøbyger",
  heavysnowshowers_day: "Kraftige snøbyger",
};

const MET_HEADERS = {
  Accept: "application/json",
  "User-Agent": "PersonalDashboard/1.0 (https://github.com/bentaulin/bentaulin.github.io)",
};

async function loadSource(context, key, url, ttlSeconds, transform, sourceName) {
  try {
    const result = await getCachedJson(context, key, url, {
      ttlSeconds,
      staleSeconds: ttlSeconds * 6,
      headers: MET_HEADERS,
    });
    return {
      data: transform(result.data, result.fetchedAt),
      updatedAt: result.fetchedAt,
      stale: result.stale,
      error: result.error,
    };
  } catch (error) {
    return { data: null, updatedAt: null, stale: false, error: sourceError(error, sourceName) };
  }
}

function forecastData(data, fetchedAt) {
  const timeseries = data?.properties?.timeseries;
  if (!Array.isArray(timeseries) || timeseries.length === 0) {
    throw new Error("MET Norway leverte ingen værprognose.");
  }

  const now = Date.now();
  const current = timeseries.find(({ time }) => Date.parse(time) >= now - 60 * 60 * 1000) ?? timeseries[0];
  const details = current?.data?.instant?.details;
  const temperature = details?.air_temperature;
  if (!Number.isFinite(temperature)) {
    throw new Error("MET Norway mangler temperaturdata.");
  }

  const symbol =
    current.data.next_1_hours?.summary?.symbol_code ??
    current.data.next_6_hours?.summary?.symbol_code ??
    current.data.next_12_hours?.summary?.symbol_code ??
    null;

  return {
    temperature,
    symbol,
    summary: WEATHER_SYMBOLS[symbol] ?? (symbol ? "Værmelding tilgjengelig" : "Værbeskrivelse mangler"),
    updatedAt: data?.properties?.meta?.updated_at ?? fetchedAt,
  };
}

function sunriseData(data, fetchedAt) {
  const properties = data?.properties;
  if (!properties || !("sunrise" in properties) || !("sunset" in properties)) {
    throw new Error("MET Norway leverte ikke soloppgang og solnedgang.");
  }
  return {
    sunrise: properties.sunrise?.time ?? null,
    sunset: properties.sunset?.time ?? null,
    updatedAt: fetchedAt,
  };
}

async function loadLocation(context, key, location, date, offset) {
  const forecastUrl = new URL("https://api.met.no/weatherapi/locationforecast/2.0/compact");
  forecastUrl.searchParams.set("lat", String(location.lat));
  forecastUrl.searchParams.set("lon", String(location.lon));

  const sunriseUrl = new URL("https://api.met.no/weatherapi/sunrise/3.0/sun");
  sunriseUrl.searchParams.set("lat", String(location.lat));
  sunriseUrl.searchParams.set("lon", String(location.lon));
  sunriseUrl.searchParams.set("date", date);
  sunriseUrl.searchParams.set("offset", offset);

  const [forecast, sun] = await Promise.all([
    loadSource(context, `met-weather-${key}`, forecastUrl, 30 * 60, forecastData, "MET Norway"),
    loadSource(
      context,
      `met-sunrise-${key}-${date}`,
      sunriseUrl,
      24 * 60 * 60,
      sunriseData,
      "MET Norway (soltider)",
    ),
  ]);
  return { name: location.name, forecast, sun };
}

export async function onRequestGet(context) {
  const date = osloDate();
  const offset = osloOffset();
  const locations = await Promise.all(
    Object.entries(LOCATIONS).map(([key, location]) =>
      loadLocation(context, key, location, date, offset),
    ),
  );
  return jsonResponse({
    checkedAt: new Date().toISOString(),
    date,
    locations: Object.fromEntries(locations.map((location) => [location.name.toLowerCase(), location])),
  });
}
