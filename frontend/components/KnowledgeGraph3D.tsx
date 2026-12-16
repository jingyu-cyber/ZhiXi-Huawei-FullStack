"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { treeApi, GraphData } from "@/lib/api";
import { isActiveSession } from "@/lib/session";
import { useTheme } from "@/components/ThemeProvider";
import dynamic from "next/dynamic";
import * as THREE from "three";

interface ForceNode {
  id: number;
  name?: string;
  node_type?: string;
  definition?: string;
  difficulty?: number;
  source_count?: number;
  community_id?: number | null;
  x?: number;
  y?: number;
  z?: number;
}

interface ForceLink {
  source: number | string | { id?: number | string };
  target: number | string | { id?: number | string };
  relation_type?: string;
}

interface BloomPassLike {
  strength: number;
  enabled: boolean;
}

interface RendererUserData {
  _origRender?: (scene: THREE.Object3D, camera: THREE.Camera) => void;
  _bloomSetup?: boolean;
  _bloomPass?: BloomPassLike;
  _bloomAvailable?: boolean;
}

type RendererWithUserData = THREE.WebGLRenderer & {
  userData: RendererUserData;
};

interface ForceGraphHandle {
  cameraPosition: (pos: { x: number; y: number; z: number }, lookAt: { x: number; y: number; z: number }, ms?: number) => void;
  zoomToFit?: (duration?: number, padding?: number) => void;
  camera: () => THREE.Camera;
  scene: () => THREE.Scene;
  renderer: () => RendererWithUserData;
  refresh: () => void;
}

// 动态导入 ForceGraph3D（避免 SSR）
const ForceGraph3D = dynamic(() => import("react-force-graph-3d"), {
  ssr: false,
  loading: () => <div className="loading-state">加载星云图谱引擎...</div>,
});

// ==================== 星云风格配色 ====================

const NODE_COLORS: Record<string, string> = {
  topic: "#34d399",   // 翠绿
  concept: "#60a5fa", // 天蓝
  method: "#a78bfa",  // 紫色
  tool: "#fbbf24",    // 金色
  task: "#f87171",    // 红色
};

const LIGHT_NODE_COLORS: Record<string, string> = {
  topic: "#15803d",   // 深翠绿
  concept: "#2563eb", // 深天蓝
  method: "#7c3aed",  // 深紫
  tool: "#d97706",    // 深琥珀
  task: "#dc2626",    // 深红
};

const NODE_TYPE_LABELS: Record<string, string> = {
  topic: "主题",
  concept: "概念",
  method: "方法",
  tool: "工具",
  task: "任务",
};

const COMMUNITY_PALETTE = [
  "#34d399", "#60a5fa", "#f87171", "#fbbf24", "#a78bfa",
  "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#6366f1",
];

const LIGHT_COMMUNITY_PALETTE = [
  "#15803d", "#2563eb", "#dc2626", "#d97706", "#7c3aed",
  "#0891b2", "#db2777", "#4d7c0f", "#ea580c", "#4f46e5",
];

// ==================== 光晕贴图生成 ====================

function createGlowTexture(color: string, size = 128): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.15, color);
  gradient.addColorStop(0.4, color.replace(")", ", 0.3)").replace("rgb", "rgba"));
  gradient.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

// 颜色字符串转 rgba 辅助
function hexToRgb(hex: string): string {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (result) {
    return `rgb(${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)})`;
  }
  return "rgb(255, 255, 255)";
}

// 贴图缓存
const glowTextureCache = new Map<string, THREE.Texture>();

function getGlowTexture(color: string): THREE.Texture {
  if (!glowTextureCache.has(color)) {
    glowTextureCache.set(color, createGlowTexture(hexToRgb(color)));
  }
  return glowTextureCache.get(color)!;
}

// ==================== 组件 ====================

interface KnowledgeGraph3DProps {
  sessionId?: string | null;
  onNodeSelect?: (nodeId: number) => void;
  selectedNodeId?: number | null;
  topicId?: number;
  highlightPath?: number[];
  colorMode?: "type" | "community";
  onToggleColorMode?: () => void;
}

export default function KnowledgeGraph3D({
  sessionId,
  onNodeSelect,
  selectedNodeId,
  topicId,
  highlightPath,
  colorMode = "type",
  onToggleColorMode,
}: KnowledgeGraph3DProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isDarkRef = useRef(isDark);
  useEffect(() => {
    isDarkRef.current = isDark;
  }, [isDark]);

  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dims, setDims] = useState<{ width: number; height: number }>({ width: 960, height: 640 });
  const [autoCruise, setAutoCruise] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fgRef = useRef<ForceGraphHandle | undefined>(undefined);
  const requestIdRef = useRef(0);
  const fittedRef = useRef(false);
  const bloomPassRef = useRef<BloomPassLike | null>(null);
  const starsRef = useRef<THREE.Points | null>(null);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const activeSessionId = sessionId;
    if (!activeSessionId) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (cancelled) return;
        setData(null);
        setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled && requestIdRef.current === requestId) setLoading(true);
    });
    treeApi
      .getGraph({ topicId, sessionId: activeSessionId, limit: 400 })
      .then((graph) => {
        if (!cancelled && requestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setData(graph);
        }
      })
      .catch((e) => {
        if (!cancelled && requestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          console.error("Failed to load graph:", e);
          setData(null);
        }
      })
      .finally(() => {
        if (!cancelled && requestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, topicId]);

  // 选中节点时摄像机聚焦
  useEffect(() => {
    if (selectedNodeId && fgRef.current && data) {
      const node = data.nodes.find((n) => n.id === selectedNodeId) as ForceNode | undefined;
      if (node && node.x !== undefined && node.y !== undefined) {
        const distance = 120;
        const distRatio = 1 + distance / Math.hypot(node.x, node.y, node.z || 0);
        fgRef.current.cameraPosition(
          { x: node.x * distRatio, y: node.y * distRatio, z: (node.z || 0) * distRatio },
          { x: node.x, y: node.y, z: node.z || 0 },
          1000
        );
      }
    }
  }, [selectedNodeId, data]);

  const handleNodeClick = useCallback(
    (nodeObj: object) => {
      const node = nodeObj as ForceNode;
      if (typeof node.id === "number") onNodeSelect?.(node.id);
    },
    [onNodeSelect]
  );

  // 路径高亮
  const pathSet = useMemo(() => new Set(highlightPath || []), [highlightPath]);
  const hasPath = pathSet.size > 0;
  const pathEdges = useMemo(() => {
    if (!highlightPath || highlightPath.length < 2) return new Set<string>();
    const edges = new Set<string>();
    for (let i = 0; i < highlightPath.length - 1; i++) {
      edges.add(`${highlightPath[i]}-${highlightPath[i + 1]}`);
      edges.add(`${highlightPath[i + 1]}-${highlightPath[i]}`);
    }
    return edges;
  }, [highlightPath]);

  // ==================== 自定义节点渲染：发光星点 ====================

  const nodeThreeObject = useCallback(
    (nodeObj: object) => {
      const node = nodeObj as ForceNode;
      const nodeType = node.node_type || "concept";
      const palette = isDark ? COMMUNITY_PALETTE : LIGHT_COMMUNITY_PALETTE;
      const typePalette = isDark ? NODE_COLORS : LIGHT_NODE_COLORS;
      const nodeColor =
        colorMode === "community" && node.community_id != null
          ? palette[node.community_id % palette.length]
          : typePalette[nodeType] || (isDark ? "#94a3b8" : "#475569");

      const isSelected = node.id === selectedNodeId;
      const isOnPath = hasPath && pathSet.has(node.id);
      const isDimmed = hasPath && !isOnPath;

      // 基础大小
      const baseSize = Math.max(2, Math.sqrt(node.source_count || 1)) * 3;
      const size = isSelected ? baseSize * 2 : isOnPath ? baseSize * 1.5 : baseSize;

      // 创建组
      const group = new THREE.Group();
      const glowTexture = getGlowTexture(nodeColor);

      if (isDark) {
        // 暗色模式：星云 Fresnel 发光与叠加光晕
        const nodeMaterial = new THREE.ShaderMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          uniforms: {
            colorCore: { value: new THREE.Color(nodeColor) },
            colorRim: { value: new THREE.Color(nodeColor).multiplyScalar(0.6) },
            opacity: { value: isDimmed ? 0.15 : 0.85 },
          },
          vertexShader: `
            varying vec3 vN; varying vec3 vV;
            void main(){
              vN = normalize(normalMatrix * normal);
              vec4 mv = modelViewMatrix * vec4(position,1.0);
              vV = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: `
            uniform vec3 colorCore, colorRim; uniform float opacity;
            varying vec3 vN; varying vec3 vV;
            void main(){
              float fres = pow(1.0 - max(dot(vN, vV), 0.0), 2.0);
              vec3 col = mix(colorCore, colorRim, fres);
              float core = smoothstep(0.0, 0.6, fres);
              gl_FragColor = vec4(col * (core * 1.5 + 0.3), opacity);
            }
          `,
        });

        const coreGeometry = new THREE.SphereGeometry(size * 0.5, 24, 24);
        const core = new THREE.Mesh(coreGeometry, nodeMaterial);
        group.add(core);

        const glowMaterial = new THREE.SpriteMaterial({
          map: glowTexture,
          transparent: true,
          opacity: isDimmed ? 0.03 : isSelected ? 0.7 : 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const glow = new THREE.Sprite(glowMaterial);
        glow.scale.set(size * 4, size * 4, 1);
        group.add(glow);

        if (isSelected) {
          const pulseGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTexture,
              transparent: true,
              opacity: 0.3,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          pulseGlow.scale.set(size * 5, size * 5, 1);
          group.add(pulseGlow);
        }
      } else {
        // 亮色模式：实心高对比立体球体 + 普通柔和光晕（禁止 AdditiveBlending 洗白）
        const coreGeometry = new THREE.SphereGeometry(size * 0.56, 24, 24);
        const nodeMaterial = new THREE.MeshPhongMaterial({
          color: new THREE.Color(nodeColor),
          emissive: new THREE.Color(nodeColor).multiplyScalar(isSelected ? 0.28 : 0.14),
          shininess: 65,
          transparent: isDimmed,
          opacity: isDimmed ? 0.22 : 0.98,
        });
        const core = new THREE.Mesh(coreGeometry, nodeMaterial);
        group.add(core);

        const glowMaterial = new THREE.SpriteMaterial({
          map: glowTexture,
          transparent: true,
          opacity: isDimmed ? 0.05 : isSelected ? 0.55 : 0.24,
          blending: THREE.NormalBlending,
          depthWrite: false,
        });
        const glow = new THREE.Sprite(glowMaterial);
        glow.scale.set(size * 3.4, size * 3.4, 1);
        group.add(glow);

        if (isSelected) {
          const pulseGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTexture,
              transparent: true,
              opacity: 0.28,
              blending: THREE.NormalBlending,
              depthWrite: false,
            })
          );
          pulseGlow.scale.set(size * 4.5, size * 4.5, 1);
          group.add(pulseGlow);
        }
      }

      return group;
    },
    [selectedNodeId, hasPath, pathSet, colorMode, isDark]
  );

  // ==================== 连线样式 ====================

  // 连线颜色：区分 4 类教学语义边并跟随主题
  const linkDimColor = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(71, 85, 105, 0.36)";
  const linkPathDimColor = isDark ? "rgba(255, 255, 255, 0.03)" : "rgba(71, 85, 105, 0.08)";

  const linkColor = useCallback(
    (linkObj: object) => {
      const link = linkObj as ForceLink;
      if (hasPath) {
        const srcId = typeof link.source === "object" ? link.source.id : link.source;
        const tgtId = typeof link.target === "object" ? link.target.id : link.target;
        return pathEdges.has(`${srcId}-${tgtId}`) ? (isDark ? "rgba(251, 191, 36, 0.75)" : "rgba(217, 119, 6, 0.88)") : linkPathDimColor;
      }
      const rel = String(link.relation_type || "").toLowerCase();
      if (rel === "prerequisite" || rel === "depends_on") {
        return isDark ? "rgba(52, 211, 153, 0.55)" : "rgba(21, 128, 61, 0.72)";
      }
      if (rel === "part_of" || rel === "contains" || rel === "belongs_to" || rel === "hierarchy") {
        return isDark ? "rgba(96, 165, 250, 0.55)" : "rgba(37, 99, 235, 0.68)";
      }
      if (rel === "contrast" || rel === "compare" || rel === "opposite") {
        return isDark ? "rgba(245, 158, 11, 0.55)" : "rgba(217, 119, 6, 0.78)";
      }
      return linkDimColor;
    },
    [hasPath, pathEdges, linkDimColor, linkPathDimColor, isDark]
  );

  const linkWidth = useCallback(
    (linkObj: object) => {
      const link = linkObj as ForceLink;
      if (hasPath) {
        const srcId = typeof link.source === "object" ? link.source.id : link.source;
        const tgtId = typeof link.target === "object" ? link.target.id : link.target;
        return pathEdges.has(`${srcId}-${tgtId}`) ? 2.2 : 0.25;
      }
      return isDark ? 0.45 : 0.85;
    },
    [hasPath, pathEdges, isDark]
  );

  // 节点标签：根据主题切换颜色
  const labelBg = isDark
    ? "rgba(0,0,0,0.85)"
    : "rgba(255,255,255,0.95)";
  const labelText = isDark ? "#e5e7eb" : "#1f2937";
  const labelSubtext = isDark ? "#9ca3af" : "#6b7280";
  const labelDim = isDark ? "#b8c4d4" : "#4b5563";
  const labelBorder = isDark
    ? "rgba(52,211,153,0.2)"
    : "rgba(79,122,91,0.35)";

  const nodeLabel = useCallback(
    (nodeObj: object) => {
      const node = nodeObj as ForceNode;
      const nodeType = node.node_type || "concept";
      const palette = isDark ? NODE_COLORS : LIGHT_NODE_COLORS;
      const typeColor = palette[nodeType] || (isDark ? "#fff" : "#111827");
      const typeZh = NODE_TYPE_LABELS[nodeType] || nodeType;
      return `<div style="background:${labelBg};padding:6px 12px;border-radius:8px;font-size:13px;color:${labelText};border:1px solid ${labelBorder};backdrop-filter:blur(8px);box-shadow:0 2px 8px ${isDark ? "rgba(0,0,0,0.4)" : "rgba(0,0,0,0.12)"}">
        <b style="color:${typeColor}">${node.name || ""}</b>
        <br/><span style="color:${labelSubtext};font-size:11px">${typeZh} · ${"●".repeat(node.difficulty || 1)}</span>
        ${node.definition ? `<br/><span style="color:${labelDim};font-size:10px">${node.definition.slice(0, 60)}</span>` : ""}
      </div>`;
    },
    [labelBg, labelText, labelSubtext, labelDim, labelBorder, isDark]
  );

  // ==================== 容器尺寸同步与居中复位 ====================

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = Math.max(320, Math.round(el.clientWidth));
      const h = Math.max(360, Math.round(el.clientHeight));
      setDims((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    updateSize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateSize) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [loading, data]);

  const recenterGraph = useCallback((duration = 600) => {
    try {
      fgRef.current?.zoomToFit?.(duration, 60);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!fgRef.current || !data) return;
    fittedRef.current = false;
    (data.nodes as ForceNode[]).forEach((n) => {
      n.x = (Math.random() - 0.5) * 16;
      n.y = (Math.random() - 0.5) * 16;
      n.z = (Math.random() - 0.5) * 16;
    });
    const t1 = setTimeout(() => recenterGraph(500), 900);
    const t2 = setTimeout(() => {
      if (!fittedRef.current) recenterGraph(500);
    }, 1800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [data, recenterGraph]);

  useEffect(() => {
    if (!autoCruise || !fgRef.current) return;
    let raf = 0;
    let angle = 0;
    const step = () => {
      try {
        const cam = fgRef.current?.camera?.();
        if (cam) {
          const dist = Math.max(180, Math.hypot(cam.position.x, cam.position.z));
          angle = Math.atan2(cam.position.x, cam.position.z) + 0.004;
          fgRef.current?.cameraPosition(
            { x: dist * Math.sin(angle), y: cam.position.y, z: dist * Math.cos(angle) },
            { x: 0, y: 0, z: 0 },
            0
          );
        }
      } catch {
        // ignore
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoCruise]);

  // ==================== 光照、星空与 Bloom 后处理（按主题动态切换） ====================

  useEffect(() => {
    if (!fgRef.current) return;

    const fg = fgRef.current;

    // 添加亮色模式光照与背景星空
    try {
      const scene = fg.scene();
      if (scene && !scene.userData._lightsAdded) {
        const ambient = new THREE.AmbientLight(0xffffff, 0.85);
        const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
        keyLight.position.set(120, 180, 160);
        const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.4);
        fillLight.position.set(-100, -120, -100);
        scene.add(ambient);
        scene.add(keyLight);
        scene.add(fillLight);
        scene.userData._lightsAdded = true;
      }

      if (scene && !scene.userData._starsAdded) {
        const starsGeometry = new THREE.BufferGeometry();
        const starsCount = 3000;
        const positions = new Float32Array(starsCount * 3);
        const sizes = new Float32Array(starsCount);
        for (let i = 0; i < starsCount; i++) {
          positions[i * 3] = (Math.random() - 0.5) * 2000;
          positions[i * 3 + 1] = (Math.random() - 0.5) * 2000;
          positions[i * 3 + 2] = (Math.random() - 0.5) * 2000;
          sizes[i] = Math.random() * 1.5 + 0.3;
        }
        starsGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        starsGeometry.setAttribute("size", new THREE.BufferAttribute(sizes, 1));

        const starsMaterial = new THREE.PointsMaterial({
          color: 0xffffff,
          size: 0.8,
          transparent: true,
          opacity: 0.6,
          sizeAttenuation: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });

        const stars = new THREE.Points(starsGeometry, starsMaterial);
        stars.visible = isDarkRef.current;
        scene.add(stars);
        scene.userData._starsAdded = true;
        scene.userData._starsObj = stars;
        starsRef.current = stars;
      } else if (scene?.userData?._starsObj) {
        starsRef.current = scene.userData._starsObj;
      }
    } catch {
      // 静默处理
    }

    // 尝试添加 Bloom 后处理（仅暗色模式启用，亮色模式直通原渲染器防止球体洗白）
    try {
      const renderer = fg.renderer();
      const scene = fg.scene();
      const camera = fg.camera();

      if (renderer && scene && camera && !renderer.userData._bloomSetup) {
        const origRender = renderer.render.bind(renderer);
        renderer.userData._origRender = origRender;
        renderer.userData._bloomSetup = true;

        Promise.all([
          import("three/examples/jsm/postprocessing/EffectComposer.js"),
          import("three/examples/jsm/postprocessing/RenderPass.js"),
          import("three/examples/jsm/postprocessing/UnrealBloomPass.js"),
        ]).then(([{ EffectComposer }, { RenderPass }, { UnrealBloomPass }]) => {
          try {
            const composer = new EffectComposer(renderer);
            const renderPass = new RenderPass(scene, camera);
            composer.addPass(renderPass);

            const bloomPass = new UnrealBloomPass(
              new THREE.Vector2(window.innerWidth, window.innerHeight),
              1.1, 0.55, 0.18
            );
            bloomPass.enabled = isDarkRef.current;
            composer.addPass(bloomPass);

            bloomPassRef.current = bloomPass;
            renderer.userData._bloomPass = bloomPass;
            renderer.userData._bloomAvailable = true;
            renderer.render = (s: THREE.Object3D, c: THREE.Camera) => {
              if (renderer.userData._bloomPass?.enabled) {
                composer.render();
              } else {
                origRender(s, c);
              }
            };
          } catch (innerErr) {
            console.warn("Bloom 后处理初始化失败，使用降级渲染:", innerErr);
            renderer.userData._bloomAvailable = false;
          }
        }).catch((err) => {
          console.warn("Bloom 后处理模块加载失败，使用降级渲染:", err);
          renderer.userData._bloomAvailable = false;
        });
      }
    } catch (e) {
      console.warn("Bloom 后处理设置失败:", e);
    }
  }, [data]);

  // 主题切换时实时同步 Bloom、星空显隐并刷新 3D 节点材质
  useEffect(() => {
    if (starsRef.current) {
      starsRef.current.visible = isDark;
    }
    if (bloomPassRef.current) {
      bloomPassRef.current.enabled = isDark;
    }
    try {
      const renderer = fgRef.current?.renderer?.();
      if (renderer?.userData?._bloomPass) {
        renderer.userData._bloomPass.enabled = isDark;
      }
      fgRef.current?.refresh?.();
    } catch {
      // ignore before ForceGraph3D mounts
    }
  }, [isDark, data]);

  if (loading) {
    return (
      <div className="nebula-loading">
        <div className="nebula-spinner" />
        <span>加载星云图谱...</span>
      </div>
    );
  }

  if (!data || data.nodes.length === 0) {
    return (
      <div className="graph-empty-state">
        <h3>当前账号暂无 3D 图谱节点</h3>
        <p>请先前往「视频编译」处理收藏视频，或点击右上角「+ 导入链接」。</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="nebula-container">
      <ForceGraph3D
        ref={fgRef as React.MutableRefObject<never>}
        width={dims.width}
        height={dims.height}
        graphData={data}
        nodeThreeObject={nodeThreeObject}
        nodeThreeObjectExtend={false}
        nodeLabel={nodeLabel}
        linkColor={linkColor}
        linkWidth={linkWidth}
        linkOpacity={isDark ? 0.65 : 0.85}
        linkDirectionalParticles={hasPath ? ((linkObj: object) => {
          const link = linkObj as ForceLink;
          const srcId = typeof link.source === "object" ? link.source.id : link.source;
          const tgtId = typeof link.target === "object" ? link.target.id : link.target;
          return pathEdges.has(`${srcId}-${tgtId}`) ? 4 : 0;
        }) : 0}
        linkDirectionalParticleWidth={1.5}
        linkDirectionalParticleSpeed={0.005}
        linkDirectionalParticleColor={() => (isDark ? "#fbbf24" : "#d97706")}
        onNodeClick={handleNodeClick}
        onEngineStop={() => {
          if (!fittedRef.current) {
            fittedRef.current = true;
            recenterGraph(500);
          }
        }}
        backgroundColor={isDark ? "#0a0a0f" : "#f5f2ea"}
        showNavInfo={false}
        warmupTicks={80}
        cooldownTicks={180}
        enablePointerInteraction={true}
        d3VelocityDecay={0.25}
      />

      <div className="nebula-toolbar">
        {onToggleColorMode && (
          <button
            type="button"
            className={`nebula-tool-btn ${colorMode === "community" ? "is-active" : ""}`}
            onClick={onToggleColorMode}
          >
            {colorMode === "type" ? "按类型着色" : "按社区着色"}
          </button>
        )}
        <button type="button" className="nebula-tool-btn" onClick={() => recenterGraph(500)}>
          居中复位
        </button>
        <button
          type="button"
          className={`nebula-tool-btn ${autoCruise ? "is-active" : ""}`}
          onClick={() => setAutoCruise((v) => !v)}
        >
          {autoCruise ? "停止巡航" : "自动巡航"}
        </button>
      </div>

      {/* 图谱统计 */}
      <div className="nebula-stats">
        <span>{data.stats.node_count} 知识星</span>
        <span>{data.stats.link_count} 关系线</span>
      </div>

      {/* 图例 */}
      <div className="nebula-legend">
        {colorMode === "type"
          ? Object.entries(isDark ? NODE_COLORS : LIGHT_NODE_COLORS).map(([type, color]) => (
              <span key={type} className="legend-item">
                <span className="legend-dot" style={{ background: color, boxShadow: isDark ? `0 0 6px ${color}` : "none" }} />
                {NODE_TYPE_LABELS[type] || type}
              </span>
            ))
          : <span className="legend-item" style={{ opacity: 0.7 }}>按社区着色</span>
        }
        <span className="legend-item" style={{ marginLeft: 8, borderLeft: "1px solid var(--border)", paddingLeft: 8 }}>
          <span className="legend-dot" style={{ background: isDark ? "#34d399" : "#15803d" }} />前置依赖
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: isDark ? "#60a5fa" : "#2563eb" }} />包含归属
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: isDark ? "#f59e0b" : "#d97706" }} />对比关联
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: isDark ? "#94a3b8" : "#64748b" }} />延伸相关
        </span>
      </div>
    </div>
  );
}
