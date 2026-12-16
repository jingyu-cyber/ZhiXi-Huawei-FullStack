"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { compileMathExpr } from "@/lib/mathExpr";
import type { Chart3DMode } from "@/components/studio/StudioChart3DCanvas";

const StudioChart3DCanvas = dynamic(() => import("@/components/studio/StudioChart3DCanvas"), {
  ssr: false,
  loading: () => (
    <div className="lx-empty" style={{ height: 380 }}>
      正在加载 3D WebGL 引擎…
    </div>
  ),
});

export interface ChartRowItem {
  label: string;
  fullLabel?: string;
  value: number;
  color?: string;
}

export interface Func2DCurve {
  id: string;
  expr: string;
  label: string;
  color: string;
  strokeWidth: number;
  dashed: boolean;
}

type WorkbenchMode = "bar" | "line" | "donut" | "func2d" | "chart3d";

const PALETTES: Array<{ name: string; colors: string[] }> = [
  { name: "星辰蓝绿", colors: ["#10b981", "#3b82f6", "#8b5cf6", "#06b6d4", "#f59e0b", "#ec4899"] },
  { name: "学术暖金", colors: ["#0f766e", "#d97706", "#2563eb", "#dc2626", "#7c3aed", "#059669"] },
  { name: "莫兰迪绿", colors: ["#2e6b4f", "#5b8e7d", "#8cb369", "#f4a259", "#bc4b51", "#4a6fa5"] },
  { name: "霓虹极客", colors: ["#22d3ee", "#a855f7", "#f472b6", "#34d399", "#fbbf24", "#60a5fa"] },
  { name: "期刊单色", colors: ["#1e3a8a", "#2563eb", "#3b82f6", "#60a5fa", "#93c5fd", "#bfdbfe"] },
];

function computeNiceAxisMax(rawMax: number): number {
  const safe = Math.max(5, rawMax);
  const mag = Math.pow(10, Math.floor(Math.log10(safe)));
  const norm = safe / mag;
  let nice = 10;
  if (norm <= 1.2) nice = 1.2;
  else if (norm <= 1.5) nice = 1.5;
  else if (norm <= 2) nice = 2;
  else if (norm <= 2.5) nice = 2.5;
  else if (norm <= 3) nice = 3;
  else if (norm <= 4) nice = 4;
  else if (norm <= 5) nice = 5;
  else if (norm <= 6) nice = 6;
  else if (norm <= 8) nice = 8;
  return Math.ceil(nice * mag);
}

export interface StudioChartWorkbenchProps {
  chartTitle: string;
  setChartTitle: (v: string) => void;
  rows: ChartRowItem[];
  setRows: React.Dispatch<React.SetStateAction<ChartRowItem[]>>;
  chartNote: string;
  onLoadProfile: () => void;
  onLoadTopics: () => void;
  externalCommand?: { id: string; mode: "func2d" | "chart3d"; expr?: string } | null;
}

export default function StudioChartWorkbench({
  chartTitle,
  setChartTitle,
  rows,
  setRows,
  chartNote,
  onLoadProfile,
  onLoadTopics,
  externalCommand,
}: StudioChartWorkbenchProps) {
  const [mode, setMode] = useState<WorkbenchMode>("bar");
  const [subtitle, setSubtitle] = useState("可自定义配色、单位、粗细、2D 函数及 3D 曲面");
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [darkCanvas, setDarkCanvas] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [strokeThickness, setStrokeThickness] = useState(3);
  const [barWidthRatio, setBarWidthRatio] = useState(58);
  const [xLabel, setXLabel] = useState("维度");
  const [xUnit, setXUnit] = useState("");
  const [yLabel, setYLabel] = useState("数值");
  const [yUnit, setYUnit] = useState("分");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // 2D 函数坐标图状态
  const [curves, setCurves] = useState<Func2DCurve[]>([
    { id: "c1", expr: "sin(x)", label: "正弦波 sin(x)", color: "#22d3ee", strokeWidth: 3, dashed: false },
    { id: "c2", expr: "0.25*x^2 - 1", label: "抛物线", color: "#f59e0b", strokeWidth: 2.5, dashed: true },
  ]);
  const [xMin, setXMin] = useState(-6);
  const [xMax, setXMax] = useState(6);
  const [yMin, setYMin] = useState(-3);
  const [yMax, setYMax] = useState(4);
  const [funcXLabel, setFuncXLabel] = useState("x");
  const [funcXUnit, setFuncXUnit] = useState("rad");
  const [funcYLabel, setFuncYLabel] = useState("f(x)");
  const [funcYUnit, setFuncYUnit] = useState("mV");
  const [hoverPoint, setHoverPoint] = useState<{ x: number; y: number } | null>(null);

  // 3D 图表状态
  const [mode3d, setMode3d] = useState<Chart3DMode>("surface");
  const [formula3d, setFormula3d] = useState("sin(x) * cos(y)");
  const [zLabel, setZLabel] = useState("z");
  const [zUnit, setZUnit] = useState("强度");
  const [colorLow3d, setColorLow3d] = useState("#2563eb");
  const [colorHigh3d, setColorHigh3d] = useState("#10b981");
  const [wireframe3d, setWireframe3d] = useState(true);
  const [wireOpacity3d, setWireOpacity3d] = useState(0.28);
  const [autoRotate3d, setAutoRotate3d] = useState(true);
  const [err3d, setErr3d] = useState("");
  const export3dRef = useRef<(() => void) | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const handledExtIdRef = useRef<string>("");
  const activePalette = PALETTES[paletteIdx]?.colors || PALETTES[0].colors;

  useEffect(() => {
    if (!externalCommand || handledExtIdRef.current === externalCommand.id) return;
    handledExtIdRef.current = externalCommand.id;
    void Promise.resolve().then(() => {
      setMode(externalCommand.mode);
      const expr = (externalCommand.expr || "").trim();
      if (externalCommand.mode === "func2d" && expr) {
        setCurves((prev) => {
          const rest = prev.slice(1);
          const first = prev[0] || { id: "c1", color: "#22d3ee", strokeWidth: 3, dashed: false };
          return [{ ...first, expr, label: `f(x) = ${expr}` }, ...rest];
        });
      } else if (externalCommand.mode === "chart3d") {
        setMode3d("surface");
        if (expr) setFormula3d(expr);
      }
    });
  }, [externalCommand]);

  const coloredRows = useMemo(
    () =>
      rows.map((r, i) => ({
        ...r,
        resolvedColor: r.color || activePalette[i % activePalette.length],
      })),
    [rows, activePalette]
  );

  const applyPalette = (idx: number) => {
    setPaletteIdx(idx);
    const pal = PALETTES[idx].colors;
    setRows((prev) => prev.map((r, i) => ({ ...r, color: pal[i % pal.length] })));
  };

  const compiledCurves = useMemo(() => {
    return curves.map((c) => {
      try {
        const fn = compileMathExpr(c.expr);
        return { ...c, fn, error: "" };
      } catch (e) {
        return { ...c, fn: null, error: e instanceof Error ? e.message : "公式无效" };
      }
    });
  }, [curves]);

  const rawMax = Math.max(5, ...coloredRows.map((r) => Math.max(0, r.value)));
  const maxVal = computeNiceAxisMax(rawMax);
  const totalVal = Math.max(1, coloredRows.reduce((s, r) => s + Math.max(0, r.value), 0));

  const bgFill = darkCanvas ? "#0b1424" : "#ffffff";
  const inkFill = darkCanvas ? "#f8fafc" : "#0f172a";
  const subFill = darkCanvas ? "#94a3b8" : "#475569";
  const gridStroke = darkCanvas ? "rgba(148,163,184,0.22)" : "rgba(15,23,42,0.12)";
  const axisStroke = darkCanvas ? "rgba(226,232,240,0.65)" : "rgba(15,23,42,0.6)";

  const exportSvgFile = () => {
    if (!svgRef.current) return;
    const xml = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${chartTitle || "zhixi-chart"}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPng2x = () => {
    if (mode === "chart3d") {
      export3dRef.current?.();
      return;
    }
    if (!svgRef.current) return;
    const xml = new XMLSerializer().serializeToString(svgRef.current);
    const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 760;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `${chartTitle || "zhixi-chart"}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const mapX = useCallback(
    (x: number) => {
      const span = Math.max(1e-6, xMax - xMin);
      return 64 + ((x - xMin) / span) * 524;
    },
    [xMin, xMax]
  );

  const mapY = useCallback(
    (y: number) => {
      const span = Math.max(1e-6, yMax - yMin);
      return 310 - ((y - yMin) / span) * 246;
    },
    [yMin, yMax]
  );

  const registerExport3d = useCallback((fn: () => void) => {
    export3dRef.current = fn;
  }, []);

  return (
    <div className="lx-studio-grid">
      <section className="lx-card lx-studio-panel">
        <h3>1. 图表类型、配色与属性定制</h3>

        <div className="lx-pill-group" role="tablist" aria-label="图表画室类型">
          {(
            [
              ["bar", "柱状图"],
              ["line", "折线图"],
              ["donut", "环形占比"],
              ["func2d", "2D 函数坐标图"],
              ["chart3d", "3D 曲面与图表"],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              data-testid={`chart-mode-${k}`}
              className={`lx-chip ${mode === k ? "is-active" : ""}`}
              onClick={() => setMode(k)}
            >
              {lbl}
            </button>
          ))}
        </div>

        {(mode === "bar" || mode === "line" || mode === "donut" || mode === "chart3d") && (
          <div className="lx-btn-row">
            <button type="button" className="lx-chip" onClick={onLoadProfile}>
              载入 6 维学习画像
            </button>
            <button type="button" className="lx-chip" onClick={onLoadTopics}>
              载入知识主题分布
            </button>
          </div>
        )}
        {chartNote && <div className="lx-muted-note">{chartNote}</div>}

        <div className="lx-studio-v2-row2">
          <label className="lx-field">
            <span>图表主标题</span>
            <input type="text" value={chartTitle} onChange={(e) => setChartTitle(e.target.value)} />
          </label>
          <label className="lx-field">
            <span>副标题说明</span>
            <input type="text" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
          </label>
        </div>

        <div className="lx-field">
          <span>主题配色方案与画布底色</span>
          <div className="lx-pill-group">
            {PALETTES.map((p, idx) => (
              <button
                key={p.name}
                type="button"
                className={`lx-chip ${paletteIdx === idx ? "is-active" : ""}`}
                onClick={() => applyPalette(idx)}
              >
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: 999,
                    background: p.colors[0],
                    marginRight: 5,
                  }}
                />
                {p.name}
              </button>
            ))}
            <button
              type="button"
              className="lx-chip"
              onClick={() => setDarkCanvas((v) => !v)}
            >
              {darkCanvas ? "🌙 深色大屏底" : "☀️ 论文白底"}
            </button>
          </div>
        </div>

        {mode === "func2d" ? (
          <>
            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>X 轴名称 & 单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={funcXLabel} onChange={(e) => setFuncXLabel(e.target.value)} placeholder="X 轴名" />
                  <input type="text" value={funcXUnit} onChange={(e) => setFuncXUnit(e.target.value)} placeholder="单位(如 s/rad)" />
                </div>
              </label>
              <label className="lx-field">
                <span>Y 轴名称 & 单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={funcYLabel} onChange={(e) => setFuncYLabel(e.target.value)} placeholder="Y 轴名" />
                  <input type="text" value={funcYUnit} onChange={(e) => setFuncYUnit(e.target.value)} placeholder="单位(如 mV)" />
                </div>
              </label>
            </div>

            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>X 范围 [min, max]</span>
                <div className="lx-studio-v2-inline">
                  <input type="number" value={xMin} onChange={(e) => setXMin(Number(e.target.value))} />
                  <input type="number" value={xMax} onChange={(e) => setXMax(Number(e.target.value))} />
                </div>
              </label>
              <label className="lx-field">
                <span>Y 范围 [min, max]</span>
                <div className="lx-studio-v2-inline">
                  <input type="number" value={yMin} onChange={(e) => setYMin(Number(e.target.value))} />
                  <input type="number" value={yMax} onChange={(e) => setYMax(Number(e.target.value))} />
                </div>
              </label>
            </div>

            <div className="lx-field">
              <span>函数曲线列表（支持 sin/cos/tan/exp/ln/sqrt/abs/pi/e）</span>
              <div className="lx-chart-rows">
                {compiledCurves.map((c, idx) => (
                  <div key={c.id} className="lx-studio-func-row">
                    <input
                      type="color"
                      value={c.color}
                      aria-label="曲线颜色"
                      onChange={(e) =>
                        setCurves((prev) => prev.map((it, i) => (i === idx ? { ...it, color: e.target.value } : it)))
                      }
                    />
                    <input
                      type="text"
                      value={c.expr}
                      placeholder="y = sin(x)"
                      onChange={(e) =>
                        setCurves((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, expr: e.target.value, label: `函数 ${idx + 1}` } : it
                          )
                        )
                      }
                    />
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={0.5}
                      value={c.strokeWidth}
                      title={`线宽 ${c.strokeWidth}px`}
                      onChange={(e) =>
                        setCurves((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, strokeWidth: Number(e.target.value) } : it))
                        )
                      }
                    />
                    <button
                      type="button"
                      className={`lx-chip ${c.dashed ? "is-active" : ""}`}
                      onClick={() =>
                        setCurves((prev) => prev.map((it, i) => (i === idx ? { ...it, dashed: !it.dashed } : it)))
                      }
                    >
                      虚线
                    </button>
                    <button
                      type="button"
                      className="lx-chip"
                      disabled={curves.length <= 1}
                      onClick={() => setCurves((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ✕
                    </button>
                    {c.error && <span style={{ color: "#ef4444", fontSize: 11, gridColumn: "1 / -1" }}>{c.error}</span>}
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="lx-chip"
                onClick={() =>
                  setCurves((prev) => [
                    ...prev,
                    {
                      id: `c${Date.now()}`,
                      expr: "cos(x)",
                      label: `曲线 ${prev.length + 1}`,
                      color: activePalette[prev.length % activePalette.length],
                      strokeWidth: 2.5,
                      dashed: false,
                    },
                  ])
                }
              >
                + 添加函数曲线
              </button>
            </div>
          </>
        ) : mode === "chart3d" ? (
          <>
            <div className="lx-pill-group">
              {(
                [
                  ["surface", "3D 函数曲面 z=f(x,y)"],
                  ["bar3d", "3D 立体柱状图"],
                  ["scatter3d", "3D 空间散点"],
                ] as const
              ).map(([m3, lbl]) => (
                <button
                  key={m3}
                  type="button"
                  data-testid={`chart-3d-${m3}`}
                  className={`lx-chip ${mode3d === m3 ? "is-active" : ""}`}
                  onClick={() => setMode3d(m3)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {mode3d === "surface" && (
              <>
                <label className="lx-field">
                  <span>曲面方程 z = f(x, y)</span>
                  <input
                    type="text"
                    data-testid="chart-3d-formula"
                    value={formula3d}
                    onChange={(e) => setFormula3d(e.target.value)}
                    placeholder="例如：sin(x) * cos(y) 或 exp(-(x^2+y^2)/8)"
                  />
                </label>

                <div className="lx-studio-v2-row2">
                  <label className="lx-field">
                    <span>X 范围 [min, max]</span>
                    <div className="lx-studio-v2-inline">
                      <input type="number" value={xMin} onChange={(e) => setXMin(Number(e.target.value))} />
                      <input type="number" value={xMax} onChange={(e) => setXMax(Number(e.target.value))} />
                    </div>
                  </label>
                  <label className="lx-field">
                    <span>Y 范围 [min, max]</span>
                    <div className="lx-studio-v2-inline">
                      <input type="number" value={yMin} onChange={(e) => setYMin(Number(e.target.value))} />
                      <input type="number" value={yMax} onChange={(e) => setYMax(Number(e.target.value))} />
                    </div>
                  </label>
                </div>
              </>
            )}

            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>X / Y 轴单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={funcXUnit} onChange={(e) => setFuncXUnit(e.target.value)} placeholder="X 单位" />
                  <input type="text" value={funcYUnit} onChange={(e) => setFuncYUnit(e.target.value)} placeholder="Y 单位" />
                </div>
              </label>
              <label className="lx-field">
                <span>Z 轴名称与单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={zLabel} onChange={(e) => setZLabel(e.target.value)} placeholder="Z 名称" />
                  <input type="text" value={zUnit} onChange={(e) => setZUnit(e.target.value)} placeholder="Z 单位" />
                </div>
              </label>
            </div>

            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>低谷色 → 峰值色</span>
                <div className="lx-studio-v2-inline">
                  <input type="color" value={colorLow3d} onChange={(e) => setColorLow3d(e.target.value)} />
                  <input type="color" value={colorHigh3d} onChange={(e) => setColorHigh3d(e.target.value)} />
                </div>
              </label>
              <label className="lx-field">
                <span>{mode3d === "surface" ? `网格线透明度 (${wireOpacity3d})` : `柱体/散点粗细 (${strokeThickness})`}</span>
                {mode3d === "surface" ? (
                  <input
                    type="range"
                    min={0.08}
                    max={0.8}
                    step={0.04}
                    value={wireOpacity3d}
                    onChange={(e) => setWireOpacity3d(Number(e.target.value))}
                  />
                ) : (
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={0.5}
                    value={strokeThickness}
                    onChange={(e) => setStrokeThickness(Number(e.target.value))}
                  />
                )}
              </label>
            </div>

            <div className="lx-btn-row">
              {mode3d === "surface" && (
                <button type="button" className={`lx-chip ${wireframe3d ? "is-active" : ""}`} onClick={() => setWireframe3d((v) => !v)}>
                  {wireframe3d ? "✓ 显示曲面网格" : "隐藏网格线"}
                </button>
              )}
              <button type="button" className={`lx-chip ${autoRotate3d ? "is-active" : ""}`} onClick={() => setAutoRotate3d((v) => !v)}>
                {autoRotate3d ? "⏸ 暂停自动旋转" : "▶ 开启自动旋转"}
              </button>
            </div>
            {(mode3d === "bar3d" || mode3d === "scatter3d") && (
              <div className="lx-chart-rows">
                {coloredRows.map((row, idx) => (
                  <div key={idx} className="lx-chart-row lx-chart-row--color">
                    <input
                      type="color"
                      value={row.resolvedColor}
                      aria-label={`选择${row.label}颜色`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, color: val } : r)));
                      }}
                    />
                    <input
                      type="text"
                      value={row.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, label: val, fullLabel: val } : r)));
                      }}
                    />
                    <input
                      type="number"
                      value={row.value}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 0;
                        setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, value: val } : r)));
                      }}
                    />
                    <button
                      type="button"
                      className="lx-chip"
                      disabled={rows.length <= 2}
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            {err3d && <div className="lx-alert">{err3d}</div>}
          </>
        ) : (
          <>
            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>X 轴名称 & 单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={xLabel} onChange={(e) => setXLabel(e.target.value)} placeholder="X 轴" />
                  <input type="text" value={xUnit} onChange={(e) => setXUnit(e.target.value)} placeholder="单位" />
                </div>
              </label>
              <label className="lx-field">
                <span>Y 轴名称 & 单位</span>
                <div className="lx-studio-v2-inline">
                  <input type="text" value={yLabel} onChange={(e) => setYLabel(e.target.value)} placeholder="Y 轴" />
                  <input type="text" value={yUnit} onChange={(e) => setYUnit(e.target.value)} placeholder="单位" />
                </div>
              </label>
            </div>

            <div className="lx-studio-v2-row2">
              <label className="lx-field">
                <span>{mode === "bar" ? `柱宽比例 (${barWidthRatio}%)` : `线条/环粗细 (${strokeThickness}px)`}</span>
                {mode === "bar" ? (
                  <input type="range" min={25} max={85} value={barWidthRatio} onChange={(e) => setBarWidthRatio(Number(e.target.value))} />
                ) : (
                  <input type="range" min={1.5} max={8} step={0.5} value={strokeThickness} onChange={(e) => setStrokeThickness(Number(e.target.value))} />
                )}
              </label>
              <div className="lx-field">
                <span>视觉辅助开关</span>
                <div className="lx-btn-row">
                  <button type="button" className={`lx-chip ${showGrid ? "is-active" : ""}`} onClick={() => setShowGrid((v) => !v)}>网格线</button>
                  <button type="button" className={`lx-chip ${showLabels ? "is-active" : ""}`} onClick={() => setShowLabels((v) => !v)}>数值标签</button>
                  <button type="button" className={`lx-chip ${showLegend ? "is-active" : ""}`} onClick={() => setShowLegend((v) => !v)}>图例</button>
                </div>
              </div>
            </div>

            <div className="lx-chart-rows">
              {coloredRows.map((row, idx) => (
                <div key={idx} className="lx-chart-row lx-chart-row--color">
                  <input
                    type="color"
                    value={row.resolvedColor}
                    aria-label={`选择${row.label}颜色`}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, color: val } : r)));
                    }}
                  />
                  <input
                    type="text"
                    value={row.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, label: val, fullLabel: val } : r)));
                    }}
                  />
                  <input
                    type="number"
                    value={row.value}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, value: val } : r)));
                    }}
                  />
                  <button
                    type="button"
                    className="lx-chip"
                    disabled={rows.length <= 2}
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="lx-btn-row">
          {(mode !== "func2d" && !(mode === "chart3d" && mode3d === "surface")) && (
            <button
              type="button"
              className="lx-chip"
              disabled={rows.length >= 10}
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    label: `指标${prev.length + 1}`,
                    value: 60,
                    color: activePalette[prev.length % activePalette.length],
                  },
                ])
              }
            >
              + 添加数据项
            </button>
          )}
          {mode !== "chart3d" && (
            <button type="button" className="btn btn-outline" onClick={exportSvgFile}>
              导出矢量 SVG
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={exportPng2x}>
            导出高清 PNG
          </button>
        </div>
      </section>

      <section className="lx-card lx-studio-preview">
        <div className="lx-chain-head">
          <div>
            <h3>{chartTitle}</h3>
            {subtitle && <span className="lx-muted-note">{subtitle}</span>}
          </div>
          {mode === "func2d" && hoverPoint && (
            <span className="lx-card-tag">
              ({hoverPoint.x.toFixed(2)} {funcXUnit}, {hoverPoint.y.toFixed(2)} {funcYUnit})
            </span>
          )}
          {mode !== "func2d" && mode !== "chart3d" && hoveredIdx !== null && coloredRows[hoveredIdx] && (
            <span className="lx-card-tag">
              {coloredRows[hoveredIdx].fullLabel || coloredRows[hoveredIdx].label}: {coloredRows[hoveredIdx].value} {yUnit}
            </span>
          )}
        </div>

        {mode === "chart3d" ? (
          <StudioChart3DCanvas
            mode={mode3d}
            formula={formula3d}
            xRange={[xMin, xMax]}
            yRange={[yMin, yMax]}
            xLabel={funcXLabel}
            xUnit={funcXUnit}
            yLabel="y"
            yUnit={funcYUnit}
            zLabel={zLabel}
            zUnit={zUnit}
            surfaceColorLow={colorLow3d}
            surfaceColorHigh={colorHigh3d}
            wireframe={wireframe3d}
            wireOpacity={wireOpacity3d}
            itemSize={strokeThickness}
            darkCanvas={darkCanvas}
            autoRotate={autoRotate3d}
            dataRows={coloredRows.map((r) => ({
              label: r.label,
              value: r.value,
              color: r.resolvedColor,
            }))}
            onError={setErr3d}
            onRegisterExport={registerExport3d}
          />
        ) : mode === "func2d" ? (
          <div className="lx-svg-wrap">
            <svg
              ref={svgRef}
              viewBox="0 0 640 380"
              width="100%"
              height="380"
              role="img"
              aria-label={chartTitle}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const px = ((e.clientX - rect.left) / rect.width) * 640;
                const py = ((e.clientY - rect.top) / rect.height) * 380;
                if (px >= 64 && px <= 588 && py >= 64 && py <= 310) {
                  const xv = xMin + ((px - 64) / 524) * (xMax - xMin);
                  const yv = yMax - ((py - 64) / 246) * (yMax - yMin);
                  setHoverPoint({ x: xv, y: yv });
                } else {
                  setHoverPoint(null);
                }
              }}
              onMouseLeave={() => setHoverPoint(null)}
            >
              <defs>
                <clipPath id="math2d-plot-clip">
                  <rect x="64" y="64" width="524" height="246" />
                </clipPath>
              </defs>
              <rect width="640" height="380" rx="14" fill={bgFill} />
              <text x="64" y="34" fontSize="15" fontWeight="700" fill={inkFill}>{chartTitle}</text>
              <text x="64" y="50" fontSize="11" fill={subFill}>
                {funcYLabel}{funcYUnit ? ` (${funcYUnit})` : ""} vs {funcXLabel}{funcXUnit ? ` (${funcXUnit})` : ""}
              </text>

              {showGrid &&
                [0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const gx = 64 + t * 524;
                  const gy = 310 - t * 246;
                  const xTick = xMin + t * (xMax - xMin);
                  const yTick = yMin + t * (yMax - yMin);
                  return (
                    <g key={t}>
                      <line x1={gx} y1="64" x2={gx} y2="310" stroke={gridStroke} strokeDasharray="3 4" />
                      <line x1="64" y1={gy} x2="588" y2={gy} stroke={gridStroke} strokeDasharray="3 4" />
                      <text x={gx} y="328" textAnchor="middle" fontSize="10.5" fill={subFill}>{xTick.toFixed(1)}</text>
                      <text x="56" y={gy + 3} textAnchor="end" fontSize="10.5" fill={subFill}>{yTick.toFixed(1)}</text>
                    </g>
                  );
                })}

              {yMin <= 0 && yMax >= 0 && (
                <line x1="64" y1={mapY(0)} x2="588" y2={mapY(0)} stroke={axisStroke} strokeWidth="1.4" />
              )}
              {xMin <= 0 && xMax >= 0 && (
                <line x1={mapX(0)} y1="64" x2={mapX(0)} y2="310" stroke={axisStroke} strokeWidth="1.4" />
              )}

              <text x="326" y="350" textAnchor="middle" fontSize="11.5" fontWeight="600" fill={inkFill}>
                {funcXLabel} {funcXUnit ? `(${funcXUnit})` : ""}
              </text>

              <g clipPath="url(#math2d-plot-clip)">
                {compiledCurves.map((c) => {
                  if (!c.fn) return null;
                  const segs: string[] = [];
                  let curPts: string[] = [];
                  const samples = 220;
                  const ySpan = Math.max(1, yMax - yMin);
                  const extremeCap = Math.max(Math.abs(yMin), Math.abs(yMax)) + ySpan * 6;
                  for (let i = 0; i <= samples; i++) {
                    const xv = xMin + (i / samples) * (xMax - xMin);
                    const yv = c.fn(xv);
                    if (!Number.isFinite(yv) || Math.abs(yv) > extremeCap) {
                      if (curPts.length > 1) segs.push(curPts.join(" "));
                      curPts = [];
                      continue;
                    }
                    curPts.push(`${mapX(xv).toFixed(1)},${mapY(yv).toFixed(1)}`);
                  }
                  if (curPts.length > 1) segs.push(curPts.join(" "));

                  return segs.map((pts, si) => (
                    <polyline
                      key={`${c.id}-${si}`}
                      fill="none"
                      stroke={c.color}
                      strokeWidth={c.strokeWidth}
                      strokeDasharray={c.dashed ? "6 4" : undefined}
                      strokeLinecap="round"
                      points={pts}
                    />
                  ));
                })}
              </g>

              {hoverPoint && (
                <g>
                  <line x1={mapX(hoverPoint.x)} y1="64" x2={mapX(hoverPoint.x)} y2="310" stroke="#38bdf8" strokeDasharray="3 3" opacity="0.7" />
                  <line x1="64" y1={mapY(hoverPoint.y)} x2="588" y2={mapY(hoverPoint.y)} stroke="#38bdf8" strokeDasharray="3 3" opacity="0.7" />
                </g>
              )}
            </svg>
          </div>
        ) : (
          <div className="lx-svg-wrap">
            <svg ref={svgRef} viewBox="0 0 640 380" width="100%" height="380" role="img" aria-label={chartTitle}>
              <defs>
                <clipPath id="math2d-plot-clip">
                  <rect x="64" y="64" width="524" height="246" />
                </clipPath>
              </defs>
              <rect width="640" height="380" rx="14" fill={bgFill} />
              <text x="58" y="34" fontSize="15" fontWeight="700" fill={inkFill}>{chartTitle}</text>
              <text x="58" y="50" fontSize="11" fill={subFill}>
                {yLabel}{yUnit ? ` (${yUnit})` : ""} · {xLabel}{xUnit ? ` (${xUnit})` : ""}
              </text>

              {mode === "bar" && (
                <g>
                  {showGrid &&
                    [0.25, 0.5, 0.75, 1].map((lv) => {
                      const y = 304 - lv * 224;
                      return (
                        <g key={lv}>
                          <line x1="58" y1={y} x2="606" y2={y} stroke={gridStroke} strokeDasharray="3 4" />
                          <text x="50" y={y + 4} textAnchor="end" fontSize="11" fill={subFill}>
                            {Math.round(maxVal * lv)}{yUnit ? yUnit : ""}
                          </text>
                        </g>
                      );
                    })}
                  <line x1="58" y1="304" x2="606" y2="304" stroke={axisStroke} strokeWidth="1.5" />
                  {coloredRows.map((r, i) => {
                    const slot = 536 / coloredRows.length;
                    const bw = Math.min(64, slot * (barWidthRatio / 100));
                    const bh = Math.max(4, (Math.max(0, r.value) / maxVal) * 224);
                    const x = 64 + i * slot + (slot - bw) / 2;
                    const y = 304 - bh;
                    return (
                      <g
                        key={i}
                        style={{ cursor: "pointer" }}
                        onMouseEnter={() => setHoveredIdx(i)}
                        onMouseLeave={() => setHoveredIdx(null)}
                      >
                        <rect
                          x={x}
                          y={y}
                          width={bw}
                          height={bh}
                          rx="6"
                          fill={r.resolvedColor}
                          opacity={hoveredIdx === null || hoveredIdx === i ? 0.95 : 0.46}
                        />
                        {showLabels && (
                          <text x={x + bw / 2} y={y - 8} textAnchor="middle" fontSize="12" fontWeight="700" fill={inkFill}>
                            {r.value}{yUnit}
                          </text>
                        )}
                        <text x={x + bw / 2} y="328" textAnchor="middle" fontSize="11" fill={subFill}>
                          {r.label.slice(0, 12)}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {mode === "line" && (
                <g>
                  {showGrid &&
                    [0.25, 0.5, 0.75, 1].map((lv) => {
                      const y = 304 - lv * 224;
                      return (
                        <g key={lv}>
                          <line x1="58" y1={y} x2="606" y2={y} stroke={gridStroke} strokeDasharray="3 4" />
                          <text x="50" y={y + 4} textAnchor="end" fontSize="11" fill={subFill}>
                            {Math.round(maxVal * lv)}{yUnit}
                          </text>
                        </g>
                      );
                    })}
                  <line x1="58" y1="304" x2="606" y2="304" stroke={axisStroke} strokeWidth="1.5" />
                  <polyline
                    fill="none"
                    stroke={coloredRows[0]?.resolvedColor || "#38bdf8"}
                    strokeWidth={strokeThickness}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={coloredRows
                      .map((r, i) => {
                        const x = coloredRows.length === 1 ? 330 : 88 + (i / (coloredRows.length - 1)) * 490;
                        const y = 304 - (Math.max(0, r.value) / maxVal) * 224;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(" ")}
                  />
                  {coloredRows.map((r, i) => {
                    const x = coloredRows.length === 1 ? 330 : 88 + (i / (coloredRows.length - 1)) * 490;
                    const y = 304 - (Math.max(0, r.value) / maxVal) * 224;
                    return (
                      <g key={i} style={{ cursor: "pointer" }} onMouseEnter={() => setHoveredIdx(i)} onMouseLeave={() => setHoveredIdx(null)}>
                        <circle cx={x} cy={y} r={hoveredIdx === i ? 8 : 5.5} fill={bgFill} stroke={r.resolvedColor} strokeWidth="3" />
                        {showLabels && (
                          <text x={x} y={y - 12} textAnchor="middle" fontSize="12" fontWeight="700" fill={inkFill}>
                            {r.value}{yUnit}
                          </text>
                        )}
                        <text x={x} y="328" textAnchor="middle" fontSize="11" fill={subFill}>
                          {r.label.slice(0, 12)}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {mode === "donut" && (
                <g>
                  {(() => {
                    const cx = 210;
                    const cy = 205;
                    const radius = 102;
                    const circ = 2 * Math.PI * radius;
                    let offset = 0;
                    return coloredRows.map((r, i) => {
                      const frac = Math.max(0, r.value) / totalVal;
                      const segLen = frac * circ;
                      const el = (
                        <circle
                          key={i}
                          cx={cx}
                          cy={cy}
                          r={radius}
                          fill="none"
                          stroke={r.resolvedColor}
                          strokeWidth={hoveredIdx === i ? strokeThickness * 8 + 14 : strokeThickness * 7 + 10}
                          strokeDasharray={`${segLen} ${circ - segLen}`}
                          strokeDashoffset={-offset}
                          transform={`rotate(-90 ${cx} ${cy})`}
                          style={{ cursor: "pointer" }}
                          onMouseEnter={() => setHoveredIdx(i)}
                          onMouseLeave={() => setHoveredIdx(null)}
                        />
                      );
                      offset += segLen;
                      return el;
                    });
                  })()}
                  <text x="210" y="198" textAnchor="middle" fontSize="12" fill={subFill}>合计</text>
                  <text x="210" y="224" textAnchor="middle" fontSize="22" fontWeight="700" fill={inkFill}>
                    {totalVal}{yUnit}
                  </text>
                  {coloredRows.map((r, i) => (
                    <g key={i} transform={`translate(366, ${90 + i * 26})`}>
                      <rect width="12" height="12" rx="3" fill={r.resolvedColor} />
                      <text x="18" y="10" fontSize="12" fill={inkFill}>
                        {r.label} ({Math.round((Math.max(0, r.value) / totalVal) * 100)}%)
                      </text>
                    </g>
                  ))}
                </g>
              )}
            </svg>
          </div>
        )}

        {showLegend && mode !== "chart3d" && (
          <div className="lx-prompt-chips">
            {mode === "func2d"
              ? curves.map((c) => (
                  <span key={c.id} className="lx-muted-note" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <i style={{ width: 12, height: 3, background: c.color, display: "inline-block" }} />
                    {c.label}: y = {c.expr}
                  </span>
                ))
              : coloredRows.map((r, i) => (
                  <span key={i} className="lx-muted-note" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <i style={{ width: 8, height: 8, borderRadius: 2, background: r.resolvedColor, display: "inline-block" }} />
                    {r.fullLabel || r.label}: {r.value}{yUnit}
                  </span>
                ))}
          </div>
        )}
      </section>
    </div>
  );
}
