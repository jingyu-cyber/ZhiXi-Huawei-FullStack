"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import {
  beautyApi,
  type BeautySmartRecommendResponse,
  type BeautySocialTutorial,
} from "@/lib/api";
import {
  BEAUTY_SCENES,
  type BeautyAnalysisResult,
  type BeautyGender,
  classifyBodyShape,
  classifySkinToneAndFace,
  computeBmiSummary,
  generateOutfitsForWeather,
  getTrendsForGender,
} from "@/lib/beautyAnalyzer";
import { useAuthSession, readAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import { buildFallbackWeatherSnapshot, fetchCityWeatherCached } from "@/lib/weatherCache";

/** 绘制本地示例人像 Canvas DataURL，便于无本地图片时一键体验完整像素分析 */
function createSamplePortraitDataUrl(): string {
  const w = 400;
  const h = 480;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#fdf2f8");
  bg.addColorStop(1, "#e0f2fe");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Soft studio rim
  const halo = ctx.createRadialGradient(w / 2, h * 0.42, 24, w / 2, h * 0.42, 180);
  halo.addColorStop(0, "rgba(253, 224, 210, 0.95)");
  halo.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // Hair & shoulders
  ctx.fillStyle = "#3f2e2b";
  ctx.beginPath();
  ctx.ellipse(w / 2, 200, 108, 126, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ec4899";
  ctx.beginPath();
  ctx.ellipse(w / 2, 440, 126, 90, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Face oval with warm natural tone
  ctx.fillStyle = "#f4cbb6";
  ctx.beginPath();
  ctx.ellipse(w / 2, 218, 84, 102, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft blush & features
  ctx.fillStyle = "rgba(244, 114, 182, 0.32)";
  ctx.beginPath();
  ctx.ellipse(w / 2 - 42, 238, 18, 10, 0, 0, Math.PI * 2);
  ctx.ellipse(w / 2 + 42, 238, 18, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#2a201c";
  ctx.beginPath();
  ctx.arc(w / 2 - 28, 208, 7, 0, Math.PI * 2);
  ctx.arc(w / 2 + 28, 208, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#e11d48";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(w / 2, 256, 18, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.font = "bold 14px system-ui, sans-serif";
  ctx.fillStyle = "#475569";
  ctx.fillText("知析示例人像 · 局部光线与肤色样本", 72, 452);
  return canvas.toDataURL("image/png");
}

type BeautyTab = "profile" | "recommend" | "outfit" | "makeup" | "camera";

interface BeautyProfileForm {
  gender: string;
  height: string;
  weight: string;
  bust: string;
  waist: string;
  hip: string;
  skinTone: string;
  faceShape: string;
  preferences: string[];
  customPreference: string;
}

interface CamRecord {
  id: string;
  scene: string;
  skinTone: string;
  faceShape: string;
  trend: string;
  tip: string;
  createdAt: number;
}

const STYLE_OPTIONS = [
  { value: "casual", label: "休闲", emoji: "👕" },
  { value: "business", label: "商务", emoji: "👔" },
  { value: "sporty", label: "运动", emoji: "🏃" },
  { value: "sweet", label: "甜美", emoji: "🌸" },
  { value: "cool", label: "酷帅", emoji: "🖤" },
  { value: "elegant", label: "优雅", emoji: "💃" },
  { value: "retro", label: "复古", emoji: "📻" },
  { value: "street", label: "街头", emoji: "🎸" },
];

const CITIES = [
  { name: "北京", lat: 39.9042, lon: 116.4074, temp: 22, cond: "晴朗", rain: false },
  { name: "上海", lat: 31.2304, lon: 121.4737, temp: 24, cond: "多云", rain: false },
  { name: "广州", lat: 23.1291, lon: 113.2644, temp: 29, cond: "微湿", rain: false },
  { name: "深圳", lat: 22.5431, lon: 114.0579, temp: 28, cond: "阵雨", rain: true },
  { name: "杭州", lat: 30.2741, lon: 120.1551, temp: 23, cond: "小雨", rain: true },
  { name: "成都", lat: 30.5728, lon: 104.0668, temp: 21, cond: "阴间多云", rain: false },
];

const SCENES = BEAUTY_SCENES;

function analyzeImagePixels(imgSrc: string, gender: BeautyGender = "female"): Promise<BeautyAnalysisResult> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = 64;
        const h = Math.max(32, Math.round((img.height / Math.max(1, img.width)) * w));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(classifySkinToneAndFace(185, 165, 150, 0.92, gender));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(Math.floor(w * 0.25), Math.floor(h * 0.2), Math.floor(w * 0.5), Math.floor(h * 0.5)).data;
        let r = 0;
        let g = 0;
        let b = 0;
        const n = Math.max(1, data.length / 4);
        for (let i = 0; i < data.length; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
        const ratio = img.width / Math.max(1, img.height);
        resolve(classifySkinToneAndFace(r / n, g / n, b / n, ratio, gender));
      } catch {
        resolve(classifySkinToneAndFace(185, 165, 150, 0.92, gender));
      }
    };
    img.onerror = () => resolve(classifySkinToneAndFace(185, 165, 150, 0.92, gender));
    img.src = imgSrc;
  });
}

export default function BeautyPage() {
  const { sessionId } = useAuthSession();
  const [tab, setTab] = useState<BeautyTab>(() => {
    if (typeof window === "undefined") return "profile";
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "profile" || t === "recommend" || t === "outfit" || t === "makeup" || t === "camera"
      ? t
      : "profile";
  });

  // 1. Profile state
  const [form, setForm] = useState<BeautyProfileForm>(() => {
    const base: BeautyProfileForm = {
      gender: "female",
      height: "165",
      weight: "53",
      bust: "",
      waist: "",
      hip: "",
      skinTone: "自然中性",
      faceShape: "鹅蛋脸",
      preferences: ["casual", "elegant"],
      customPreference: "",
    };
    if (typeof window === "undefined") return base;
    try {
      const sid = readAuthSession().sessionId || "anon";
      const saved = localStorage.getItem(`zhixi-beauty-profile:${sid}`);
      if (saved) return { ...base, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return base;
  });
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileAiLoading, setProfileAiLoading] = useState(false);
  const [profileAiRole, setProfileAiRole] = useState("");
  const [profileAiReply, setProfileAiReply] = useState("");
  const [profileAiKws, setProfileAiKws] = useState<string[]>([]);

  // 2. Outfit state
  const [cityIdx, setCityIdx] = useState(0);
  const [scene, setScene] = useState<string>(SCENES[0]);
  const [weatherState, setWeatherState] = useState(() => {
    const snap = buildFallbackWeatherSnapshot(CITIES[0].name);
    return { temp: snap.temp, cond: snap.desc, rain: snap.isRain };
  });
  const [outfitAiRole, setOutfitAiRole] = useState("");
  const [outfitAiReply, setOutfitAiReply] = useState("");
  const [outfitAiKws, setOutfitAiKws] = useState<string[]>([]);
  const [outfitAiLoading, setOutfitAiLoading] = useState(false);

  // 3. Makeup / Grooming state
  const [makeupPreview, setMakeupPreview] = useState<string | null>(null);
  const [makeupAnalyzing, setMakeupAnalyzing] = useState(false);
  const [makeupRes, setMakeupRes] = useState<BeautyAnalysisResult | null>(null);
  const [makeupAiRole, setMakeupAiRole] = useState("");
  const [makeupAiSteps, setMakeupAiSteps] = useState("");
  const [makeupAiKws, setMakeupAiKws] = useState<string[]>([]);
  const [selectedTrendName, setSelectedTrendName] = useState<string>("纯欲蜜桃妆");
  const makeupFileRef = useRef<HTMLInputElement>(null);

  // 4. Smart Recommend (AI 识别身材/脸型/喜好 -> 提炼关键词 -> 抖音/小红书/B站检索)
  const [recLoading, setRecLoading] = useState(false);
  const [recSearchingKw, setRecSearchingKw] = useState(false);
  const [recError, setRecError] = useState("");
  const [recResult, setRecResult] = useState<BeautySmartRecommendResponse | null>(null);
  const [recTutorials, setRecTutorials] = useState<BeautySocialTutorial[]>([]);
  const [recPlatformCounts, setRecPlatformCounts] = useState<Record<string, number>>({});
  const [recPlatformFilter, setRecPlatformFilter] = useState<"all" | "douyin" | "xiaohongshu" | "bilibili" | "web">("all");
  const [recActiveKeyword, setRecActiveKeyword] = useState("");
  const [recCustomKw, setRecCustomKw] = useState("");
  const [copiedKw, setCopiedKw] = useState("");
  const recPhotoFileRef = useRef<HTMLInputElement>(null);

  // 5. Camera state
  const videoRef = useRef<HTMLVideoElement>(null);
  const camCanvasRef = useRef<HTMLCanvasElement>(null);
  const camFileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [camPhotoUrl, setCamPhotoUrl] = useState("");
  const [camScene, setCamScene] = useState("答辩展示日常妆容与得体穿搭");
  const [camLoading, setCamLoading] = useState(false);
  const [camError, setCamError] = useState("");
  const [camAnalysis, setCamAnalysis] = useState<BeautyAnalysisResult | null>(null);
  const [camAiRole, setCamAiRole] = useState("");
  const [camAiAdvice, setCamAiAdvice] = useState("");
  const [camAiKws, setCamAiKws] = useState<string[]>([]);
  const [camHistory, setCamHistory] = useState<CamRecord[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const sid = readAuthSession().sessionId || "anon";
      const hist = localStorage.getItem(`zhixi_beauty_cam_history:${sid}`);
      if (hist) return JSON.parse(hist) as CamRecord[];
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    const syncTab = () => {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "profile" || t === "recommend" || t === "outfit" || t === "makeup" || t === "camera") {
        setTab(t);
      }
    };
    window.addEventListener("popstate", syncTab);
    return () => {
      window.removeEventListener("popstate", syncTab);
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  // Load cached Open-Meteo weather when city changes
  useEffect(() => {
    let cancelled = false;
    const c = CITIES[cityIdx] || CITIES[0];
    void fetchCityWeatherCached(c.name).then((snap) => {
      if (cancelled) return;
      setWeatherState({ temp: snap.temp, cond: snap.desc, rain: snap.isRain });
    });
    return () => {
      cancelled = true;
    };
  }, [cityIdx]);

  const selectCity = (idx: number) => {
    const c = CITIES[idx] || CITIES[0];
    const presetSnap = buildFallbackWeatherSnapshot(c.name);
    setCityIdx(idx);
    setOutfitAiReply("");
    setWeatherState({ temp: presetSnap.temp, cond: presetSnap.desc, rain: presetSnap.isRain });
  };

  const activeGender: BeautyGender = form.gender === "male" ? "male" : "female";
  const activeTrends = useMemo(() => getTrendsForGender(activeGender), [activeGender]);
  const effectiveTrendName = useMemo(
    () => (activeTrends.some((t) => t.name === selectedTrendName) ? selectedTrendName : activeTrends[0].name),
    [activeTrends, selectedTrendName]
  );

  const bmiInfo = useMemo(
    () => computeBmiSummary(Number(form.height), Number(form.weight)),
    [form.height, form.weight]
  );

  const bodyShapeInfo = useMemo(
    () =>
      classifyBodyShape(
        Number(form.height),
        Number(form.weight),
        Number(form.bust),
        Number(form.waist),
        Number(form.hip)
      ),
    [form.height, form.weight, form.bust, form.waist, form.hip]
  );

  const persistForm = useCallback(
    (nextForm: BeautyProfileForm) => {
      try {
        const sid = sessionId || readAuthSession().sessionId || "anon";
        localStorage.setItem(`zhixi-beauty-profile:${sid}`, JSON.stringify(nextForm));
      } catch {
        // ignore
      }
    },
    [sessionId]
  );

  const updateGender = (nextGender: BeautyGender) => {
    const nextForm = { ...form, gender: nextGender };
    setForm(nextForm);
    persistForm(nextForm);
    setSelectedTrendName(getTrendsForGender(nextGender)[0].name);
    setOutfitAiReply("");
    setMakeupAiSteps("");
    setProfileAiReply("");
    if (makeupPreview) {
      void analyzeImagePixels(makeupPreview, nextGender).then((res) => setMakeupRes(res));
    }
  };

  const buildWeatherSummary = useCallback(() => {
    const c = CITIES[cityIdx] || CITIES[0];
    return `${c.name} ${Math.round(weatherState.temp)}°C ${weatherState.cond}${weatherState.rain ? "（有雨）" : ""}`;
  }, [cityIdx, weatherState]);

  const runSmartRecommend = useCallback(
    async (overridePhoto?: BeautyAnalysisResult | null, overrideForm?: BeautyProfileForm) => {
      if (recLoading) return;
      setRecLoading(true);
      setRecError("");
      setRecPlatformFilter("all");
      const curForm = overrideForm ?? form;
      try {
        persistForm(curForm);
        const photo = overridePhoto ?? makeupRes ?? camAnalysis;
        const prefLabels = curForm.preferences.map(
          (p) => STYLE_OPTIONS.find((s) => s.value === p)?.label || p
        );
        const res = await beautyApi.smartRecommend({
          gender: curForm.gender,
          height: Number(curForm.height) || undefined,
          weight: Number(curForm.weight) || undefined,
          bust: Number(curForm.bust) || undefined,
          waist: Number(curForm.waist) || undefined,
          hip: Number(curForm.hip) || undefined,
          skin_tone: photo?.skinTone || curForm.skinTone,
          face_shape: photo?.faceShape || curForm.faceShape,
          preferences: prefLabels,
          custom_preference: curForm.customPreference.trim(),
          scene,
          weather_summary: buildWeatherSummary(),
          photo_analysis: photo
            ? {
                skinTone: photo.skinTone,
                faceShape: photo.faceShape,
                recommendedTrend: photo.recommendedTrend.name,
              }
            : null,
          platforms: ["bilibili", "douyin", "xiaohongshu", "web"],
          session_id: sessionId,
        });
        setRecResult(res);
        setRecTutorials(res.tutorials || []);
        setRecPlatformCounts(res.platform_counts || {});
        setRecActiveKeyword("");
      } catch (e) {
        setRecError(e instanceof Error ? e.message : "AI 识别与跨社媒检索失败，请稍后重试");
      } finally {
        setRecLoading(false);
      }
    },
    [recLoading, form, persistForm, makeupRes, camAnalysis, scene, buildWeatherSummary, sessionId]
  );

  useAgentCommand("/beauty", (cmd) => {
    if (cmd.action === "smart_recommend" || cmd.action === "auto") {
      setTab("recommend");
      void runSmartRecommend();
    } else if (
      cmd.payload?.tab === "profile" ||
      cmd.payload?.tab === "recommend" ||
      cmd.payload?.tab === "outfit" ||
      cmd.payload?.tab === "makeup" ||
      cmd.payload?.tab === "camera"
    ) {
      setTab(cmd.payload.tab);
    }
  });

  const searchByKeyword = useCallback(
    async (keyword: string, category = "makeup") => {
      const clean = keyword.trim();
      if (!clean || recSearchingKw) return;
      setRecSearchingKw(true);
      setRecError("");
      setRecActiveKeyword(clean);
      setRecPlatformFilter("all");
      try {
        const res = await beautyApi.socialSearch({
          keyword: clean,
          category,
          platforms: ["bilibili", "douyin", "xiaohongshu", "web"],
        });
        setRecTutorials(res.tutorials || []);
        setRecPlatformCounts(res.platform_counts || {});
      } catch (e) {
        setRecError(e instanceof Error ? e.message : "关键词搜教程失败，请稍后重试");
      } finally {
        setRecSearchingKw(false);
      }
    },
    [recSearchingKw]
  );

  const outfits = useMemo(
    () => generateOutfitsForWeather(weatherState.temp, weatherState.cond, weatherState.rain, scene, activeGender),
    [weatherState, scene, activeGender]
  );

  const saveProfile = () => {
    persistForm(form);
    setProfileSaved(true);
    setTimeout(() => setProfileSaved(false), 2000);
  };

  const togglePref = (val: string) => {
    setForm((prev) => ({
      ...prev,
      preferences: prev.preferences.includes(val)
        ? prev.preferences.filter((p) => p !== val)
        : [...prev.preferences, val],
    }));
  };

  const jumpToSocialSearch = (kw: string, category = "outfit") => {
    setTab("recommend");
    setRecCustomKw(kw);
    void searchByKeyword(kw, category);
  };

  const askProfileAdvice = async () => {
    if (profileAiLoading) return;
    setProfileAiLoading(true);
    setProfileAiReply("");
    const prefLabels = form.preferences.map((p) => STYLE_OPTIONS.find((s) => s.value === p)?.label || p);
    const photo = makeupRes ?? camAnalysis;
    try {
      persistForm(form);
      const res = await beautyApi.tabAdvice({
        mode: "profile",
        gender: activeGender,
        scene,
        height: Number(form.height) || undefined,
        weight: Number(form.weight) || undefined,
        bust: Number(form.bust) || undefined,
        waist: Number(form.waist) || undefined,
        hip: Number(form.hip) || undefined,
        skin_tone: photo?.skinTone || form.skinTone,
        face_shape: photo?.faceShape || form.faceShape,
        preferences: prefLabels,
        custom_preference: form.customPreference.trim(),
        weather_summary: buildWeatherSummary(),
      });
      setProfileAiRole(res.role_title);
      setProfileAiReply(res.advice);
      setProfileAiKws(res.suggested_keywords || []);
    } catch {
      setProfileAiReply(`当前已记录 ${bodyShapeInfo.bodyShape}（${bodyShapeInfo.heightTier}），可前往「智慧穿搭」或「AI 智能推荐」获取专属方案。`);
    } finally {
      setProfileAiLoading(false);
    }
  };

  const askOutfitAdvice = async () => {
    if (outfitAiLoading) return;
    setOutfitAiLoading(true);
    setOutfitAiReply("");
    const prefLabels = form.preferences.map((p) => STYLE_OPTIONS.find((s) => s.value === p)?.label || p);
    const photo = makeupRes ?? camAnalysis;
    try {
      const res = await beautyApi.tabAdvice({
        mode: "outfit",
        gender: activeGender,
        scene,
        height: Number(form.height) || undefined,
        weight: Number(form.weight) || undefined,
        bust: Number(form.bust) || undefined,
        waist: Number(form.waist) || undefined,
        hip: Number(form.hip) || undefined,
        skin_tone: photo?.skinTone || form.skinTone,
        face_shape: photo?.faceShape || form.faceShape,
        preferences: prefLabels,
        custom_preference: form.customPreference.trim(),
        weather_summary: buildWeatherSummary(),
      });
      setOutfitAiRole(res.role_title);
      setOutfitAiReply(res.advice);
      setOutfitAiKws(res.suggested_keywords || []);
    } catch {
      setOutfitAiReply("推荐选择利落修身内搭搭配防风外套，保持清晰腰线与同色系呼应。");
    } finally {
      setOutfitAiLoading(false);
    }
  };

  const runMakeupAnalysis = async (url: string) => {
    if (!url) return;
    setMakeupPreview(url);
    setMakeupAnalyzing(true);
    setMakeupAiSteps("");

    const analysis = await analyzeImagePixels(url, activeGender);
    setMakeupRes(analysis);
    const prefLabels = form.preferences.map((p) => STYLE_OPTIONS.find((s) => s.value === p)?.label || p);
    try {
      const res = await beautyApi.tabAdvice({
        mode: "makeup",
        gender: activeGender,
        scene,
        height: Number(form.height) || undefined,
        weight: Number(form.weight) || undefined,
        skin_tone: analysis.skinTone,
        face_shape: analysis.faceShape,
        preferences: prefLabels,
        custom_preference: form.customPreference.trim(),
        selected_trend: analysis.recommendedTrend.name,
        photo_analysis: {
          skinTone: analysis.skinTone,
          faceShape: analysis.faceShape,
          recommendedTrend: analysis.recommendedTrend.name,
        },
      });
      setMakeupAiRole(res.role_title);
      setMakeupAiSteps(res.advice || analysis.recommendedTrend.highlights);
      setMakeupAiKws(res.suggested_keywords || []);
    } catch {
      setMakeupAiSteps(analysis.recommendedTrend.highlights);
    } finally {
      setMakeupAnalyzing(false);
    }
  };

  const handleMakeupUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await runMakeupAnalysis(URL.createObjectURL(file));
  };

  const startCamera = async () => {
    setCamError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
    } catch {
      setCamError("当前环境未授权或无可用摄像头，可直接点击「上传照片」体验实时像素与 AI 分析。");
    }
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setCameraOn(false);
  };

  const capturePhoto = () => {
    const v = videoRef.current;
    const c = camCanvasRef.current;
    if (!v || !c) return;
    c.width = v.videoWidth || 960;
    c.height = v.videoHeight || 540;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((blob) => {
      if (!blob) return;
      setCamPhotoUrl(URL.createObjectURL(blob));
      setCamAnalysis(null);
      stopCamera();
    }, "image/jpeg", 0.9);
  };

  const runCameraAnalyze = async (overrideUrl?: string) => {
    const targetUrl = overrideUrl || camPhotoUrl;
    if (!targetUrl || camLoading) return;
    setCamLoading(true);
    setCamError("");
    try {
      const analysis = await analyzeImagePixels(targetUrl, activeGender);
      setCamAnalysis(analysis);
      const prefLabels = form.preferences.map((p) => STYLE_OPTIONS.find((s) => s.value === p)?.label || p);
      try {
        const res = await beautyApi.tabAdvice({
          mode: "camera",
          gender: activeGender,
          scene,
          height: Number(form.height) || undefined,
          weight: Number(form.weight) || undefined,
          skin_tone: analysis.skinTone,
          face_shape: analysis.faceShape,
          preferences: prefLabels,
          custom_preference: form.customPreference.trim(),
          selected_trend: analysis.recommendedTrend.name,
          photo_analysis: {
            skinTone: analysis.skinTone,
            faceShape: analysis.faceShape,
            brightnessLabel: analysis.brightnessLabel,
            recommendedTrend: analysis.recommendedTrend.name,
          },
        });
        setCamAiRole(res.role_title);
        setCamAiAdvice(res.advice || analysis.lightingTip);
        setCamAiKws(res.suggested_keywords || []);
      } catch {
        setCamAiAdvice(analysis.lightingTip);
      }

      const rec: CamRecord = {
        id: `${Date.now()}`,
        scene: camScene,
        skinTone: analysis.skinTone,
        faceShape: analysis.faceShape,
        trend: analysis.recommendedTrend.name,
        tip: analysis.lightingTip,
        createdAt: Date.now(),
      };
      setCamHistory((prev) => {
        const next = [rec, ...prev].slice(0, 5);
        try {
          const sid = sessionId || readAuthSession().sessionId || "anon";
          localStorage.setItem(`zhixi_beauty_cam_history:${sid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch {
      setCamError("视觉分析过程中出现异常，请重新尝试。");
    } finally {
      setCamLoading(false);
    }
  };

  return (
    <FeatureShell title="美美空间" subtitle="个人形象档案 · 天气感知穿搭 · AI 妆容与实时相机分析">
      <div className="lx-page">
        <div className="lx-studio-subbar">
          <div className="lx-tabs" role="tablist" aria-label="美美空间功能切换">
            {([
              ["profile", "👤 形象档案"],
              ["recommend", "✨ AI 智能推荐"],
              ["outfit", "👗 智慧穿搭"],
              ["makeup", activeGender === "male" ? "🪒 AI 男士理容" : "💋 AI 妆容"],
              ["camera", "📷 实时相机"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                data-testid={`beauty-tab-${key}`}
                aria-selected={tab === key}
                className={`lx-tab${tab === key ? " is-active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="lx-muted-note">{bmiInfo.label}</span>
        </div>

        {/* 全区共享：性别 × 场合 × 实况档案控制条 */}
        <div
          className="lx-card"
          style={{
            padding: "10px 14px",
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className="lx-muted-note">性别视角：</span>
            <button
              type="button"
              data-testid="beauty-global-gender-female"
              className={`lx-chip${activeGender === "female" ? " is-active" : ""}`}
              onClick={() => updateGender("female")}
            >
              👩 女生模式
            </button>
            <button
              type="button"
              data-testid="beauty-global-gender-male"
              className={`lx-chip${activeGender === "male" ? " is-active" : ""}`}
              onClick={() => updateGender("male")}
            >
              👨 男生模式
            </button>
            <span className="lx-muted-note" style={{ marginLeft: 8 }}>当前场合：</span>
            <select
              aria-label="选择具体场合"
              data-testid="beauty-scene-select"
              value={scene}
              onChange={(e) => {
                setScene(e.target.value);
                setOutfitAiReply("");
                setProfileAiReply("");
              }}
              style={{
                padding: "5px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--surface)",
                color: "var(--text)",
                fontSize: 13,
              }}
            >
              {SCENES.map((sc) => (
                <option key={sc} value={sc}>
                  {sc}
                </option>
              ))}
            </select>
          </div>
          <div className="lx-muted-note" style={{ fontSize: 12 }}>
            实况档案：{activeGender === "male" ? "男生" : "女生"} · {bodyShapeInfo.bodyShape} ·{" "}
            {makeupRes?.faceShape || camAnalysis?.faceShape || form.faceShape} · {buildWeatherSummary()}
          </div>
        </div>

        {/* Tab 1: 个人形象档案 */}
        {tab === "profile" && (
          <div className="lx-beauty-single">
            <section className="lx-card">
              <h3>个人形象档案（本地持久保存 · 用于穿搭与妆容精准匹配）</h3>
              <div className="lx-beauty-gender-row">
                {[
                  { value: "female", label: "女生", emoji: "👩" },
                  { value: "male", label: "男生", emoji: "👨" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`lx-beauty-gender-btn${form.gender === opt.value ? " is-active" : ""}`}
                    onClick={() => setForm((p) => ({ ...p, gender: opt.value }))}
                  >
                    <span>{opt.emoji}</span>
                    <strong>{opt.label}</strong>
                  </button>
                ))}
              </div>

              <div className="lx-beauty-form-grid">
                {[
                  { field: "height", label: "身高 (cm)", placeholder: "165" },
                  { field: "weight", label: "体重 (kg)", placeholder: "53" },
                  { field: "bust", label: "胸围 (cm)", placeholder: "86" },
                  { field: "waist", label: "腰围 (cm)", placeholder: "66" },
                  { field: "hip", label: "臀围 (cm)", placeholder: "90" },
                  { field: "skinTone", label: "肤色特征", placeholder: "自然偏白 / 暖黄皮" },
                ].map(({ field, label, placeholder }) => (
                  <label key={field} className="lx-field">
                    <span>{label}</span>
                    <input
                      type="text"
                      value={form[field as keyof BeautyProfileForm] as string}
                      placeholder={placeholder}
                      onChange={(e) => setForm((p) => ({ ...p, [field]: e.target.value }))}
                    />
                  </label>
                ))}
                <label className="lx-field">
                  <span>脸型轮廓</span>
                  <select
                    aria-label="脸型轮廓"
                    value={form.faceShape}
                    onChange={(e) => setForm((p) => ({ ...p, faceShape: e.target.value }))}
                  >
                    <option value="鹅蛋脸">鹅蛋脸（均衡通用）</option>
                    <option value="圆脸型">圆脸型（适合拉长修饰）</option>
                    <option value="长脸型">长脸型（适合横向平衡）</option>
                    <option value="菱形脸">菱形脸（适合柔和颧骨）</option>
                    <option value="方形脸">方形脸（适合柔和下颌）</option>
                    <option value="不确定">暂不确定（待AI测算）</option>
                  </select>
                </label>
              </div>

              <div className="lx-field" style={{ marginTop: 14 }}>
                <span>日常穿搭风格偏好</span>
                <div className="lx-pill-group">
                  {STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`lx-chip${form.preferences.includes(opt.value) ? " is-active" : ""}`}
                      onClick={() => togglePref(opt.value)}
                    >
                      {opt.emoji} {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lx-btn-row" style={{ marginTop: 18 }}>
                <button type="button" className="btn btn-primary" onClick={saveProfile}>
                  {profileSaved ? "✓ 已保存形象档案" : "保存形象档案"}
                </button>
                <button
                  type="button"
                  data-testid="beauty-profile-ai-btn"
                  className="btn btn-outline"
                  disabled={profileAiLoading}
                  onClick={() => void askProfileAdvice()}
                >
                  {profileAiLoading ? "形象顾问评估中…" : "✨ AI 档案建档评估"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setTab("recommend");
                    void runSmartRecommend();
                  }}
                >
                  ✨ AI 识别并搜抖音/小红书教程 →
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setTab("outfit")}>
                  查看匹配穿搭 →
                </button>
              </div>
              {profileAiReply && (
                <div className="lx-reply" style={{ marginTop: 14, whiteSpace: "normal" }}>
                  {profileAiRole && (
                    <div className="lx-poster-badge" style={{ marginBottom: 8 }}>
                      {profileAiRole}
                    </div>
                  )}
                  <RichMarkdown content={profileAiReply} />
                  {profileAiKws.length > 0 && (
                    <div className="lx-pill-group" style={{ marginTop: 10 }}>
                      {profileAiKws.map((kw) => (
                        <button
                          key={kw}
                          type="button"
                          className="lx-chip"
                          onClick={() => jumpToSocialSearch(kw, "outfit")}
                        >
                          🔎 搜：{kw}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Tab 2: AI 智能推荐（识别身材/脸型/喜好 -> 提炼关键词 -> 抖音/小红书/B站搜教程） */}
        {tab === "recommend" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. AI 识别身材 / 脸型 / 个人喜好</h3>

              <div className="lx-pipe-telemetry">
                <div className="lx-pipe-tele-card">
                  <span>身型初判</span>
                  <strong>{bodyShapeInfo.bodyShape}</strong>
                </div>
                <div className="lx-pipe-tele-card">
                  <span>脸型轮廓</span>
                  <strong>{makeupRes?.faceShape || camAnalysis?.faceShape || form.faceShape}</strong>
                </div>
                <div className="lx-pipe-tele-card">
                  <span>肤色倾向</span>
                  <strong>{makeupRes?.skinTone || camAnalysis?.skinTone || form.skinTone}</strong>
                </div>
              </div>

              <p className="lx-muted-note" style={{ margin: 0, lineHeight: 1.5 }}>
                {activeGender === "male" ? "👨 男生" : "👩 女生"} · 场合「{scene}」 · 身高 {form.height || "--"} cm · 体重{" "}
                {form.weight || "--"} kg（{bodyShapeInfo.heightTier}）· {bodyShapeInfo.summary}
              </p>

              <div className="lx-makeup-drop" style={{ minHeight: 170 }}>
                {makeupPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={makeupPreview} alt="智能识别人像" />
                ) : (
                  <div className="lx-empty">
                    可上传人像照片或载入示例人像让 AI 测算脸型与肤色，也可直接结合左侧身材档案与下方喜好检索教程。
                  </div>
                )}
              </div>
              <input
                ref={recPhotoFileRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const url = URL.createObjectURL(file);
                  setMakeupPreview(url);
                  const res = await analyzeImagePixels(url);
                  setMakeupRes(res);
                }}
              />
              <div className="lx-btn-row">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => recPhotoFileRef.current?.click()}>
                  📸 上传人像识别脸型/肤色
                </button>
                <button
                  type="button"
                  data-testid="beauty-rec-sample-btn"
                  className="btn btn-outline btn-sm"
                  onClick={async () => {
                    const demoUrl = createSamplePortraitDataUrl();
                    if (!demoUrl) return;
                    setMakeupPreview(demoUrl);
                    const res = await analyzeImagePixels(demoUrl, activeGender);
                    setMakeupRes(res);
                  }}
                >
                  🎭 载入示例人像识别
                </button>
              </div>

              <div className="lx-field">
                <span>穿搭与妆容风格喜好</span>
                <div className="lx-pill-group">
                  {STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`lx-chip${form.preferences.includes(opt.value) ? " is-active" : ""}`}
                      onClick={() => togglePref(opt.value)}
                    >
                      {opt.emoji} {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="lx-field">
                <span>自定义喜好与诉求（AI 将提炼关键词去抖音/小红书/B站检索）</span>
                <textarea
                  className="lx-textarea"
                  rows={3}
                  value={form.customPreference}
                  onChange={(e) => setForm((p) => ({ ...p, customPreference: e.target.value }))}
                  placeholder="例如：梨形身材想显高显瘦、喜欢韩系伪素颜日常淡妆、学生党平价早八穿搭…"
                />
              </label>

              <button
                type="button"
                data-testid="beauty-smart-recommend-btn"
                className="btn btn-primary"
                disabled={recLoading}
                onClick={() => void runSmartRecommend()}
              >
                {recLoading ? "AI 识别并检索社媒教程中…" : "✨ AI 识别并搜抖音 / 小红书 / B站教程"}
              </button>
              {recError && <div className="lx-error">{recError}</div>}
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <h3>2. AI 诊断结论 · 关键检索词 · 跨社媒教程视频</h3>
                {recResult && (
                  <span className="lx-poster-badge">
                    {recResult.provider} · {recResult.diagnosis.style_persona}
                  </span>
                )}
              </div>

              {!recResult ? (
                <div className="lx-empty">
                  点击左侧「✨ AI 识别并搜抖音 / 小红书 / B站教程」后，系统将依次执行：
                  ① 识别身材、脸型、肤色与风格喜好 → ② 提炼长尾检索关键词 → ③ 跨抖音、小红书、B站与全网搜索专属教程视频。
                </div>
              ) : (
                <div style={{ display: "grid", gap: 16 }}>
                  {/* Step 1: AI 识别与诊断结论 */}
                  <div className="lx-pipe-stage-item" style={{ padding: 14 }}>
                    <strong style={{ color: "var(--accent)" }}>
                      ① AI 识别结论：{recResult.diagnosis.body_shape}（{recResult.diagnosis.height_tier}） ·{" "}
                      {recResult.diagnosis.face_shape} · {recResult.diagnosis.skin_tone}
                    </strong>
                    <p style={{ marginTop: 6 }}>{recResult.diagnosis.summary}</p>
                    <div style={{ display: "grid", gap: 6, marginTop: 8, fontSize: 12.5 }}>
                      {recResult.styling_plan.outfit_tips.map((tip, i) => (
                        <div key={`o-${i}`}>👗 穿搭要点：{tip}</div>
                      ))}
                      {recResult.styling_plan.makeup_tips.map((tip, i) => (
                        <div key={`m-${i}`}>💋 妆容要点：{tip}</div>
                      ))}
                      {recResult.styling_plan.hair_tips.map((tip, i) => (
                        <div key={`h-${i}`}>💇 发型要点：{tip}</div>
                      ))}
                    </div>
                  </div>

                  {/* Step 2: AI 提取关键词（点击可实时重新检索） */}
                  <div>
                    <span className="lx-muted-note" style={{ display: "block", marginBottom: 8 }}>
                      ② AI 已提炼关键检索词（点击任意关键词可定向刷新抖音/小红书/B站教程）：
                    </span>
                    <div className="lx-pill-group">
                      <button
                        type="button"
                        className={`lx-chip${!recActiveKeyword ? " is-active" : ""}`}
                        onClick={() => {
                          setRecTutorials(recResult.tutorials || []);
                          setRecPlatformCounts(recResult.platform_counts || {});
                          setRecActiveKeyword("");
                        }}
                      >
                        全部综合结果
                      </button>
                      {recResult.extracted_keywords.map((kw) => (
                        <button
                          key={kw.keyword}
                          type="button"
                          className={`lx-chip${recActiveKeyword === kw.keyword ? " is-active" : ""}`}
                          disabled={recSearchingKw}
                          onClick={() => void searchByKeyword(kw.keyword, kw.category)}
                          title={kw.reason}
                        >
                          {kw.category === "makeup" ? "💋" : kw.category === "hair" ? "💇" : "👗"} {kw.keyword}
                        </button>
                      ))}
                    </div>

                    <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
                      <input
                        type="text"
                        value={recCustomKw}
                        onChange={(e) => setRecCustomKw(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && recCustomKw.trim()) {
                            void searchByKeyword(recCustomKw.trim(), "outfit");
                          }
                        }}
                        placeholder="输入任意补充关键词，实时搜抖音 / 小红书 / B站教程..."
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: "8px 12px",
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          background: "var(--surface)",
                          color: "var(--text)",
                          fontSize: 13,
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ flexShrink: 0, whiteSpace: "nowrap" }}
                        disabled={recSearchingKw || !recCustomKw.trim()}
                        onClick={() => void searchByKeyword(recCustomKw.trim(), "outfit")}
                      >
                        {recSearchingKw ? "检索中…" : "🔎 定向搜教程"}
                      </button>
                    </div>
                  </div>

                  {/* Step 3: 跨社媒教程与视频列表 */}
                  <div>
                    <div className="lx-pill-group" style={{ marginBottom: 10 }}>
                      {([
                        ["all", "全部教程"],
                        ["bilibili", "B站实拍视频"],
                        ["douyin", "抖音教程"],
                        ["xiaohongshu", "小红书笔记"],
                        ["web", "全网攻略"],
                      ] as const).map(([plat, label]) => (
                        <button
                          key={plat}
                          type="button"
                          data-testid={`beauty-filter-${plat}`}
                          className={`lx-chip${recPlatformFilter === plat ? " is-active" : ""}`}
                          onClick={() => setRecPlatformFilter(plat)}
                        >
                          {label} ({recPlatformCounts[plat] ?? 0})
                        </button>
                      ))}
                    </div>

                    <div style={{ display: "grid", gap: 10 }}>
                      {recTutorials
                        .filter((t) => recPlatformFilter === "all" || t.platform === recPlatformFilter)
                        .map((item, idx) => {
                          const platColor =
                            item.platform === "douyin"
                              ? "#fe2c55"
                              : item.platform === "xiaohongshu"
                                ? "#ff2442"
                                : item.platform === "bilibili"
                                  ? "#00a1d6"
                                  : "#10b981";
                          return (
                            <article
                              key={`${item.platform}-${item.url}-${idx}`}
                              className="lx-pipe-stage-item"
                              style={{
                                display: "flex",
                                gap: 12,
                                alignItems: "flex-start",
                                padding: 12,
                                borderLeft: `3px solid ${platColor}`,
                              }}
                            >
                              {item.cover && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={item.cover}
                                  alt={item.title}
                                  referrerPolicy="no-referrer"
                                  style={{
                                    width: 118,
                                    height: 74,
                                    objectFit: "cover",
                                    borderRadius: 8,
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                  <span
                                    style={{
                                      fontSize: 11,
                                      fontWeight: 700,
                                      padding: "2px 8px",
                                      borderRadius: 999,
                                      background: `${platColor}22`,
                                      color: platColor,
                                    }}
                                  >
                                    {item.platform_label}
                                  </span>
                                  <strong style={{ fontSize: 13.5 }}>{item.title}</strong>
                                </div>
                                <p style={{ margin: "5px 0", fontSize: 12, opacity: 0.85 }}>
                                  {item.author}
                                  {item.duration ? ` · 时长 ${item.duration}` : ""}
                                  {item.play_count ? ` · ${item.play_count.toLocaleString()} 播放` : ""}
                                  {` · ${item.description}`}
                                </p>
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="lx-chip is-active"
                                    style={{ textDecoration: "none", fontSize: 12 }}
                                  >
                                    {item.platform === "douyin"
                                      ? "打开抖音搜视频 ↗"
                                      : item.platform === "xiaohongshu"
                                        ? "打开小红书搜笔记 ↗"
                                        : item.platform === "bilibili"
                                          ? "去 B站观看教程 ↗"
                                          : "查看图文攻略 ↗"}
                                  </a>
                                  <button
                                    type="button"
                                    className="lx-chip"
                                    style={{ fontSize: 12 }}
                                    onClick={() => {
                                      void navigator.clipboard?.writeText(item.keyword).catch(() => {});
                                      setCopiedKw(item.keyword);
                                      setTimeout(() => setCopiedKw(""), 1800);
                                    }}
                                  >
                                    {copiedKw === item.keyword ? "✓ 已复制搜词" : "复制检索词"}
                                  </button>
                                  {item.bvid && (
                                    <Link
                                      href={`/compile?bvid=${encodeURIComponent(item.bvid)}&title=${encodeURIComponent(item.title)}`}
                                      className="lx-chip"
                                      style={{ textDecoration: "none", fontSize: 12 }}
                                    >
                                      去视频编译入库 ✦
                                    </Link>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Tab 2: 智慧穿搭 */}
        {tab === "outfit" && (
          <div style={{ display: "grid", gap: 16 }}>
            <section className="lx-card">
              <div className="lx-beauty-filter-row">
                <div>
                  <span className="lx-muted-note" style={{ display: "block", marginBottom: 6 }}>
                    城市实时天气 ({weatherState.temp}°C · {weatherState.cond})
                  </span>
                  <div className="lx-pill-group">
                    {CITIES.map((c, idx) => (
                      <button
                        key={c.name}
                        type="button"
                        className={`lx-chip${cityIdx === idx ? " is-active" : ""}`}
                        onClick={() => selectCity(idx)}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="lx-muted-note" style={{ display: "block", marginBottom: 6 }}>
                    出行与校园场景
                  </span>
                  <div className="lx-pill-group">
                    {SCENES.map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        className={`lx-chip${scene === sc ? " is-active" : ""}`}
                        onClick={() => setScene(sc)}
                      >
                        {sc}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  type="button"
                  data-testid="beauty-outfit-ai-btn"
                  className="btn btn-primary btn-sm"
                  disabled={outfitAiLoading}
                  onClick={() => void askOutfitAdvice()}
                >
                  {outfitAiLoading ? "穿搭师定制中…" : `✨ 让穿搭师定制（${activeGender === "male" ? "男生" : "女生"} · ${scene}）`}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setTab("recommend");
                    void runSmartRecommend();
                  }}
                >
                  🔎 去搜「{scene}」抖音/小红书穿搭教程 →
                </button>
                <span className="lx-muted-note">已按性别、场合与实时雨雪温差过滤单品</span>
              </div>

              {outfitAiReply && (
                <div className="lx-reply" style={{ marginTop: 14, whiteSpace: "normal" }}>
                  {outfitAiRole && (
                    <div className="lx-poster-badge" style={{ marginBottom: 8 }}>
                      {outfitAiRole}
                    </div>
                  )}
                  <RichMarkdown content={outfitAiReply} />
                  {outfitAiKws.length > 0 && (
                    <div className="lx-pill-group" style={{ marginTop: 10 }}>
                      {outfitAiKws.map((kw) => (
                        <button
                          key={kw}
                          type="button"
                          className="lx-chip"
                          onClick={() => jumpToSocialSearch(kw, "outfit")}
                        >
                          🔎 搜：{kw}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="lx-beauty-outfit-grid">
              {outfits.map((o) => (
                <article key={o.id} className="lx-card lx-outfit-card">
                  <div className="lx-outfit-head">
                    <strong style={{ color: o.color }}>{o.style}</strong>
                    <span className="lx-chip">{o.weather}</span>
                  </div>
                  <div className="lx-muted-note">适配场景：{o.scene}</div>
                  <ul>
                    {o.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </section>
          </div>
        )}

        {/* Tab 3: AI 妆容分析 */}
        {tab === "makeup" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. 上传人像照片</h3>
              <div className="lx-makeup-drop">
                {makeupPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={makeupPreview} alt="妆容分析预览" />
                ) : (
                  <div className="lx-empty">点击下方按钮上传人像照片，将在浏览器本地执行肤色与画幅比例测算，并匹配小析上妆步骤。</div>
                )}
              </div>
              <input ref={makeupFileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleMakeupUpload} />
              <div className="lx-btn-row">
                <button type="button" className="btn btn-primary" disabled={makeupAnalyzing} onClick={() => makeupFileRef.current?.click()}>
                  {makeupAnalyzing ? "测算分析中…" : "📸 上传照片分析"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={makeupAnalyzing}
                  onClick={() => {
                    const demoUrl = createSamplePortraitDataUrl();
                    if (demoUrl) void runMakeupAnalysis(demoUrl);
                  }}
                >
                  🎭 载入示例人像体验
                </button>
                <button
                  type="button"
                  data-testid="makeup-jump-social-btn"
                  className="btn btn-outline"
                  onClick={() => {
                    setTab("recommend");
                    void runSmartRecommend();
                  }}
                >
                  ✨ 按身材/脸型/喜好搜抖音小红书教程 →
                </button>
              </div>

              <div style={{ marginTop: 10 }}>
                <span className="lx-muted-note" style={{ display: "block", marginBottom: 8 }}>
                  {activeGender === "male"
                    ? "男士热门理容与精神仪容库（点击查看要点）"
                    : "热门妆容灵感趋势库（点击查看要点，无需照片也可先看）"}
                </span>
                <div className="lx-trend-grid">
                  {activeTrends.map((t) => {
                    const active = effectiveTrendName === t.name;
                    return (
                      <button
                        key={t.name}
                        type="button"
                        className={`lx-trend-card${active ? " is-active" : ""}`}
                        style={{
                          borderColor: active ? t.color : `${t.color}44`,
                          boxShadow: active ? `0 0 0 1px ${t.color}` : undefined,
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                        onClick={() => setSelectedTrendName(t.name)}
                      >
                        <strong style={{ color: t.color }}>{t.name}</strong>
                        <span>适合 {t.match}</span>
                        <small>{t.style}</small>
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const activeTrend =
                    activeTrends.find((t) => t.name === effectiveTrendName) || activeTrends[0];
                  return (
                    <div
                      role="status"
                      style={{
                        marginTop: 10,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: `1px solid ${activeTrend.color}44`,
                        background: "var(--surface)",
                        fontSize: 12,
                        lineHeight: 1.6,
                      }}
                    >
                      <strong style={{ color: activeTrend.color }}>{activeTrend.name}</strong>
                      <span style={{ color: "var(--text-secondary)", marginLeft: 8 }}>
                        · {activeTrend.highlights}
                      </span>
                    </div>
                  );
                })()}
              </div>
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <h3>2. 分析结果与专属{activeGender === "male" ? "理容指南" : "上妆指南"}</h3>
                {makeupAiRole && <span className="lx-poster-badge">{makeupAiRole}</span>}
              </div>
              {!makeupRes ? (
                <div className="lx-empty">
                  上传照片或载入示例人像后，这里将按当前「{activeGender === "male" ? "男生" : "女生"} · {scene}」视角展示肤色判别、脸型估计与 4 步指导。
                </div>
              ) : (
                <div style={{ display: "grid", gap: 14 }}>
                  <div className="lx-pipe-telemetry">
                    <div className="lx-pipe-tele-card">
                      <span>肤色判定</span>
                      <strong>{makeupRes.skinTone}</strong>
                    </div>
                    <div className="lx-pipe-tele-card">
                      <span>脸型估计</span>
                      <strong>{makeupRes.faceShape}</strong>
                    </div>
                    <div className="lx-pipe-tele-card">
                      <span>{activeGender === "male" ? "主推理容" : "主推妆容"}</span>
                      <strong style={{ color: makeupRes.recommendedTrend.color }}>
                        {makeupRes.recommendedTrend.name}
                      </strong>
                    </div>
                  </div>
                  {makeupAiSteps && (
                    <div className="lx-reply" style={{ whiteSpace: "normal" }}>
                      <RichMarkdown content={makeupAiSteps} />
                      {makeupAiKws.length > 0 && (
                        <div className="lx-pill-group" style={{ marginTop: 10 }}>
                          {makeupAiKws.map((kw) => (
                            <button
                              key={kw}
                              type="button"
                              className="lx-chip"
                              onClick={() => jumpToSocialSearch(kw, "makeup")}
                            >
                              🔎 搜：{kw}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="lx-btn-row">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        const next = { ...form, faceShape: makeupRes.faceShape, skinTone: makeupRes.skinTone };
                        setForm(next);
                        persistForm(next);
                        setProfileSaved(true);
                        setTimeout(() => setProfileSaved(false), 1800);
                      }}
                    >
                      📌 同步脸型与肤色到档案
                    </button>
                  </div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {makeupRes.recommendations.map((rec) => (
                      <div key={rec.name} className="lx-pipe-stage-item">
                        <strong style={{ color: rec.color }}>
                          {rec.name} · {rec.style}
                        </strong>
                        <p>{rec.highlights}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Tab 4: 实时相机分析 */}
        {tab === "camera" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. 实时镜头采集或上传照片</h3>
              <div className="lx-makeup-drop">
                {cameraOn ? (
                  <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }} />
                ) : camPhotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={camPhotoUrl} alt="已采集画面" />
                ) : (
                  <div className="lx-empty">点击「打开摄像头」实时抓拍，或点击「上传照片」进行局部光线、肤色与上镜状态分析。</div>
                )}
              </div>
              <canvas ref={camCanvasRef} style={{ display: "none" }} />
              <input
                ref={camFileRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  stopCamera();
                  setCamPhotoUrl(URL.createObjectURL(f));
                  setCamAnalysis(null);
                  setCamError("");
                }}
              />

              <div className="lx-btn-row">
                <button type="button" className="btn btn-outline btn-sm" onClick={cameraOn ? stopCamera : () => void startCamera()}>
                  {cameraOn ? "关闭摄像头" : "打开摄像头"}
                </button>
                <button type="button" className="btn btn-outline btn-sm" disabled={!cameraOn} onClick={capturePhoto}>
                  一键抓拍
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => camFileRef.current?.click()}>
                  上传照片
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={camLoading}
                  onClick={() => {
                    stopCamera();
                    const demoUrl = createSamplePortraitDataUrl();
                    if (!demoUrl) return;
                    setCamPhotoUrl(demoUrl);
                    setCamAnalysis(null);
                    setCamError("");
                    void runCameraAnalyze(demoUrl);
                  }}
                >
                  🎭 示例人像分析
                </button>
              </div>

              <label className="lx-field">
                <span>分析场景</span>
                <input type="text" value={camScene} onChange={(e) => setCamScene(e.target.value)} />
              </label>

              <button
                type="button"
                className="btn btn-primary"
                disabled={!camPhotoUrl || camLoading}
                onClick={() => void runCameraAnalyze()}
              >
                {camLoading ? "AI 形象评估中…" : "✨ 立即分析当前状态"}
              </button>
              {camError && <div className="lx-alert">{camError}</div>}
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <h3>2. 出门前上镜质检与历史留档</h3>
                {camAiRole && <span className="lx-poster-badge">{camAiRole}</span>}
              </div>
              {!camAnalysis ? (
                <div className="lx-empty">完成抓拍或上传照片后，点击「立即分析当前状态」即可获得光线、肤色及上镜细节建议。</div>
              ) : (
                <div style={{ display: "grid", gap: 12 }}>
                  <div className="lx-pipe-telemetry">
                    <div className="lx-pipe-tele-card">
                      <span>采光评分</span>
                      <strong>{camAnalysis.brightnessLabel}</strong>
                    </div>
                    <div className="lx-pipe-tele-card">
                      <span>肤色倾向</span>
                      <strong>{camAnalysis.skinTone}</strong>
                    </div>
                    <div className="lx-pipe-tele-card">
                      <span>契合风格</span>
                      <strong>{camAnalysis.recommendedTrend.name}</strong>
                    </div>
                  </div>
                  <div className="lx-reply" style={{ whiteSpace: "normal" }}>
                    <RichMarkdown content={camAiAdvice || camAnalysis.lightingTip} />
                    {camAiKws.length > 0 && (
                      <div className="lx-pill-group" style={{ marginTop: 10 }}>
                        {camAiKws.map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            className="lx-chip"
                            onClick={() => jumpToSocialSearch(kw, "hair")}
                          >
                            🔎 搜：{kw}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="lx-btn-row">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        const next = { ...form, faceShape: camAnalysis.faceShape, skinTone: camAnalysis.skinTone };
                        setForm(next);
                        persistForm(next);
                      }}
                    >
                      📌 同步本次脸型/肤色到档案
                    </button>
                  </div>
                </div>
              )}

              {camHistory.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <span className="lx-muted-note" style={{ display: "block", marginBottom: 8 }}>
                    近期形象检测记录 ({camHistory.length})
                  </span>
                  <div style={{ display: "grid", gap: 8 }}>
                    {camHistory.map((item) => (
                      <div key={item.id} className="lx-pipe-stage-item">
                        <strong>
                          {item.scene} · {item.trend}
                        </strong>
                        <p>
                          {item.skinTone} · {item.faceShape} · {item.tip}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </FeatureShell>
  );
}
