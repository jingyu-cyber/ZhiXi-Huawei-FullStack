"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as THREE from "three";
import { FEATURE_ICONS } from "@/components/FeatureIcon";
import RocketWarpOverlay, { type RocketWarpTask } from "@/components/RocketWarpOverlay";
import UniverseStarMap from "@/components/UniverseStarMap";
import {
  PLANET_ZONES,
  findZoneByPath,
  type FeatureIconKey,
  type FeatureItem,
  type PlanetThemePreset,
  type PlanetZone,
  type PlanetZoneId,
} from "@/lib/features";
import { getPlanetZone } from "@/lib/universeMap";
import {
  generateFibonacciSphere,
  projectOrbitNodes,
  stepOrbitVelocity,
} from "@/lib/planetOrbit";
import { getRouteLabel, peekBackRoute } from "@/lib/navHistory";
import { playBubblePopSound, playRocketWarpSound } from "@/lib/bubbleAudio";
import { stopSpeaking } from "@/lib/speech";
import {
  createPlanetCloudsCanvas,
  createPlanetTextureBundle,
  createSaturnRingCanvas,
  createSparkleParticleCanvas,
} from "@/lib/planetTextures";
import type { BuddyPrefs } from "@/components/BuddyProvider";

interface PlanetDockOrbProps {
  open: boolean;
  activePath: string;
  activeZoneId?: PlanetZoneId;
  onZoneChange?: (zoneId: PlanetZoneId) => void;
  prefs: BuddyPrefs;
  onSetPrefs: (patch: Partial<BuddyPrefs>) => void;
  onSelectFeature: (href: string) => void;
  onClose: () => void;
  onBackPage?: () => void;
  onLogout?: () => void;
}

interface CelestialPalette {
  core: string;
  mid: string;
  rim: string;
  glow: string;
}

const SATELLITE_THEMES: Record<FeatureIconKey, CelestialPalette> = {
  buddy: { core: "#38bdf8", mid: "#0ea5e9", rim: "#bae6fd", glow: "rgba(56, 189, 248, 0.55)" },
  graph: { core: "#a855f7", mid: "#6366f1", rim: "#e9d5ff", glow: "rgba(168, 85, 247, 0.55)" },
  compile: { core: "#fbbf24", mid: "#ea580c", rim: "#fef08a", glow: "rgba(251, 191, 36, 0.55)" },
  qa: { core: "#3b82f6", mid: "#1d4ed8", rim: "#93c5fd", glow: "rgba(59, 130, 246, 0.55)" },
  plan: { core: "#34d399", mid: "#059669", rim: "#a7f3d0", glow: "rgba(52, 211, 153, 0.55)" },
  quiz: { core: "#fb7185", mid: "#e11d48", rim: "#fecdd3", glow: "rgba(251, 113, 133, 0.55)" },
  library: { core: "#f59e0b", mid: "#7e22ce", rim: "#fde68a", glow: "rgba(217, 119, 6, 0.50)" },
  proactive: { core: "#facc15", mid: "#ca8a04", rim: "#fef08a", glow: "rgba(250, 204, 21, 0.55)" },
  harmony: { core: "#f43f5e", mid: "#be123c", rim: "#fda4af", glow: "rgba(244, 63, 94, 0.55)" },
  ppt: { core: "#fb923c", mid: "#c2410c", rim: "#fed7aa", glow: "rgba(251, 146, 60, 0.55)" },
  charts: { core: "#2dd4bf", mid: "#0f766e", rim: "#99f6e4", glow: "rgba(45, 212, 191, 0.55)" },
  literature: { core: "#60a5fa", mid: "#1e40af", rim: "#bfdbfe", glow: "rgba(96, 165, 250, 0.55)" },
  sanctuary: { core: "#f472b6", mid: "#be185d", rim: "#fbcfe8", glow: "rgba(244, 114, 182, 0.55)" },
  weather: { core: "#22d3ee", mid: "#0369a1", rim: "#a5f3fc", glow: "rgba(34, 211, 238, 0.55)" },
  garden: { core: "#84cc16", mid: "#15803d", rim: "#d9f99d", glow: "rgba(132, 204, 22, 0.55)" },
  dashboard: { core: "#14b8a6", mid: "#0f766e", rim: "#99f6e4", glow: "rgba(20, 184, 166, 0.55)" },
  sources: { core: "#ec4899", mid: "#be185d", rim: "#fbcfe8", glow: "rgba(236, 72, 153, 0.55)" },
  pipeline: { core: "#818cf8", mid: "#4338ca", rim: "#c7d2fe", glow: "rgba(129, 140, 248, 0.55)" },
  decision: { core: "#f59e0b", mid: "#b45309", rim: "#fde68a", glow: "rgba(245, 158, 11, 0.55)" },
  images: { core: "#e879f9", mid: "#a21caf", rim: "#f5d0fe", glow: "rgba(232, 121, 249, 0.55)" },
  beauty: { core: "#fb7185", mid: "#be185d", rim: "#fecdd3", glow: "rgba(251, 113, 133, 0.55)" },
};

const ATMO_RIM_COLORS: Record<PlanetThemePreset, [THREE.Color, THREE.Color]> = {
  terra: [new THREE.Color(0.22, 0.74, 0.97), new THREE.Color(0.58, 0.44, 0.98)],
  aurora: [new THREE.Color(0.2, 0.92, 0.72), new THREE.Color(0.45, 0.56, 0.99)],
  solar: [new THREE.Color(0.99, 0.75, 0.22), new THREE.Color(0.96, 0.42, 0.24)],
  nebula: [new THREE.Color(0.92, 0.45, 0.82), new THREE.Color(0.62, 0.46, 0.98)],
};

interface CosmosStar {
  rx: number;
  ry: number;
  size: number;
  depth: number;
  alpha: number;
  phase: number;
  color: string;
}

const STAR_COLORS = ["#ffffff", "#dbeafe", "#fef08a", "#e9d5ff", "#a5f3fc", "#fed7aa"];

const COSMOS_STARS: CosmosStar[] = Array.from({ length: 240 }, (_, i) => {
  const frac = (n: number) => {
    const s = Math.sin(n) * 43758.5453;
    return s - Math.floor(s);
  };
  return {
    rx: frac(i * 12.9898 + 1.3),
    ry: frac(i * 78.233 + 4.7),
    size: 0.7 + Math.pow(frac(i * 45.164 + 2.1), 2) * 2.1,
    depth: 0.35 + frac(i * 19.31 + 8.4) * 0.9,
    alpha: 0.3 + frac(i * 63.71 + 0.9) * 0.65,
    phase: frac(i * 91.17 + 3.3) * Math.PI * 2,
    color: STAR_COLORS[i % STAR_COLORS.length],
  };
});

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function drawNebulaBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  yaw: number,
  pitch: number,
  tick: number,
  reduceMotion: boolean
) {
  ctx.clearRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(w * 0.52, h * 0.44, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  bg.addColorStop(0, "rgba(18, 29, 68, 0.78)");
  bg.addColorStop(0.45, "rgba(11, 16, 40, 0.88)");
  bg.addColorStop(1, "rgba(4, 6, 16, 0.96)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const px = Math.sin(yaw * 0.4) * 26;
  const py = Math.sin(pitch * 0.5) * 18;

  const clouds: Array<{ x: number; y: number; r: number; c0: string; c1: string }> = [
    { x: w * 0.24 - px * 0.8, y: h * 0.28 - py * 0.8, r: Math.max(w, h) * 0.36, c0: "rgba(56, 189, 248, 0.16)", c1: "rgba(30, 58, 138, 0)" },
    { x: w * 0.78 + px * 0.7, y: h * 0.32 - py * 0.6, r: Math.max(w, h) * 0.38, c0: "rgba(168, 85, 247, 0.18)", c1: "rgba(88, 28, 135, 0)" },
    { x: w * 0.66 - px * 0.5, y: h * 0.74 + py * 0.7, r: Math.max(w, h) * 0.34, c0: "rgba(244, 114, 182, 0.12)", c1: "rgba(131, 24, 67, 0)" },
    { x: w * 0.34 + px * 0.6, y: h * 0.68 + py * 0.5, r: Math.max(w, h) * 0.30, c0: "rgba(251, 191, 36, 0.09)", c1: "rgba(146, 64, 14, 0)" },
  ];
  for (const cl of clouds) {
    const g = ctx.createRadialGradient(cl.x, cl.y, 10, cl.x, cl.y, cl.r);
    g.addColorStop(0, cl.c0);
    g.addColorStop(1, cl.c1);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cl.x, cl.y, cl.r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const st of COSMOS_STARS) {
    const sx = ((st.rx * w - yaw * 42 * st.depth) % w + w) % w;
    const sy = ((st.ry * h + pitch * 34 * st.depth) % h + h) % h;
    const twinkle = reduceMotion ? 1 : 0.62 + 0.38 * Math.sin(tick * 0.032 + st.phase);
    ctx.globalAlpha = st.alpha * twinkle;
    ctx.fillStyle = st.color;
    ctx.beginPath();
    ctx.arc(sx, sy, st.size, 0, Math.PI * 2);
    ctx.fill();

    if (st.size > 2.2) {
      ctx.globalAlpha = st.alpha * twinkle * 0.45;
      ctx.strokeStyle = st.color;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(sx - st.size * 2.2, sy);
      ctx.lineTo(sx + st.size * 2.2, sy);
      ctx.moveTo(sx, sy - st.size * 2.2);
      ctx.lineTo(sx, sy + st.size * 2.2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  if (!reduceMotion) {
    const cycle = tick % 280;
    if (cycle < 42) {
      const progress = cycle / 42;
      const sx = w * (0.78 - progress * 0.28);
      const sy = h * (0.14 + progress * 0.16);
      const grad = ctx.createLinearGradient(sx, sy, sx + 90, sy - 46);
      grad.addColorStop(0, "rgba(224, 242, 254, 0.85)");
      grad.addColorStop(1, "rgba(224, 242, 254, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + 90, sy - 46);
      ctx.stroke();
    }
  }
}

interface CachedPlanetTextures {
  surface: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
  ring: THREE.CanvasTexture;
}

function configureCrispTexture(
  tex: THREE.CanvasTexture,
  maxAniso: number,
  options: { srgb?: boolean; repeatX?: boolean } = {}
): THREE.CanvasTexture {
  tex.anisotropy = maxAniso;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  if (options.repeatX) {
    tex.wrapS = THREE.RepeatWrapping;
  }
  if (options.srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function buildPresetTextures(preset: PlanetThemePreset, maxAniso: number): CachedPlanetTextures {
  const bundle = createPlanetTextureBundle(preset, 1536, 768);
  return {
    surface: configureCrispTexture(new THREE.CanvasTexture(bundle.surface), maxAniso, { srgb: true, repeatX: true }),
    bump: configureCrispTexture(new THREE.CanvasTexture(bundle.bump), maxAniso, { repeatX: true }),
    roughness: configureCrispTexture(new THREE.CanvasTexture(bundle.roughness), maxAniso, { repeatX: true }),
    emissive: configureCrispTexture(new THREE.CanvasTexture(bundle.emissive), maxAniso, { srgb: true, repeatX: true }),
    ring: configureCrispTexture(new THREE.CanvasTexture(createSaturnRingCanvas(2048, 64, preset)), maxAniso, { srgb: true }),
  };
}

export default function PlanetDockOrb({
  open,
  activePath,
  activeZoneId: controlledZoneId,
  onZoneChange,
  prefs,
  onSetPrefs,
  onSelectFeature,
  onClose,
  onBackPage,
  onLogout,
}: PlanetDockOrbProps) {
  const [internalZoneId, setInternalZoneId] = useState<PlanetZoneId>(() => findZoneByPath(activePath));
  const activeZoneId = controlledZoneId ?? internalZoneId;
  const setActiveZoneId = useCallback(
    (nextZone: PlanetZoneId) => {
      setInternalZoneId(nextZone);
      onZoneChange?.(nextZone);
    },
    [onZoneChange]
  );

  const activeZone = useMemo(
    () => PLANET_ZONES.find((z) => z.id === activeZoneId) ?? PLANET_ZONES[0],
    [activeZoneId]
  );
  const zoneFeatures = activeZone.features;

  // Next usePathname 不含 query，这里补回 tab 参数（如 /studio?tab=charts），
  // 让宇宙地图能精确标记「当前所在模块」。星球面板只在客户端展开，读取 location 安全。
  const routePath = useMemo(() => {
    if (activePath.includes("?")) return activePath;
    if (typeof window === "undefined") return activePath;
    return `${activePath}${window.location.search}`;
  }, [activePath]);

  const basePoints = useMemo(
    () => generateFibonacciSphere(zoneFeatures.length),
    [zoneFeatures.length]
  );

  const universeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglHostRef = useRef<HTMLDivElement | null>(null);
  const satRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // 引用区实时读取当前分区的轨道点与配色，保证切换星球无需重建 WebGL 上下文
  const basePointsRef = useRef(basePoints);
  const zoneFeaturesRef = useRef(zoneFeatures);
  useEffect(() => {
    basePointsRef.current = basePoints;
    zoneFeaturesRef.current = zoneFeatures;
  }, [basePoints, zoneFeatures]);

  const planetMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const ringShaderMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const innerAtmoMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const outerAtmoMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const maxAnisoRef = useRef(8);
  const themeTexCacheRef = useRef<Partial<Record<PlanetThemePreset, CachedPlanetTextures>>>({});

  const yawRef = useRef(0.45);
  const pitchRef = useRef(-0.26);
  const velRef = useRef({ vx: 0.006, vy: 0 });
  const hoveredIdxRef = useRef<number | null>(null);
  const draggingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    targetHref: string | null;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);
  const [hoveredFeature, setHoveredFeature] = useState<FeatureItem | null>(null);
  const [warpTask, setWarpTask] = useState<RocketWarpTask | null>(null);
  const warpSeqRef = useRef(0);

  const triggerZoneWarp = useCallback(
    (nextZoneId: PlanetZoneId) => {
      if (nextZoneId === activeZoneId || warpTask) return;
      if (!prefs.muted) {
        playRocketWarpSound({ durationMs: 950 });
      }
      warpSeqRef.current += 1;
      setWarpTask({
        id: warpSeqRef.current,
        mode: "switch-planet",
        fromZone: activeZone,
        toZone: getPlanetZone(nextZoneId),
      });
    },
    [activeZone, activeZoneId, prefs.muted, warpTask]
  );

  const triggerFeatureWarp = useCallback(
    (feature: FeatureItem, targetZone?: PlanetZone) => {
      if (warpTask) return;
      if (!prefs.muted) {
        playRocketWarpSound({ durationMs: 1080 });
      }
      warpSeqRef.current += 1;
      const toZone = targetZone ?? getPlanetZone(findZoneByPath(feature.href));
      setWarpTask({
        id: warpSeqRef.current,
        mode: "enter-feature",
        fromZone: activeZone,
        toZone,
        targetFeature: feature,
      });
    },
    [activeZone, prefs.muted, warpTask]
  );

  const handleWarpMidpoint = useCallback(() => {
    if (!warpTask) return;
    if (warpTask.toZone.id !== activeZoneId) {
      setActiveZoneId(warpTask.toZone.id);
    }
  }, [activeZoneId, setActiveZoneId, warpTask]);

  const finishWarp = useCallback(() => {
    const cur = warpTask;
    setWarpTask(null);
    if (!cur) return;
    if (cur.mode === "enter-feature" && cur.targetFeature) {
      onSelectFeature(cur.targetFeature.href);
    }
  }, [onSelectFeature, warpTask]);

  // 打开星球时自动聚焦到当前路由所属星球分区（受控模式下由外部指定分区）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    hoveredIdxRef.current = null;
    yawRef.current = 0.48;
    pitchRef.current = -0.26;
    velRef.current = { vx: 0.008, vy: 0 };
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (!controlledZoneId) {
        setInternalZoneId(findZoneByPath(activePath));
      }
      setHoveredFeature(null);
      setWarpTask(null);
    });
    return () => {
      cancelled = true;
    };
  }, [open, activePath, controlledZoneId]);

  // 键盘左右方向键切换 4 大星球分区（坐着火箭穿梭）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (warpTask) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const idx = PLANET_ZONES.findIndex((z) => z.id === activeZoneId);
      if (idx < 0) return;
      const nextIdx =
        e.key === "ArrowRight"
          ? (idx + 1) % PLANET_ZONES.length
          : (idx - 1 + PLANET_ZONES.length) % PLANET_ZONES.length;
      triggerZoneWarp(PLANET_ZONES[nextIdx].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, activeZoneId, triggerZoneWarp, warpTask]);

  // 切换星球分区时瞬时替换星球地表、光环贴图及大气散射光晕色调
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    hoveredIdxRef.current = null;
    velRef.current = { vx: 0.026, vy: 0 };
    void Promise.resolve().then(() => {
      if (!cancelled) setHoveredFeature(null);
    });

    const preset = activeZone.theme;
    const cache = themeTexCacheRef.current;
    if (!cache[preset] && typeof document !== "undefined") {
      cache[preset] = buildPresetTextures(preset, maxAnisoRef.current);
    }

    const pack = cache[preset];
    if (pack) {
      if (planetMatRef.current) {
        planetMatRef.current.map = pack.surface;
        planetMatRef.current.bumpMap = pack.bump;
        planetMatRef.current.roughnessMap = pack.roughness;
        planetMatRef.current.emissiveMap = pack.emissive;
        planetMatRef.current.needsUpdate = true;
      }
      if (ringShaderMatRef.current) {
        ringShaderMatRef.current.uniforms.uRingMap.value = pack.ring;
      }
    }
    const [colA, colB] = ATMO_RIM_COLORS[preset];
    if (innerAtmoMatRef.current) {
      innerAtmoMatRef.current.uniforms.uColorA.value.copy(colA);
      innerAtmoMatRef.current.uniforms.uColorB.value.copy(colB);
    }
    if (outerAtmoMatRef.current) {
      outerAtmoMatRef.current.uniforms.uColorA.value.copy(colA);
      outerAtmoMatRef.current.uniforms.uColorB.value.copy(colB);
    }
    return () => {
      cancelled = true;
    };
  }, [open, activeZone]);

  useEffect(() => {
    if (!open) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let tick = 0;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let planetGroup: THREE.Group | null = null;
    let cloudMesh: THREE.Mesh | null = null;
    let dustPoints: THREE.Points | null = null;
    const disposables: Array<{ dispose: () => void }> = [];

    const host = webglHostRef.current;
    const stageEl = stageRef.current;
    const initialSize = Math.max(320, stageEl?.clientWidth || 620);

    if (host) {
      try {
        renderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          powerPreference: "high-performance",
        });
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        renderer.setPixelRatio(dpr);
        renderer.setSize(initialSize, initialSize);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.08;
        host.innerHTML = "";
        host.appendChild(renderer.domElement);

        const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 1);
        maxAnisoRef.current = maxAniso;

        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
        camera.position.set(0, 0, 9.8);

        const sunPos = new THREE.Vector3(5.4, 3.2, 5.0);
        const sunDir = sunPos.clone().normalize();
        const ambient = new THREE.AmbientLight(0x283655, 0.36);
        const sunLight = new THREE.DirectionalLight(0xfff5e4, 3.1);
        sunLight.position.copy(sunPos);
        const rimLight = new THREE.DirectionalLight(0x8b5cf6, 1.3);
        rimLight.position.set(-5.2, -2.8, -4.0);
        const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.28);
        fillLight.position.set(-3.0, 2.4, 2.0);
        scene.add(ambient, sunLight, rimLight, fillLight);

        planetGroup = new THREE.Group();
        scene.add(planetGroup);

        const initPreset = activeZone.theme;
        if (!themeTexCacheRef.current[initPreset]) {
          themeTexCacheRef.current[initPreset] = buildPresetTextures(initPreset, maxAniso);
        }
        const initPack = themeTexCacheRef.current[initPreset]!;

        const planetGeo = new THREE.SphereGeometry(1.42, 128, 96);
        const planetMat = new THREE.MeshStandardMaterial({
          map: initPack.surface,
          bumpMap: initPack.bump,
          bumpScale: 0.11,
          roughnessMap: initPack.roughness,
          roughness: 1.0,
          metalness: 0.08,
          emissiveMap: initPack.emissive,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: 0.65,
        });
        planetMatRef.current = planetMat;
        planetGroup.add(new THREE.Mesh(planetGeo, planetMat));
        disposables.push(planetGeo, planetMat);

        const cloudTex = configureCrispTexture(
          new THREE.CanvasTexture(createPlanetCloudsCanvas(1536, 768)),
          maxAniso,
          { srgb: true, repeatX: true }
        );
        const cloudGeo = new THREE.SphereGeometry(1.442, 96, 64);
        const cloudMat = new THREE.MeshStandardMaterial({
          map: cloudTex,
          transparent: true,
          opacity: 0.56,
          roughness: 0.94,
          metalness: 0.0,
          depthWrite: false,
          alphaTest: 0.015,
        });
        cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
        planetGroup.add(cloudMesh);
        disposables.push(cloudTex, cloudGeo, cloudMat);

        const [colA, colB] = ATMO_RIM_COLORS[initPreset];
        const innerAtmoGeo = new THREE.SphereGeometry(1.454, 96, 64);
        const innerAtmoMat = new THREE.ShaderMaterial({
          side: THREE.FrontSide,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false,
          uniforms: {
            uColorA: { value: colA.clone() },
            uColorB: { value: colB.clone() },
            uSunDir: { value: sunDir.clone() },
          },
          vertexShader: `
            varying vec3 vWorldNormal;
            varying vec3 vViewDir;
            void main() {
              vec4 worldPos = modelMatrix * vec4(position, 1.0);
              vWorldNormal = normalize(mat3(modelMatrix) * normal);
              vViewDir = normalize(cameraPosition - worldPos.xyz);
              gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
          `,
          fragmentShader: `
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform vec3 uSunDir;
            varying vec3 vWorldNormal;
            varying vec3 vViewDir;
            void main() {
              vec3 n = normalize(vWorldNormal);
              vec3 v = normalize(vViewDir);
              float fresnel = pow(1.0 - max(dot(n, v), 0.0), 4.0);
              float sunWrap = smoothstep(-0.35, 0.65, dot(n, normalize(uSunDir)));
              float alpha = fresnel * (0.18 + 0.56 * sunWrap);
              vec3 col = mix(uColorB, uColorA, sunWrap);
              gl_FragColor = vec4(col, alpha);
            }
          `,
        });
        innerAtmoMatRef.current = innerAtmoMat;
        planetGroup.add(new THREE.Mesh(innerAtmoGeo, innerAtmoMat));
        disposables.push(innerAtmoGeo, innerAtmoMat);

        const outerAtmoGeo = new THREE.SphereGeometry(1.58, 72, 72);
        const outerAtmoMat = new THREE.ShaderMaterial({
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false,
          uniforms: {
            uColorA: { value: colA.clone() },
            uColorB: { value: colB.clone() },
          },
          vertexShader: `
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vNormal = normalize(normalMatrix * normal);
              vView = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: `
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              float ndv = dot(normalize(vNormal), normalize(vView));
              float edge = clamp(0.64 + ndv, 0.0, 1.0);
              float glow = pow(edge, 4.2) * 0.56;
              vec3 col = mix(uColorA, uColorB, clamp(-ndv, 0.0, 1.0) * 0.45);
              gl_FragColor = vec4(col, glow);
            }
          `,
        });
        outerAtmoMatRef.current = outerAtmoMat;
        planetGroup.add(new THREE.Mesh(outerAtmoGeo, outerAtmoMat));
        disposables.push(outerAtmoGeo, outerAtmoMat);

        const innerR = 1.74;
        const outerR = 2.76;
        const ringGeo = new THREE.RingGeometry(innerR, outerR, 192, 4);
        const posAttr = ringGeo.attributes.position;
        const uvAttr = ringGeo.attributes.uv;
        for (let i = 0; i < posAttr.count; i += 1) {
          const rx = posAttr.getX(i);
          const ry = posAttr.getY(i);
          const rad = Math.hypot(rx, ry);
          const u = (rad - innerR) / (outerR - innerR);
          uvAttr.setXY(i, clamp(u, 0, 1), 0.5);
        }
        uvAttr.needsUpdate = true;

        const ringShaderMat = new THREE.ShaderMaterial({
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false,
          uniforms: {
            uRingMap: { value: initPack.ring },
            uSunDir: { value: sunDir.clone() },
            uPlanetRadius: { value: 1.42 },
          },
          vertexShader: `
            varying vec2 vUv;
            varying vec3 vWorldPos;
            void main() {
              vUv = uv;
              vec4 worldPos = modelMatrix * vec4(position, 1.0);
              vWorldPos = worldPos.xyz;
              gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
          `,
          fragmentShader: `
            uniform sampler2D uRingMap;
            uniform vec3 uSunDir;
            uniform float uPlanetRadius;
            varying vec2 vUv;
            varying vec3 vWorldPos;
            void main() {
              vec4 texel = texture2D(uRingMap, vUv);
              if (texel.a < 0.01) discard;
              vec3 sDir = normalize(uSunDir);
              float proj = dot(vWorldPos, sDir);
              float shadow = 1.0;
              if (proj < 0.0) {
                float distToAxis = length(vWorldPos - sDir * proj);
                shadow = smoothstep(uPlanetRadius - 0.06, uPlanetRadius + 0.06, distToAxis);
              }
              vec3 lit = texel.rgb * mix(0.16, 1.06, shadow);
              gl_FragColor = vec4(lit, texel.a * 0.94);
            }
          `,
        });
        ringShaderMatRef.current = ringShaderMat;
        const ringMesh = new THREE.Mesh(ringGeo, ringShaderMat);
        ringMesh.rotation.x = Math.PI * 0.42;
        ringMesh.rotation.y = 0.22;
        planetGroup.add(ringMesh);
        disposables.push(ringGeo, ringShaderMat);

        const sparkleTex = configureCrispTexture(
          new THREE.CanvasTexture(createSparkleParticleCanvas(64)),
          maxAniso,
          { srgb: true }
        );
        const dustCount = 960;
        const dustPositions = new Float32Array(dustCount * 3);
        const dustColors = new Float32Array(dustCount * 3);
        const palette = [
          new THREE.Color("#bae6fd"),
          new THREE.Color("#fde68a"),
          new THREE.Color("#e9d5ff"),
          new THREE.Color("#ffffff"),
        ];
        for (let i = 0; i < dustCount; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const r = 1.76 + Math.random() * 1.02;
          const ySpread = (Math.random() - 0.5) * 0.055;
          dustPositions[i * 3] = Math.cos(angle) * r;
          dustPositions[i * 3 + 1] = Math.sin(angle) * r;
          dustPositions[i * 3 + 2] = ySpread;
          const c = palette[i % palette.length];
          dustColors[i * 3] = c.r;
          dustColors[i * 3 + 1] = c.g;
          dustColors[i * 3 + 2] = c.b;
        }
        const dustGeo = new THREE.BufferGeometry();
        dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
        dustGeo.setAttribute("color", new THREE.BufferAttribute(dustColors, 3));
        const dustMat = new THREE.PointsMaterial({
          size: 0.044,
          map: sparkleTex,
          alphaTest: 0.01,
          vertexColors: true,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        dustPoints = new THREE.Points(dustGeo, dustMat);
        dustPoints.rotation.x = Math.PI * 0.42;
        dustPoints.rotation.y = 0.22;
        planetGroup.add(dustPoints);
        disposables.push(sparkleTex, dustGeo, dustMat);
      } catch {
        renderer = null;
      }
    }

    const syncSizes = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const uCanvas = universeCanvasRef.current;
      if (uCanvas) {
        const uw = window.innerWidth;
        const uh = window.innerHeight;
        if (uCanvas.width !== Math.round(uw * dpr) || uCanvas.height !== Math.round(uh * dpr)) {
          uCanvas.width = Math.round(uw * dpr);
          uCanvas.height = Math.round(uh * dpr);
        }
      }
      const stage = stageRef.current;
      const back = backCanvasRef.current;
      if (stage && back) {
        const size = Math.max(320, stage.clientWidth || 620);
        if (back.width !== Math.round(size * dpr) || back.height !== Math.round(size * dpr)) {
          back.width = Math.round(size * dpr);
          back.height = Math.round(size * dpr);
        }
        if (renderer) {
          renderer.setPixelRatio(dpr);
          renderer.setSize(size, size);
        }
      }
    };

    syncSizes();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSizes) : null;
    if (ro && stageRef.current) ro.observe(stageRef.current);
    window.addEventListener("resize", syncSizes);

    const renderFrame = () => {
      tick += 1;
      const stage = stageRef.current;
      const back = backCanvasRef.current;
      const uCanvas = universeCanvasRef.current;
      if (!stage || !back) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.max(320, stage.clientWidth || 620);
      const cx = size / 2;
      const cy = size / 2;
      const orbitR = size * 0.41;

      const isUserDragging = draggingRef.current !== null;
      const paused = isUserDragging || hoveredIdxRef.current !== null;
      const idleSpeed = reduceMotion ? 0 : 0.0036;
      if (!isUserDragging) {
        const step = stepOrbitVelocity(velRef.current, 0.94, idleSpeed, paused);
        velRef.current = { vx: step.vx, vy: step.vy };
        yawRef.current += step.dYaw;
        pitchRef.current = clamp(pitchRef.current + step.dPitch, -1.15, 1.15);
      }

      const yaw = yawRef.current;
      const pitch = pitchRef.current;

      if (uCanvas) {
        const uCtx = uCanvas.getContext("2d");
        if (uCtx) {
          uCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawNebulaBackdrop(uCtx, window.innerWidth, window.innerHeight, yaw, pitch, tick, reduceMotion);
        }
      }

      const curPoints = basePointsRef.current;
      const curFeatures = zoneFeaturesRef.current;
      const projected = projectOrbitNodes(curPoints, yaw, pitch, orbitR, 720);
      for (const node of projected) {
        const el = satRefs.current[node.index];
        if (!el) continue;
        el.style.transform = `translate3d(${node.x.toFixed(1)}px, ${node.y.toFixed(1)}px, 0) scale(${node.scale.toFixed(3)})`;
        el.style.opacity = node.opacity.toFixed(3);
        el.style.zIndex = String(node.zIndex);
        el.style.setProperty("--sat-label-offset", `${node.labelOffsetY.toFixed(1)}px`);
        el.dataset.front = node.isFront ? "1" : "0";
      }

      const bCtx = back.getContext("2d");
      if (bCtx) {
        bCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        bCtx.clearRect(0, 0, size, size);

        bCtx.save();
        bCtx.strokeStyle = "rgba(148, 197, 255, 0.14)";
        bCtx.lineWidth = 1;
        bCtx.setLineDash([4, 8]);
        bCtx.beginPath();
        bCtx.arc(cx, cy, orbitR * 0.99, 0, Math.PI * 2);
        bCtx.stroke();
        bCtx.restore();

        for (const node of projected) {
          const item = curFeatures[node.index];
          if (!item) continue;
          const pal = SATELLITE_THEMES[item.icon];
          const grad = bCtx.createLinearGradient(cx, cy, cx + node.x, cy + node.y);
          grad.addColorStop(0, "rgba(125, 211, 252, 0.04)");
          grad.addColorStop(1, node.isFront ? pal.glow : "rgba(148, 163, 184, 0.14)");
          bCtx.strokeStyle = grad;
          bCtx.lineWidth = node.isFront ? 1.3 : 0.85;
          bCtx.beginPath();
          bCtx.moveTo(cx, cy);
          bCtx.lineTo(cx + node.x, cy + node.y);
          bCtx.stroke();
        }
      }

      if (renderer && scene && camera && planetGroup) {
        planetGroup.rotation.y = yaw;
        planetGroup.rotation.x = pitch * 0.82;
        if (cloudMesh && !reduceMotion) cloudMesh.rotation.y += 0.0014;
        if (dustPoints && !reduceMotion) dustPoints.rotation.z += 0.0016;
        renderer.render(scene, camera);
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", syncSizes);
      planetMatRef.current = null;
      ringShaderMatRef.current = null;
      innerAtmoMatRef.current = null;
      outerAtmoMatRef.current = null;
      for (const pack of Object.values(themeTexCacheRef.current)) {
        if (pack) {
          try {
            pack.surface.dispose();
            pack.bump.dispose();
            pack.roughness.dispose();
            pack.emissive.dispose();
            pack.ring.dispose();
          } catch {
            // ignore
          }
        }
      }
      themeTexCacheRef.current = {};
      for (const item of disposables) {
        try {
          item.dispose();
        } catch {
          // ignore
        }
      }
      if (renderer) {
        try {
          renderer.domElement.remove();
          renderer.dispose();
        } catch {
          // ignore
        }
      }
    };
    // 仅在 open 状态切换时创建/释放 WebGL 上下文，星球分区切换通过纹理缓存热替换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const satTarget = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-feature-href]");
    e.currentTarget.setPointerCapture(e.pointerId);
    velRef.current = { vx: 0, vy: 0 };
    draggingRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      targetHref: satTarget?.dataset.featureHref ?? null,
    };
    suppressNextClickRef.current = false;
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = draggingRef.current;
    if (!state || e.pointerId !== state.pointerId) return;
    const stepX = e.clientX - state.lastX;
    const stepY = e.clientY - state.lastY;
    if (!state.moved && Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > 6) {
      state.moved = true;
      setIsDragging(true);
    }
    yawRef.current += stepX * 0.008;
    pitchRef.current = clamp(pitchRef.current - stepY * 0.007, -1.15, 1.15);
    if (state.moved) {
      velRef.current = { vx: stepX * 0.006, vy: -stepY * 0.005 };
    }
    state.lastX = e.clientX;
    state.lastY = e.clientY;
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = draggingRef.current;
    if (!state || e.pointerId !== state.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const wasMoved = state.moved;
    const targetHref = state.targetHref;
    draggingRef.current = null;
    setIsDragging(false);

    if (wasMoved) {
      suppressNextClickRef.current = true;
      return;
    }

    if (e.type === "pointerup" && targetHref) {
      suppressNextClickRef.current = true;
      const matched = zoneFeatures.find((item) => item.href === targetHref);
      if (matched) {
        triggerFeatureWarp(matched, activeZone);
      } else {
        onSelectFeature(targetHref);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    velRef.current = {
      vx: clamp(velRef.current.vx + delta * 0.00025, -0.09, 0.09),
      vy: velRef.current.vy,
    };
  };

  const cleanActivePath = routePath.split("?")[0];
  const currentLabel = getRouteLabel(cleanActivePath);
  const prevTarget = peekBackRoute(routePath);
  const prevLabel = prevTarget
    ? getRouteLabel(prevTarget)
    : cleanActivePath === "/dashboard"
      ? "小析伴学"
      : "总览空间";

  return (
    <div
      className="planet-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="知析 4 大宇宙星球功能导航"
    >
      <canvas ref={universeCanvasRef} className="planet-universe-canvas" aria-hidden="true" />

      {/* 顶部功能球返回/退出登录操作栏 */}
      <div className="planet-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="planet-topbar-left">
          <button
            type="button"
            data-testid="planet-exit-btn"
            className="planet-top-btn planet-top-btn--primary"
            onClick={onClose}
            title={`关闭功能球，回到当前页（${currentLabel}） (Esc)`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            <span>退出功能球</span>
          </button>
          {onBackPage && (
            <button
              type="button"
              data-testid="planet-back-btn"
              className="planet-top-btn"
              onClick={onBackPage}
              title={`关闭功能球并返回上一页：${prevLabel}`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l-4-4 4-4" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 10h11a4 4 0 010 8h-1" />
              </svg>
              <span>返回上一页</span>
            </button>
          )}
        </div>
        {onLogout && (
          <div className="planet-topbar-right">
            <button
              type="button"
              data-testid="planet-logout-btn"
              className="planet-top-btn planet-top-btn--danger"
              onClick={onLogout}
              title="退出当前账号登录"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>退出登录</span>
            </button>
          </div>
        )}
      </div>

      {/* 宇宙航行主舞台 + 右侧功能宇宙地图 */}
      <div className="planet-cosmic-layout">
        <div className="planet-viewport">
          <div
            ref={stageRef}
            className={`planet-stage ${isDragging ? "is-dragging" : ""}`}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerEnd}
            onPointerCancel={handleStagePointerEnd}
            onWheel={handleWheel}
          >
            <canvas ref={backCanvasRef} className="planet-canvas planet-canvas--back" aria-hidden="true" />
            <div ref={webglHostRef} className="planet-webgl-host" aria-hidden="true" />

            {zoneFeatures.map((item, idx) => {
              const itemBaseHref = item.href.split("?")[0];
              const isActive =
                routePath === item.href ||
                (!item.href.includes("?") && cleanActivePath === itemBaseHref);
              const pal = SATELLITE_THEMES[item.icon];
              const satVars = {
                "--sat-core": pal.core,
                "--sat-mid": pal.mid,
                "--sat-rim": pal.rim,
                "--sat-glow": pal.glow,
              } as CSSProperties;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    satRefs.current[idx] = el;
                  }}
                  type="button"
                  data-feature-id={item.id}
                  data-feature-href={item.href}
                  style={satVars}
                  className={`planet-sat ${isActive ? "is-active" : ""} ${item.isBuddy ? "is-buddy" : ""}`}
                  aria-label={`${item.label}：${item.desc}`}
                  onPointerEnter={() => {
                    hoveredIdxRef.current = idx;
                    setHoveredFeature(item);
                  }}
                  onPointerLeave={() => {
                    if (hoveredIdxRef.current === idx) {
                      hoveredIdxRef.current = null;
                      setHoveredFeature(null);
                    }
                  }}
                  onFocus={() => {
                    hoveredIdxRef.current = idx;
                    setHoveredFeature(item);
                  }}
                  onBlur={() => {
                    if (hoveredIdxRef.current === idx) {
                      hoveredIdxRef.current = null;
                      setHoveredFeature(null);
                    }
                  }}
                  onClick={() => {
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    triggerFeatureWarp(item, activeZone);
                  }}
                >
                  <span className="planet-sat-orb" aria-hidden="true">
                    {FEATURE_ICONS[item.icon]}
                  </span>
                  <span className="planet-sat-label">{item.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <div className="planet-hud" onClick={(e) => e.stopPropagation()}>
            <div className="planet-tagline" role="status" aria-live="polite">
              {hoveredFeature ? (
                <>
                  <strong>{hoveredFeature.label}</strong>
                  <span> · {hoveredFeature.desc}</span>
                </>
              ) : (
                <>
                  <strong>{activeZone.name}</strong>
                  <span>
                    {" "}
                    · {activeZone.subtitle} · 拖动星球 360° 旋转 · ← → 切换星球
                  </span>
                </>
              )}
            </div>

            <div className="planet-controls">
              <button
                type="button"
                data-testid="planet-mute-btn"
                className={`planet-pill ${prefs.muted ? "is-on" : ""}`}
                onClick={() => {
                  const nextMuted = !prefs.muted;
                  onSetPrefs({ muted: nextMuted });
                  if (nextMuted) {
                    stopSpeaking();
                    playBubblePopSound("toggleOff");
                  } else {
                    playBubblePopSound("toggleOn");
                  }
                }}
                title={prefs.muted ? "已静音：点击开启气泡提示音与语音播报" : "提示音泡已开启：点击静音（关闭提示音与事件气泡）"}
              >
                {prefs.muted ? "🔇 已静音" : "🔔 提示音泡"}
              </button>
              <button
                type="button"
                className={`planet-pill ${prefs.dnd ? "is-on" : ""}`}
                onClick={() => onSetPrefs({ dnd: !prefs.dnd })}
                title={prefs.dnd ? "关闭专注免打扰" : "专注免打扰（暂停提示）"}
              >
                {prefs.dnd ? "专注中" : "专注模式"}
              </button>
              <button
                type="button"
                className="planet-close"
                onClick={onClose}
                aria-label="收起星球功能球"
                title="收起 (Esc)"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <UniverseStarMap
          activeZoneId={activeZoneId}
          activePath={routePath}
          isWarping={warpTask !== null}
          focusMode={prefs.dnd}
          onSelectZone={triggerZoneWarp}
          onLaunchFeature={triggerFeatureWarp}
        />
      </div>

      <RocketWarpOverlay
        warp={warpTask}
        onMidpoint={handleWarpMidpoint}
        onComplete={finishWarp}
        onSkip={finishWarp}
      />
    </div>
  );
}
