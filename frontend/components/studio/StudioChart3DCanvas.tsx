"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { compileMathExpr } from "@/lib/mathExpr";

export type Chart3DMode = "surface" | "bar3d" | "scatter3d";

export interface Chart3DDataItem {
  label: string;
  value: number;
  color: string;
}

export interface StudioChart3DProps {
  mode: Chart3DMode;
  formula: string;
  xRange: [number, number];
  yRange: [number, number];
  xLabel: string;
  xUnit: string;
  yLabel: string;
  yUnit: string;
  zLabel: string;
  zUnit: string;
  surfaceColorLow: string;
  surfaceColorHigh: string;
  wireframe: boolean;
  wireOpacity: number;
  itemSize: number;
  darkCanvas: boolean;
  autoRotate: boolean;
  dataRows: Chart3DDataItem[];
  onError?: (err: string) => void;
  onRegisterExport?: (fn: () => void) => void;
}

function makeTextSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = "bold 24px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(text.slice(0, 16), 128, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.1, 0.52, 1);
  return sprite;
}

function hexToRgb(hex: string): THREE.Color {
  try {
    return new THREE.Color(hex);
  } catch {
    return new THREE.Color("#38bdf8");
  }
}

export default function StudioChart3DCanvas(props: StudioChart3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const autoRotateRef = useRef(props.autoRotate);
  const camRef = useRef<{ theta: number; phi: number; radius: number }>({
    theta: 0.78,
    phi: 0.96,
    radius: 15.2,
  });
  const [hoverInfo, setHoverInfo] = useState("");

  useEffect(() => {
    autoRotateRef.current = props.autoRotate;
  }, [props.autoRotate]);

  const xRangeMin = props.xRange[0];
  const xRangeMax = props.xRange[1];
  const yRangeMin = props.yRange[0];
  const yRangeMax = props.yRange[1];
  const dataRowsKey = JSON.stringify(props.dataRows);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
      });
    } catch {
      props.onError?.("当前浏览器环境不支持 WebGL 3D 渲染");
      return;
    }

    const w = Math.max(320, host.clientWidth || 640);
    const h = 380;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    host.innerHTML = "";
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(props.darkCanvas ? "#07101f" : "#f8fafc");

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 120);
    const updateCamera = () => {
      const { theta, phi, radius } = camRef.current;
      const clampedPhi = Math.max(0.18, Math.min(Math.PI / 2 - 0.04, phi));
      camera.position.set(
        radius * Math.sin(clampedPhi) * Math.cos(theta),
        radius * Math.cos(clampedPhi),
        radius * Math.sin(clampedPhi) * Math.sin(theta)
      );
      camera.lookAt(0, 0.8, 0);
    };
    updateCamera();

    scene.add(new THREE.AmbientLight("#ffffff", 0.78));
    const dirLight = new THREE.DirectionalLight("#ffffff", 0.85);
    dirLight.position.set(8, 14, 9);
    scene.add(dirLight);

    // 坐标底网与三轴
    const gridColor = props.darkCanvas ? 0x334155 : 0xcbd5e1;
    const grid = new THREE.GridHelper(8, 12, gridColor, gridColor);
    grid.position.y = -2.2;
    scene.add(grid);

    const axesGroup = new THREE.Group();
    const makeAxis = (from: THREE.Vector3, to: THREE.Vector3, hex: string) => {
      const geom = new THREE.BufferGeometry().setFromPoints([from, to]);
      const mat = new THREE.LineBasicMaterial({ color: hex });
      return new THREE.Line(geom, mat);
    };
    axesGroup.add(makeAxis(new THREE.Vector3(-4, -2.2, -4), new THREE.Vector3(4.3, -2.2, -4), "#f87171"));
    axesGroup.add(makeAxis(new THREE.Vector3(-4, -2.2, -4), new THREE.Vector3(-4, 3.6, -4), "#34d399"));
    axesGroup.add(makeAxis(new THREE.Vector3(-4, -2.2, -4), new THREE.Vector3(-4, -2.2, 4.3), "#38bdf8"));

    const labelCol = props.darkCanvas ? "#e2e8f0" : "#1e293b";
    const xText = `${props.xLabel || "X"}${props.xUnit ? ` (${props.xUnit})` : ""}`;
    const yText = `${props.yLabel || "Y"}${props.yUnit ? ` (${props.yUnit})` : ""}`;
    const zText = `${props.zLabel || "Z"}${props.zUnit ? ` (${props.zUnit})` : ""}`;

    const xSp = makeTextSprite(xText, labelCol);
    xSp.position.set(4.15, -2.1, -3.55);
    axesGroup.add(xSp);

    const zSp = makeTextSprite(zText, labelCol);
    zSp.position.set(-3.55, 3.85, -3.55);
    axesGroup.add(zSp);

    const ySp = makeTextSprite(yText, labelCol);
    ySp.position.set(-3.55, -2.1, 4.05);
    axesGroup.add(ySp);
    scene.add(axesGroup);

    const cLow = hexToRgb(props.surfaceColorLow);
    const cHigh = hexToRgb(props.surfaceColorHigh);

    if (props.mode === "surface") {
      try {
        const fn = compileMathExpr(props.formula);
        props.onError?.("");
        const segs = 34;
        const [x0, x1] = props.xRange[0] < props.xRange[1] ? props.xRange : [-4, 4];
        const [y0, y1] = props.yRange[0] < props.yRange[1] ? props.yRange : [-4, 4];

        const zVals: number[] = [];
        let zMin = Infinity;
        let zMax = -Infinity;
        for (let iy = 0; iy <= segs; iy++) {
          const y = y0 + (iy / segs) * (y1 - y0);
          for (let ix = 0; ix <= segs; ix++) {
            const x = x0 + (ix / segs) * (x1 - x0);
            const zv = fn(x, y);
            const cleanZ = Number.isFinite(zv) ? Math.max(-50, Math.min(50, zv)) : 0;
            zVals.push(cleanZ);
            if (cleanZ < zMin) zMin = cleanZ;
            if (cleanZ > zMax) zMax = cleanZ;
          }
        }
        const zSpan = Math.max(1e-4, zMax - zMin);
        const positions: number[] = [];
        const colors: number[] = [];
        const indices: number[] = [];

        for (let iy = 0; iy <= segs; iy++) {
          for (let ix = 0; ix <= segs; ix++) {
            const idx = iy * (segs + 1) + ix;
            const wx = -3.8 + (ix / segs) * 7.6;
            const wz = -3.8 + (iy / segs) * 7.6;
            const t = (zVals[idx] - zMin) / zSpan;
            const wy = -1.8 + t * 4.4;
            positions.push(wx, wy, wz);
            const col = cLow.clone().lerp(cHigh, t);
            colors.push(col.r, col.g, col.b);
          }
        }
        for (let iy = 0; iy < segs; iy++) {
          for (let ix = 0; ix < segs; ix++) {
            const a = iy * (segs + 1) + ix;
            const b = a + 1;
            const c = a + (segs + 1);
            const d = c + 1;
            indices.push(a, c, b, b, c, d);
          }
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
        geom.setIndex(indices);
        geom.computeVertexNormals();

        const surfMat = new THREE.MeshPhongMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          shininess: 35,
          transparent: true,
          opacity: 0.92,
        });
        scene.add(new THREE.Mesh(geom, surfMat));

        if (props.wireframe) {
          const wireMat = new THREE.MeshBasicMaterial({
            color: props.darkCanvas ? "#ffffff" : "#0f172a",
            wireframe: true,
            transparent: true,
            opacity: Math.max(0.05, Math.min(0.85, props.wireOpacity)),
          });
          scene.add(new THREE.Mesh(geom, wireMat));
        }
        const infoText = `z ∈ [${zMin.toFixed(2)}, ${zMax.toFixed(2)}] ${props.zUnit || ""}`;
        queueMicrotask(() => {
          if (!cancelled) setHoverInfo(infoText);
        });
      } catch (e) {
        props.onError?.(e instanceof Error ? e.message : "3D 曲面公式解析失败");
      }
    } else if (props.mode === "bar3d") {
      props.onError?.("");
      const items = props.dataRows.slice(0, 10);
      const maxV = Math.max(1, ...items.map((d) => Math.abs(d.value)));
      const bw = Math.max(0.28, Math.min(1.1, props.itemSize * 0.28));
      items.forEach((d, i) => {
        const hBar = Math.max(0.18, (Math.max(0, d.value) / maxV) * 4.5);
        const geom = new THREE.BoxGeometry(bw, hBar, bw);
        const mat = new THREE.MeshPhongMaterial({ color: d.color || cHigh });
        const mesh = new THREE.Mesh(geom, mat);
        const x = -3.2 + (i / Math.max(1, items.length - 1)) * 6.4;
        const z = ((i % 2) - 0.5) * 1.6;
        mesh.position.set(items.length === 1 ? 0 : x, -2.2 + hBar / 2, z);
        scene.add(mesh);

        const sp = makeTextSprite(`${d.label.slice(0, 6)}:${d.value}`, labelCol);
        sp.scale.set(1.7, 0.42, 1);
        sp.position.set(mesh.position.x, -2.2 + hBar + 0.4, mesh.position.z);
        scene.add(sp);
      });
      const barInfoText = `3D 柱状分布 · ${items.length} 项 (${props.zUnit || "数值"})`;
      queueMicrotask(() => {
        if (!cancelled) setHoverInfo(barInfoText);
      });
    } else {
      props.onError?.("");
      const items = props.dataRows.slice(0, 12);
      const maxV = Math.max(1, ...items.map((d) => Math.abs(d.value)));
      const rPt = Math.max(0.12, Math.min(0.45, props.itemSize * 0.1));
      items.forEach((d, i) => {
        const t = Math.max(0, d.value) / maxV;
        const geom = new THREE.SphereGeometry(rPt, 20, 20);
        const mat = new THREE.MeshPhongMaterial({ color: d.color || cHigh });
        const mesh = new THREE.Mesh(geom, mat);
        const angle = (i / Math.max(1, items.length)) * Math.PI * 2;
        mesh.position.set(Math.cos(angle) * 2.5, -1.8 + t * 4.2, Math.sin(angle) * 2.5);
        scene.add(mesh);

        const sp = makeTextSprite(`${d.label.slice(0, 6)} (${d.value})`, labelCol);
        sp.scale.set(1.7, 0.42, 1);
        sp.position.set(mesh.position.x, mesh.position.y + 0.45, mesh.position.z);
        scene.add(sp);
      });
      const scatterInfoText = `3D 空间散点 · ${items.length} 个点`;
      queueMicrotask(() => {
        if (!cancelled) setHoverInfo(scatterInfoText);
      });
    }

    props.onRegisterExport?.(() => {
      renderer.render(scene, camera);
      const a = document.createElement("a");
      a.href = renderer.domElement.toDataURL("image/png");
      a.download = `zhixi-3d-${props.mode}.png`;
      a.click();
    });

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      camRef.current.theta -= dx * 0.008;
      camRef.current.phi = Math.max(0.2, Math.min(1.48, camRef.current.phi - dy * 0.008));
      updateCamera();
    };
    const onUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camRef.current.radius = Math.max(6, Math.min(22, camRef.current.radius + e.deltaY * 0.01));
      updateCamera();
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    dom.addEventListener("wheel", onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      if (!host) return;
      const nw = Math.max(320, host.clientWidth || 640);
      camera.aspect = nw / h;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, h);
    });
    ro.observe(host);

    let raf = 0;
    const tick = () => {
      if (autoRotateRef.current && !dragging) {
        camRef.current.theta += 0.004;
        updateCamera();
      }
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      dom.removeEventListener("wheel", onWheel);
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    props.mode,
    props.formula,
    xRangeMin,
    xRangeMax,
    yRangeMin,
    yRangeMax,
    props.xLabel,
    props.xUnit,
    props.yLabel,
    props.yUnit,
    props.zLabel,
    props.zUnit,
    props.surfaceColorLow,
    props.surfaceColorHigh,
    props.wireframe,
    props.wireOpacity,
    props.itemSize,
    props.darkCanvas,
    dataRowsKey,
  ]);

  return (
    <div style={{ position: "relative" }}>
      <div
        ref={hostRef}
        data-testid="studio-3d-chart-canvas"
        style={{
          width: "100%",
          height: 380,
          borderRadius: 12,
          overflow: "hidden",
          cursor: "grab",
          border: "1px solid var(--border)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 12,
          bottom: 10,
          padding: "4px 10px",
          borderRadius: 999,
          fontSize: 11.5,
          background: "rgba(15,23,42,0.72)",
          color: "#e2e8f0",
          pointerEvents: "none",
        }}
      >
        拖动 360° 旋转 · 滚轮缩放 {hoverInfo ? `· ${hoverInfo}` : ""}
      </div>
    </div>
  );
}
