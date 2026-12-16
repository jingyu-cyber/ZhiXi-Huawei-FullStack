"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { useTheme } from "@/components/ThemeProvider";
import {
  buildKnowledgeGardenScene,
  findGardenMetaInAncestors,
  getAmbiencePalette,
  getIslandSurfaceY,
  type BuiltGardenScene,
  type GardenAmbience,
  type GardenMeta,
} from "@/lib/gardenBuilder";

export type { GardenAmbience };

export type CameraPresetId = "panorama" | "sanctuary" | "waterfall" | "aerial";

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  panorama: { label: "全景", pos: [-8.2, 5.2, 10.6], target: [-1.15, 0.72, 0.2] },
  sanctuary: { label: "飞檐圣殿", pos: [3.8, 3.3, 5.1], target: [0, 1.48, 0] },
  waterfall: { label: "瀑布灵泉", pos: [-6.6, 3.0, 6.4], target: [-2.25, 0.05, 1.95] },
  aerial: { label: "俯瞰", pos: [-1.0, 13.4, 6.2], target: [-0.8, 0.35, 0.25] },
};

export interface GardenCareEvent {
  id: number;
  kind: "water" | "fertilize" | "harvest";
}

interface KnowledgeGarden3DProps {
  compiledVideos: number;
  knowledgeNodes: number;
  memoryNodes: number;
  topics?: Array<{ id: number; name: string; definition?: string }>;
  concepts?: Array<{ id: number; name: string; definition?: string }>;
  ambience?: GardenAmbience;
  careEvent?: GardenCareEvent | null;
}

export default function KnowledgeGarden3D({
  compiledVideos,
  knowledgeNodes,
  memoryNodes,
  topics = [],
  concepts = [],
  ambience = "day",
  careEvent = null,
}: KnowledgeGarden3DProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const hostRef = useRef<HTMLDivElement | null>(null);
  const [autoSpin, setAutoSpin] = useState(true);
  const autoSpinRef = useRef(autoSpin);
  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>("panorama");
  const transitionRef = useRef<{
    active: boolean;
    pos: THREE.Vector3;
    target: THREE.Vector3;
  }>({
    active: false,
    pos: new THREE.Vector3(...CAMERA_PRESETS.panorama.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.panorama.target),
  });

  const [selectedMeta, setSelectedMeta] = useState<GardenMeta | null>(null);
  const [hoverInteractive, setHoverInteractive] = useState(false);

  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const builtRef = useRef<BuiltGardenScene | null>(null);

  const switchPreset = (id: CameraPresetId) => {
    setCameraPreset(id);
    const cfg = CAMERA_PRESETS[id];
    transitionRef.current = {
      active: true,
      pos: new THREE.Vector3(...cfg.pos),
      target: new THREE.Vector3(...cfg.target),
    };
  };

  useEffect(() => {
    if (!careEvent) return;
    builtRef.current?.triggerCareEffect(careEvent.kind);
  }, [careEvent]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let envRT: THREE.WebGLRenderTarget | null = null;
    let envScene: RoomEnvironment | null = null;
    let built: BuiltGardenScene | null = null;
    let rafId = 0;

    try {
      const palette = getAmbiencePalette(ambience, isDark);
      renderer = new THREE.WebGLRenderer({ alpha: false, antialias: true, powerPreference: "high-performance" });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(320, host.clientWidth || 800);
      const h = Math.max(320, host.clientHeight || 540);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = palette.exposure;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      host.innerHTML = "";
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      pmrem = new THREE.PMREMGenerator(renderer);
      envScene = new RoomEnvironment();
      envRT = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRT.texture;
      scene.environmentIntensity = ambience === "night" || isDark ? 0.35 : 0.55;

      const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 160);
      camera.position.set(...CAMERA_PRESETS.panorama.pos);
      cameraRef.current = camera;

      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(...CAMERA_PRESETS.panorama.target);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.enablePan = false;
      controls.minDistance = 6.2;
      controls.maxDistance = 22.0;
      controls.minPolarAngle = 0.16;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.autoRotateSpeed = 0.48;
      controls.update();

      built = buildKnowledgeGardenScene(scene, {
        compiledVideos,
        knowledgeNodes,
        memoryNodes,
        topics,
        concepts,
        palette,
        ambience,
        isDark,
      });
      builtRef.current = built;

      composer = new EffectComposer(renderer);
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        palette.bloomStrength,
        0.55,
        palette.bloomThreshold
      );
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());

      const handleResize = () => {
        if (!hostRef.current || !renderer || !composer || !bloomPass) return;
        const nw = Math.max(320, hostRef.current.clientWidth);
        const nh = Math.max(320, hostRef.current.clientHeight);
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
        composer.setSize(nw, nh);
        bloomPass.setSize(nw, nh);
      };

      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
      ro?.observe(host);

      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const startTime = performance.now();

      const animate = () => {
        const elapsed = (performance.now() - startTime) * 0.001;
        if (controls) {
          controls.autoRotate = autoSpinRef.current && !reduceMotion && !transitionRef.current.active;
          if (transitionRef.current.active) {
            camera.position.lerp(transitionRef.current.pos, 0.085);
            controls.target.lerp(transitionRef.current.target, 0.085);
            if (
              camera.position.distanceTo(transitionRef.current.pos) < 0.06 &&
              controls.target.distanceTo(transitionRef.current.target) < 0.04
            ) {
              camera.position.copy(transitionRef.current.pos);
              controls.target.copy(transitionRef.current.target);
              transitionRef.current.active = false;
            }
          }
          controls.update();
        }
        built?.updateAnimation(elapsed, reduceMotion);
        if (composer) {
          composer.render();
        } else {
          renderer?.render(scene, camera);
        }
        rafId = requestAnimationFrame(animate);
      };
      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        ro?.disconnect();
        controls?.dispose();
        composer?.dispose();
        bloomPass?.dispose();
        built?.dispose();
        builtRef.current = null;
        cameraRef.current = null;
        envRT?.dispose();
        envScene?.dispose();
        pmrem?.dispose();
        try {
          renderer?.domElement.remove();
          renderer?.dispose();
        } catch {
          // ignore
        }
      };
    } catch {
      return undefined;
    }
  }, [isDark, ambience, compiledVideos, knowledgeNodes, memoryNodes, topics, concepts]);

  const raycastAt = (clientX: number, clientY: number) => {
    const host = hostRef.current;
    const cam = cameraRef.current;
    const built = builtRef.current;
    if (!host || !cam || !built || built.pickTargets.length === 0) return null;

    const rect = host.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const hits = raycaster.intersectObjects(built.pickTargets, false);
    if (hits.length === 0) return null;
    return findGardenMetaInAncestors(hits[0].object);
  };

  const handleStageClick = (clientX: number, clientY: number) => {
    const built = builtRef.current;
    if (!built) return;
    const matched = raycastAt(clientX, clientY);
    if (!matched) {
      setSelectedMeta(null);
      built.selectorRing.visible = false;
      return;
    }

    setSelectedMeta(matched.meta);
    const wp = new THREE.Vector3();
    matched.target.getWorldPosition(wp);
    const groundY = matched.meta.kind === "spire" ? 0.68 : getIslandSurfaceY(wp.x, wp.z) + 0.04;
    built.selectorRing.position.set(wp.x, groundY, wp.z);
    built.selectorRing.visible = true;
  };

  return (
    <div
      className="lx-garden-stage"
      style={{ cursor: hoverInteractive ? "pointer" : "grab" }}
      onPointerDown={(e) => {
        pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
        transitionRef.current.active = false;
      }}
      onPointerMove={(e) => {
        if (pointerDownPosRef.current) return;
        const hit = raycastAt(e.clientX, e.clientY);
        setHoverInteractive(Boolean(hit));
      }}
      onPointerUp={(e) => {
        const down = pointerDownPosRef.current;
        pointerDownPosRef.current = null;
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5) {
          handleStageClick(e.clientX, e.clientY);
        }
      }}
      onPointerCancel={() => {
        pointerDownPosRef.current = null;
      }}
    >
      <div ref={hostRef} className="lx-garden-canvas" />

      <div className="lx-garden-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="lx-chip" onClick={() => setAutoSpin((v) => !v)}>
          {autoSpin ? "暂停自转" : "开启自转"}
        </button>
        {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((pid) => (
          <button
            key={pid}
            type="button"
            className={`lx-chip ${cameraPreset === pid ? "is-active" : ""}`}
            onClick={() => switchPreset(pid)}
          >
            {CAMERA_PRESETS[pid].label}
          </button>
        ))}
        <span className="lx-garden-hint">拖动环绕 · 点击树木/圣殿</span>
        <div className="lx-garden-legend">
          <span>🌸 多树种 = 课程</span>
          <span>💎 晶花簇 = 概念</span>
          <span>✨ 流萤 = 记忆</span>
        </div>
      </div>

      {selectedMeta && (
        <aside className="lx-garden-inspector" onPointerDown={(e) => e.stopPropagation()}>
          <div className="lx-chain-head">
            <span className="lx-card-tag">
              {selectedMeta.kind === "tree" ? "课程专题树" : selectedMeta.kind === "crystal" ? "知识晶花簇" : "知识圣殿"}
            </span>
            <button type="button" className="lx-del-btn" onClick={() => setSelectedMeta(null)} aria-label="关闭详情">
              ✕
            </button>
          </div>
          <h4>{selectedMeta.title}</h4>
          <p>
            {selectedMeta.kind === "spire"
              ? `已收录 ${compiledVideos} 门视频课程、${knowledgeNodes} 个知识节点与 ${memoryNodes} 条记忆轨迹。`
              : selectedMeta.subtitle}
          </p>
          <div className="lx-btn-row">
            <Link href={selectedMeta.href} className="btn btn-primary btn-sm" style={{ textDecoration: "none" }}>
              前往探索 →
            </Link>
            <Link href="/graph" className="lx-chip" style={{ textDecoration: "none" }}>
              打开知识图谱
            </Link>
          </div>
        </aside>
      )}
    </div>
  );
}
