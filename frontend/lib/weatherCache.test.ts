import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFallbackWeatherSnapshot,
  CITY_COORDS,
  decodeWeatherCodeZh,
  fetchCityWeatherCached,
  isRainWeatherCode,
  PRESET_CITIES,
} from "./weatherCache.ts";

describe("weatherCache", () => {
  it("decodes WMO weather codes to concise Chinese labels", () => {
    assert.equal(decodeWeatherCodeZh(0), "晴朗");
    assert.equal(decodeWeatherCodeZh(2), "多云");
    assert.equal(decodeWeatherCodeZh(45), "雾/轻霾");
    assert.equal(decodeWeatherCodeZh(61), "小雨/阵雨");
    assert.equal(decodeWeatherCodeZh(73), "降雪");
    assert.equal(decodeWeatherCodeZh(81), "骤雨");
    assert.equal(decodeWeatherCodeZh(95), "雷阵雨");
  });

  it("identifies rainy WMO codes accurately", () => {
    assert.equal(isRainWeatherCode(0), false);
    assert.equal(isRainWeatherCode(3), false);
    assert.equal(isRainWeatherCode(61), true);
    assert.equal(isRainWeatherCode(82), true);
    assert.equal(isRainWeatherCode(95), true);
  });

  it("provides 9 preset Chinese cities with coordinates and fallback hourly/daily forecasts", () => {
    assert.equal(PRESET_CITIES.length, 9);
    assert.ok(CITY_COORDS["北京"]);
    const bj = buildFallbackWeatherSnapshot("北京");
    assert.equal(bj.city, "北京");
    assert.equal(bj.live, false);
    assert.equal(bj.hourly.length, 8);
    assert.equal(bj.daily.length, 5);

    const custom = buildFallbackWeatherSnapshot("苏州");
    assert.equal(custom.city, "苏州");
    assert.equal(custom.daily.length, 5);
  });

  it("caches fallback snapshot briefly on upstream fetch failure to avoid repeated timeouts", async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevStorage = (globalThis as Record<string, unknown>).sessionStorage;
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    (globalThis as Record<string, unknown>).window = {};
    (globalThis as Record<string, unknown>).sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("network timeout");
    }) as unknown as typeof fetch;

    try {
      const first = await fetchCityWeatherCached("杭州");
      assert.equal(first.live, false);
      assert.equal(first.city, "杭州");
      assert.equal(fetchCalls, 1);

      const second = await fetchCityWeatherCached("杭州");
      assert.equal(second.live, false);
      assert.equal(second.city, "杭州");
      assert.equal(fetchCalls, 1, "should hit short fallback cache instead of timing out again");
    } finally {
      globalThis.fetch = prevFetch;
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      if (prevStorage === undefined) {
        delete (globalThis as Record<string, unknown>).sessionStorage;
      } else {
        (globalThis as Record<string, unknown>).sessionStorage = prevStorage;
      }
    }
  });
});
