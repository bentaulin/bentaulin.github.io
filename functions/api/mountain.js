import { getCachedJson, jsonResponse, sourceError } from "../_shared/cache.js";
import { osloDate } from "../_shared/time.js";

const FNUGG_URL = new URL("https://api.fnugg.no/get/resort/8");
FNUGG_URL.searchParams.set(
  "sourceFields",
  "name,lifts.open,lifts.count,slopes.open,slopes.count,conditions.combined.top.snow",
);

const VARSOM_BASE =
  "https://api01.nve.no/hydrology/forecast/avalanche/v6.3.0/api/AvalancheWarningByRegion";
// Myrkdalen's coordinates fall within NVE's Voss avalanche-warning region.
const VARSOM_REGION = { id: 3031, name: "Voss" };

function countValue(group) {
  if (Number.isFinite(group?.open)) {
    const total = Number.isFinite(group.count) ? group.count : group.list?.length;
    return { open: group.open, total: Number.isFinite(total) ? total : null };
  }
  return { open: null, total: null };
}

function normalizeFnugg(data, fetchedAt) {
  const resort = data?._source;
  if (data?.found !== true || !resort) {
    throw new Error("Fnugg fant ikke Myrkdalen Fjellheiser.");
  }

  const snow = resort.conditions?.combined?.top?.snow;
  return {
    name: resort.name ?? "Myrkdalen Fjellheiser",
    snowDepth: Number.isFinite(snow?.depth_slope)
      ? snow.depth_slope
      : Number.isFinite(snow?.depth_terrain)
        ? snow.depth_terrain
        : null,
    newSnow: Number.isFinite(snow?.today) ? snow.today : null,
    lifts: countValue(resort.lifts),
    slopes: countValue(resort.slopes),
    updatedAt: snow?.last_updated ?? fetchedAt,
  };
}

function normalizeWarning(warnings, checkedAt) {
  if (!Array.isArray(warnings)) {
    throw new Error("Varsom/NVE leverte et ugyldig varselformat.");
  }

  const validWarnings = warnings
    .map((warning) => ({ warning, dangerLevel: Number(warning.DangerLevel) }))
    .filter(({ warning, dangerLevel }) =>
      warning.RegionId === VARSOM_REGION.id && dangerLevel >= 1 && dangerLevel <= 5,
    )
    .sort((a, b) => Date.parse(b.warning.PublishTime) - Date.parse(a.warning.PublishTime));

  if (validWarnings.length === 0) {
    return {
      state: warnings.length === 0 ? "none" : "unrated",
      region: VARSOM_REGION,
      warning: null,
      updatedAt: checkedAt,
    };
  }

  const { warning, dangerLevel } = validWarnings[0];
  return {
    state: "available",
    region: { id: warning.RegionId, name: warning.RegionName || VARSOM_REGION.name },
    warning: {
      id: warning.RegId,
      dangerLevel,
      validFrom: warning.ValidFrom,
      validTo: warning.ValidTo,
      publishedAt: warning.PublishTime,
      summary: warning.MainText ?? "",
    },
    updatedAt: warning.PublishTime ?? checkedAt,
  };
}

async function loadSource(context, key, url, ttlSeconds, transform, sourceName) {
  try {
    const result = await getCachedJson(context, key, url, {
      ttlSeconds,
      staleSeconds: ttlSeconds * 6,
      headers: { Accept: "application/json", "User-Agent": "PersonalDashboard/1.0" },
    });
    return {
      data: transform(result.data, result.fetchedAt),
      checkedAt: result.fetchedAt,
      stale: result.stale,
      error: result.error,
    };
  } catch (error) {
    return { data: null, checkedAt: null, stale: false, error: sourceError(error, sourceName) };
  }
}

export async function onRequestGet(context) {
  const date = osloDate();
  const warningUrl = `${VARSOM_BASE}/Simple/${VARSOM_REGION.id}/1/${date}/${date}`;
  const [fnugg, varsom] = await Promise.all([
    loadSource(context, "fnugg-myrkdalen-8", FNUGG_URL, 10 * 60, normalizeFnugg, "Fnugg.no"),
    loadSource(
      context,
      `varsom-voss-${date}`,
      warningUrl,
      30 * 60,
      normalizeWarning,
      "Varsom/NVE",
    ),
  ]);

  return jsonResponse({
    checkedAt: new Date().toISOString(),
    region: VARSOM_REGION,
    fnugg,
    varsom,
  });
}
