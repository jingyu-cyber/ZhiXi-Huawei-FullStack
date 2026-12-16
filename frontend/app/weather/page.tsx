"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { API_BASE_URL, agentApi } from "@/lib/api";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import {
  buildFallbackWeatherSnapshot,
  fetchCityWeatherCached,
  PRESET_CITIES,
  type CachedWeatherSnapshot,
} from "@/lib/weatherCache";

type WeatherState = CachedWeatherSnapshot;
const CITIES = PRESET_CITIES;
const buildFallbackWeather = buildFallbackWeatherSnapshot;

function WeatherIcon({ code, size = 44 }: { code: number; size?: number }) {
  if (code === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="10" fill="#f59e0b" />
        <g stroke="#f59e0b" strokeWidth="3" strokeLinecap="round">
          <line x1="24" y1="4" x2="24" y2="9" />
          <line x1="24" y1="39" x2="24" y2="44" />
          <line x1="4" y1="24" x2="9" y2="24" />
          <line x1="39" y1="24" x2="44" y2="24" />
          <line x1="10" y1="10" x2="13.5" y2="13.5" />
          <line x1="34.5" y1="34.5" x2="38" y2="38" />
          <line x1="38" y1="10" x2="34.5" y2="13.5" />
          <line x1="13.5" y1="34.5" x2="10" y2="38" />
        </g>
      </svg>
    );
  }
  if (code >= 51 && code <= 82) {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <path d="M14 29h20a7 7 0 001.5-13.8A10 10 0 0016 12a8 8 0 00-2 17z" fill="#94a3b8" />
        <g stroke="#38bdf8" strokeWidth="2.8" strokeLinecap="round">
          <line x1="17" y1="34" x2="15" y2="41" />
          <line x1="24" y1="34" x2="22" y2="41" />
          <line x1="31" y1="34" x2="29" y2="41" />
        </g>
      </svg>
    );
  }
  if (code >= 71 && code <= 77) {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <path d="M14 29h20a7 7 0 001.5-13.8A10 10 0 0016 12a8 8 0 00-2 17z" fill="#cbd5e1" />
        <circle cx="17" cy="37" r="2.2" fill="#38bdf8" />
        <circle cx="24" cy="39" r="2.2" fill="#38bdf8" />
        <circle cx="31" cy="36" r="2.2" fill="#38bdf8" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <circle cx="18" cy="18" r="7" fill="#fbbf24" />
      <path d="M14 33h21a7 7 0 001.4-13.8A9 9 0 0018.5 16 7.5 7.5 0 0014 33z" fill="#94a3b8" />
    </svg>
  );
}

function getOutfitAndStudyAdvice(w: WeatherState, dueCount: number) {
  let outfit = "气温舒适，可穿长袖衬衫或薄针织外套。";
  if (w.temp >= 28) outfit = "气温偏高，推荐透气短袖搭配轻薄防晒衣，自习注意补水。";
  else if (w.temp >= 18) outfit = "体感温和，推荐卫衣或薄夹克，早晚微凉方便增减。";
  else if (w.temp >= 8) outfit = "微凉偏冷，建议毛衣或风衣外搭，久坐护好肩颈。";
  else outfit = "气温较低，外出请穿羽绒服或厚大衣，注意防风保暖。";

  if (w.desc.includes("雨")) outfit += " 出门备好雨伞。";

  const cadence = w.desc.includes("雨")
    ? "窗外微雨适合沉浸式深度学习：把 1~2 节视频难点连贯吃透。"
    : w.temp >= 26
    ? "天气偏热易犯困，建议 25 分钟番茄钟搭配知识自测切换。"
    : `今日气象适宜户外散步换脑：清理完 ${dueCount} 项待复习后可出门放松 15 分钟。`;

  return { outfit, cadence };
}

export default function WeatherPage() {
  const { sessionId } = useAuthSession();

  const [cityInput, setCityInput] = useState("北京");
  const [weather, setWeather] = useState<WeatherState>(() => buildFallbackWeather("北京"));
  const [loading, setLoading] = useState(false);
  const [dueItems, setDueItems] = useState<DueItem[]>([]);
  const [aiPlan, setAiPlan] = useState("");
  const [aiLoading, setAiLoading] = useState(false);

  const loadWeather = useCallback(async (cityName: string) => {
    const q = cityName.trim() || "北京";
    setAiPlan("");
    setLoading(true);
    try {
      const snap = await fetchCityWeatherCached(q);
      setWeather(snap);
    } finally {
      setLoading(false);
    }
  }, []);

  useAgentCommand("/weather", (cmd) => {
    const city = (cmd.payload?.city || "").trim();
    if (city && (cmd.action === "set_city" || cmd.action === "auto")) {
      setCityInput(city);
      void loadWeather(city);
    }
  });

  useEffect(() => {
    let cancelled = false;
    void fetchCityWeatherCached("北京").then((snap) => {
      if (!cancelled) setWeather(snap);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sessionId)}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setDueItems(cleanDueItems((d.items || []) as DueItem[])))
      .catch(() => {});
  }, [sessionId]);

  const advice = useMemo(() => getOutfitAndStudyAdvice(weather, dueItems.length), [weather, dueItems.length]);

  const generateWeatherStudyPlan = async () => {
    if (!sessionId || aiLoading) return;
    setAiLoading(true);
    try {
      const topDue = dueItems.slice(0, 5).map((d) => `「${d.name}」`).join("、");
      const dueDetail = topDue
        ? `今日共有 ${dueItems.length} 个待复习知识点，最优先的包括：${topDue}`
        : `今日待复习队列为空，可拓展新课程`;
      const prompt = `今天「${weather.city}」天气为 ${weather.desc}，${weather.temp}°C（体感 ${weather.apparent}°C，湿度 ${weather.humidity}%，风速 ${weather.wind}km/h）。${dueDetail}。请用 Markdown 列表与简洁日程表格，为我安排结合气象穿搭、专注时段与上述具体概念的今日学习计划。`;
      const res = await agentApi.ask(prompt, sessionId, { saveHistory: false });
      setAiPlan(res.answer || "");
    } catch {
      setAiPlan("暂时无法生成 AI 安排，建议先参考右侧穿搭与学习节奏提示。");
    } finally {
      setAiLoading(false);
    }
  };

  const hTemps = weather.hourly.map((h) => h.temp);
  const hMin = Math.min(...hTemps, 0);
  const hMax = Math.max(...hTemps, hMin + 5);
  const hSpan = Math.max(2, hMax - hMin);

  return (
    <FeatureShell title="学习气象站" subtitle="实时气象与 5 日趋势 · 校园穿搭 · 个性化日程规划">
      <div className="lx-page">
        <section className="lx-card lx-weather-bar">
          <div className="lx-prompt-chips">
            {CITIES.map((c) => (
              <button
                key={c}
                type="button"
                className={`lx-chip ${weather.city.startsWith(c) ? "is-active" : ""}`}
                onClick={() => {
                  setCityInput(c);
                  void loadWeather(c);
                }}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="lx-input-row">
            <input
              type="text"
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void loadWeather(cityInput)}
              placeholder="输入任意城市名..."
            />
            <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void loadWeather(cityInput)}>
              {loading ? "查询中…" : "切换城市"}
            </button>
          </div>
        </section>

        <div className="lx-studio-grid">
          <section className="lx-card">
            <div className="lx-weather-hero-row">
              <div>
                <span className="lx-card-tag">{weather.live ? "实时气象数据" : "城市气象参考"} · {weather.city}</span>
                <div className="lx-weather-temp">
                  <strong>{weather.temp}°C</strong>
                  <span>{weather.desc}</span>
                </div>
              </div>
              <WeatherIcon code={weather.code} size={56} />
            </div>

            <div className="lx-metrics lx-metrics--2x2">
              <div className="lx-metric"><strong>{weather.apparent}°C</strong><span>体感温度</span></div>
              <div className="lx-metric"><strong>{weather.humidity}%</strong><span>相对湿度</span></div>
              <div className="lx-metric"><strong>{weather.wind} km/h</strong><span>风速</span></div>
              <div className="lx-metric"><strong>{dueItems.length} 项</strong><span>今日待复习</span></div>
            </div>

            {weather.hourly.length >= 2 && (
              <div className="lx-svg-wrap" style={{ marginTop: 6 }}>
                <div className="lx-muted-note" style={{ marginBottom: 4 }}>24 小时气温曲线 (°C)</div>
                <svg viewBox="0 0 420 96" width="100%" height="96">
                  <polyline
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={weather.hourly
                      .map((pt, i) => {
                        const x = 24 + (i / (weather.hourly.length - 1)) * 372;
                        const y = 62 - ((pt.temp - hMin) / hSpan) * 38;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(" ")}
                  />
                  {weather.hourly.map((pt, i) => {
                    const x = 24 + (i / (weather.hourly.length - 1)) * 372;
                    const y = 62 - ((pt.temp - hMin) / hSpan) * 38;
                    return (
                      <g key={pt.hourLabel}>
                        <circle cx={x} cy={y} r="3.5" fill="var(--bg-elevated)" stroke="var(--primary)" strokeWidth="2" />
                        <text x={x} y={y - 7} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--ink)">
                          {pt.temp}°
                        </text>
                        <text x={x} y="86" textAnchor="middle" fontSize="9.5" fill="var(--text-tertiary)">
                          {pt.hourLabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </section>

          <section className="lx-card">
            <span className="lx-card-tag">生活与学习节奏建议</span>
            <h4>穿搭推荐</h4>
            <p>{advice.outfit}</p>
            <h4>专注节奏</h4>
            <p>{advice.cadence}</p>

            {dueItems.length > 0 && (
              <div className="lx-prompt-chips">
                <span className="lx-muted-note">本次将优先纳入复习：</span>
                {dueItems.slice(0, 3).map((d) => (
                  <span key={d.node_id} className="lx-chip">{d.name}</span>
                ))}
              </div>
            )}

            <button type="button" className="btn btn-primary" disabled={aiLoading} onClick={generateWeatherStudyPlan}>
              {aiLoading ? "AI 编排中…" : "生成今日气象学习日程"}
            </button>

            <div className="lx-forecast-strip">
              {weather.daily.map((d) => (
                <div key={d.dateLabel} className="lx-forecast-day">
                  <strong>{d.dateLabel}</strong>
                  <WeatherIcon code={d.code} size={26} />
                  <span>{d.desc}</span>
                  <strong>{d.tMin}° ~ {d.tMax}°</strong>
                </div>
              ))}
            </div>
          </section>
        </div>

        {aiPlan && (
          <section className="lx-card">
            <h4>AI 今日气象学习日程</h4>
            <div className="lx-reply" style={{ whiteSpace: "normal" }}>
              <RichMarkdown content={aiPlan} />
            </div>
          </section>
        )}
      </div>
    </FeatureShell>
  );
}
