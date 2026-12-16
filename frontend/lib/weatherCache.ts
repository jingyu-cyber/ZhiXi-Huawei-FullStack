export interface ForecastDay {
  dateLabel: string;
  code: number;
  desc: string;
  tMin: number;
  tMax: number;
}

export interface HourlyPoint {
  hourLabel: string;
  temp: number;
}

export interface CachedWeatherSnapshot {
  city: string;
  temp: number;
  apparent: number;
  humidity: number;
  wind: number;
  code: number;
  desc: string;
  isRain: boolean;
  live: boolean;
  fetchedAt: number;
  hourly: HourlyPoint[];
  daily: ForecastDay[];
}

export interface CityPresetConfig {
  lat: number;
  lon: number;
  temp: number;
  humidity: number;
  wind: number;
  code: number;
}

export const CITY_COORDS: Record<string, CityPresetConfig> = {
  北京: { lat: 39.9042, lon: 116.4074, temp: 12, humidity: 38, wind: 14, code: 1 },
  上海: { lat: 31.2304, lon: 121.4737, temp: 17, humidity: 64, wind: 13, code: 2 },
  广州: { lat: 23.1291, lon: 113.2644, temp: 25, humidity: 74, wind: 9, code: 61 },
  深圳: { lat: 22.5431, lon: 114.0579, temp: 26, humidity: 70, wind: 11, code: 1 },
  杭州: { lat: 30.2741, lon: 120.1551, temp: 16, humidity: 68, wind: 10, code: 3 },
  成都: { lat: 30.5728, lon: 104.0668, temp: 15, humidity: 76, wind: 6, code: 45 },
  武汉: { lat: 30.5928, lon: 114.3055, temp: 18, humidity: 60, wind: 12, code: 0 },
  西安: { lat: 34.3416, lon: 108.9398, temp: 13, humidity: 44, wind: 10, code: 2 },
  乌鲁木齐: { lat: 43.8256, lon: 87.6168, temp: 3, humidity: 42, wind: 16, code: 71 },
};

export const PRESET_CITIES = Object.keys(CITY_COORDS);

const CACHE_PREFIX = "zhixi_weather_cache_v1:";
const CACHE_TTL_MS = 10 * 60 * 1000;
const FALLBACK_CACHE_TTL_MS = 3 * 60 * 1000;

export function decodeWeatherCodeZh(code: number): string {
  if (code === 0) return "晴朗";
  if (code <= 3) return "多云";
  if (code <= 48) return "雾/轻霾";
  if (code <= 67) return "小雨/阵雨";
  if (code <= 77) return "降雪";
  if (code <= 82) return "骤雨";
  return "雷阵雨";
}

export function isRainWeatherCode(code: number): boolean {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 99);
}

export function buildFallbackWeatherSnapshot(cityInput: string): CachedWeatherSnapshot {
  const city = cityInput.trim() || "北京";
  const preset =
    CITY_COORDS[city] ??
    (() => {
      const h = [...city].reduce((s, ch) => s + ch.charCodeAt(0), 0);
      return {
        lat: 39.9042,
        lon: 116.4074,
        temp: 10 + (h % 18),
        humidity: 45 + (h % 35),
        wind: 6 + (h % 14),
        code: [0, 1, 2, 61][h % 4],
      };
    })();
  const desc = decodeWeatherCodeZh(preset.code);
  const hourly: HourlyPoint[] = Array.from({ length: 8 }, (_, i) => ({
    hourLabel: `${String((8 + i * 2) % 24).padStart(2, "0")}:00`,
    temp: Math.round(preset.temp + Math.sin(i * 0.7) * 3),
  }));
  const daily: ForecastDay[] = Array.from({ length: 5 }, (_, i) => {
    const d = new Date(Date.now() + i * 86400000);
    const label = i === 0 ? "今天" : `${d.getMonth() + 1}/${d.getDate()}`;
    const c = i === 0 ? preset.code : [0, 1, 2, 61, 1][(preset.code + i) % 5];
    return {
      dateLabel: label,
      code: c,
      desc: decodeWeatherCodeZh(c),
      tMin: preset.temp - 4 + (i % 2),
      tMax: preset.temp + 3 + (i % 3),
    };
  });
  return {
    city,
    temp: preset.temp,
    apparent: preset.temp - (preset.wind > 12 ? 2 : 0),
    humidity: preset.humidity,
    wind: preset.wind,
    code: preset.code,
    desc,
    isRain: isRainWeatherCode(preset.code),
    live: false,
    fetchedAt: Date.now(),
    hourly,
    daily,
  };
}

export function readWeatherCache(cityInput: string): CachedWeatherSnapshot | null {
  if (typeof window === "undefined") return null;
  const city = cityInput.trim() || "北京";
  try {
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${city}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeatherSnapshot;
    if (!parsed || typeof parsed.temp !== "number" || Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeWeatherCache(cityInput: string, snap: CachedWeatherSnapshot): void {
  if (typeof window === "undefined") return;
  const city = cityInput.trim() || "北京";
  try {
    sessionStorage.setItem(`${CACHE_PREFIX}${city}`, JSON.stringify(snap));
  } catch {
    // ignore storage quota
  }
}

function cacheFallbackSnapshot(city: string, fallback: CachedWeatherSnapshot): CachedWeatherSnapshot {
  // 失败/超时回退仅短缓存 3 分钟，既避免 /buddy 连续对话每次白等 4.5s，又能在恢复后自动重试实时天气
  const shortSnap: CachedWeatherSnapshot = {
    ...fallback,
    fetchedAt: Date.now() - (CACHE_TTL_MS - FALLBACK_CACHE_TTL_MS),
  };
  writeWeatherCache(city, shortSnap);
  return shortSnap;
}

export async function fetchCityWeatherCached(cityInput: string): Promise<CachedWeatherSnapshot> {
  const city = cityInput.trim() || "北京";
  const cached = readWeatherCache(city);
  if (cached) return cached;

  const fallback = buildFallbackWeatherSnapshot(city);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    let lat: number;
    let lon: number;
    let resolvedCity = city;

    if (CITY_COORDS[city]) {
      lat = CITY_COORDS[city].lat;
      lon = CITY_COORDS[city].lon;
    } else {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`,
        { signal: controller.signal }
      );
      if (!geoRes.ok) return cacheFallbackSnapshot(city, fallback);
      const geo = (await geoRes.json()) as { results?: Array<{ latitude: number; longitude: number; name?: string }> };
      const hit = geo.results?.[0];
      if (!hit) return cacheFallbackSnapshot(city, fallback);
      lat = hit.latitude;
      lon = hit.longitude;
      resolvedCity = hit.name || city;
    }

    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&hourly=temperature_2m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=5`,
      { signal: controller.signal }
    );
    if (!wRes.ok) return cacheFallbackSnapshot(city, fallback);

    const w = (await wRes.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
      hourly?: { time?: string[]; temperature_2m?: number[] };
      daily?: { time?: string[]; weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[] };
    };
    if (!w.current || typeof w.current.temperature_2m !== "number") return cacheFallbackSnapshot(city, fallback);

    const curHour = new Date().getHours();
    const hTimes = w.hourly?.time || [];
    const hTemps = w.hourly?.temperature_2m || [];
    const startIdx = Math.max(0, hTimes.findIndex((t) => Number(t.slice(11, 13)) >= curHour));
    const hourly: HourlyPoint[] = [];
    for (let i = startIdx; i < Math.min(hTimes.length, startIdx + 16); i += 2) {
      if (typeof hTemps[i] === "number") {
        hourly.push({ hourLabel: hTimes[i].slice(11, 16), temp: Math.round(hTemps[i]) });
      }
    }

    const dTimes = w.daily?.time || [];
    const dCodes = w.daily?.weather_code || [];
    const dMax = w.daily?.temperature_2m_max || [];
    const dMin = w.daily?.temperature_2m_min || [];
    const daily: ForecastDay[] = dTimes.slice(0, 5).map((dt, idx) => {
      const code = Number(dCodes[idx] ?? 0);
      return {
        dateLabel: idx === 0 ? "今天" : `${Number(dt.slice(5, 7))}/${Number(dt.slice(8, 10))}`,
        code,
        desc: decodeWeatherCodeZh(code),
        tMin: Math.round(dMin[idx] ?? fallback.temp - 3),
        tMax: Math.round(dMax[idx] ?? fallback.temp + 3),
      };
    });

    const curCode = Number(w.current.weather_code ?? 0);
    const snap: CachedWeatherSnapshot = {
      city: resolvedCity,
      temp: Math.round(w.current.temperature_2m),
      apparent: Math.round(w.current.apparent_temperature ?? w.current.temperature_2m),
      humidity: Math.round(w.current.relative_humidity_2m ?? fallback.humidity),
      wind: Math.round(w.current.wind_speed_10m ?? fallback.wind),
      code: curCode,
      desc: decodeWeatherCodeZh(curCode),
      isRain: isRainWeatherCode(curCode),
      live: true,
      fetchedAt: Date.now(),
      hourly: hourly.length >= 4 ? hourly : fallback.hourly,
      daily: daily.length >= 3 ? daily : fallback.daily,
    };

    writeWeatherCache(city, snap);
    if (resolvedCity !== city) {
      writeWeatherCache(resolvedCity, snap);
    }
    return snap;
  } catch {
    return cacheFallbackSnapshot(city, fallback);
  } finally {
    clearTimeout(timer);
  }
}
