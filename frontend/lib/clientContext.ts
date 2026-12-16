import { getSessionId } from "@/lib/api";
import { getRouteLabel } from "@/lib/navHistory";
import {
  CITY_COORDS,
  decodeWeatherCodeZh,
  fetchCityWeatherCached,
  type CachedWeatherSnapshot,
} from "@/lib/weatherCache";

const WEATHER_CACHE_PREFIX = "zhixi_weather_cache_v1:";

function getTimePeriodLabel(hour: number): string {
  if (hour < 6) return "凌晨";
  if (hour < 9) return "清晨";
  if (hour < 12) return "上午";
  if (hour < 14) return "中午";
  if (hour < 18) return "下午";
  if (hour < 22) return "傍晚";
  return "深夜";
}

function findLatestCachedWeather(): CachedWeatherSnapshot | null {
  if (typeof window === "undefined") return null;
  let best: CachedWeatherSnapshot | null = null;
  const stores: Storage[] = [];
  try {
    stores.push(window.sessionStorage);
  } catch {
    // ignore
  }
  try {
    stores.push(window.localStorage);
  } catch {
    // ignore
  }
  for (const store of stores) {
    try {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!key || !key.startsWith(WEATHER_CACHE_PREFIX)) continue;
        const raw = store.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as CachedWeatherSnapshot;
        if (parsed && typeof parsed.temp === "number" && (!best || parsed.fetchedAt > best.fetchedAt)) {
          best = parsed;
        }
      }
    } catch {
      // ignore
    }
  }
  return best;
}

function buildPresetWeatherFallback(): CachedWeatherSnapshot {
  const city = "北京";
  const preset = CITY_COORDS[city];
  const desc = decodeWeatherCodeZh(preset.code);
  return {
    city,
    temp: preset.temp,
    apparent: preset.temp - (preset.wind > 12 ? 2 : 0),
    humidity: preset.humidity,
    wind: preset.wind,
    code: preset.code,
    desc,
    isRain: false,
    live: false,
    fetchedAt: Date.now(),
    hourly: [],
    daily: [],
  };
}

function readBeautyProfile(): Record<string, unknown> | undefined {
  if (typeof window === "undefined") return undefined;
  const sid = getSessionId();
  if (!sid) return undefined;
  try {
    const raw = window.localStorage.getItem(`zhixi-beauty-profile:${sid}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function collectClientContext(currentPath?: string): Record<string, unknown> {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const path =
    currentPath ||
    (typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/buddy");

  const weather = findLatestCachedWeather() ?? buildPresetWeatherFallback();
  const beautyProfile = readBeautyProfile();

  return {
    local_time: `${hh}:${mm}`,
    period: getTimePeriodLabel(now.getHours()),
    current_path: path,
    route_label: getRouteLabel(path),
    city: weather.city,
    weather: {
      city: weather.city,
      temp: weather.temp,
      apparent: weather.apparent,
      humidity: weather.humidity,
      wind: `${weather.wind} km/h`,
      condition: weather.desc,
      is_rain: weather.isRain,
      live: weather.live,
    },
    ...(beautyProfile ? { beauty_profile: beautyProfile } : {}),
  };
}

/**
 * 若当前会话尚未缓存实时天气，短暂拉取一次默认城市实时天气再拼装客户端上下文（超时快速降级）。
 */
export async function collectClientContextAsync(currentPath?: string): Promise<Record<string, unknown>> {
  if (typeof window !== "undefined" && !findLatestCachedWeather()) {
    try {
      await Promise.race([
        fetchCityWeatherCached("北京"),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    } catch {
      // 静默降级至本地气象预设
    }
  }
  return collectClientContext(currentPath);
}
