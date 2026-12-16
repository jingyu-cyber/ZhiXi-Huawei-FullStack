import type { PlanetThemePreset } from "@/lib/features";

/**
 * 程序化生成高清无缝行星 PBR 贴图组（1536×768 地表 / 凹凸 / 海洋高光粗糙度 / 暗面发光）
 * 以及 2048×64 精细土星环与冰晶星尘粒子贴图。无任何外网请求。
 */

export interface PlanetTextureBundle {
  surface: HTMLCanvasElement;
  bump: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
  emissive: HTMLCanvasElement;
}

type Rgb = [number, number, number];

interface SurfaceThemeStops {
  deep: Rgb;
  mid: Rgb;
  shelf: Rgb;
  land: Rgb;
  plateau: Rgb;
  high: Rgb;
  pole: Rgb;
  emissiveColor: Rgb;
  seedOffset: number;
  bandWeight: number;
  mode: "terra" | "aurora" | "solar" | "nebula";
}

const SURFACE_THEMES: Record<PlanetThemePreset, SurfaceThemeStops> = {
  terra: {
    deep: [7, 22, 66],
    mid: [14, 72, 152],
    shelf: [22, 178, 212],
    land: [26, 152, 96],
    plateau: [218, 168, 66],
    high: [246, 224, 178],
    pole: [236, 248, 255],
    emissiveColor: [255, 204, 102],
    seedOffset: 0,
    bandWeight: 0,
    mode: "terra",
  },
  aurora: {
    deep: [8, 16, 54],
    mid: [18, 60, 128],
    shelf: [18, 192, 172],
    land: [46, 214, 150],
    plateau: [122, 136, 248],
    high: [204, 192, 255],
    pole: [228, 250, 255],
    emissiveColor: [74, 246, 212],
    seedOffset: 37,
    bandWeight: 0.22,
    mode: "aurora",
  },
  solar: {
    deep: [88, 20, 10],
    mid: [168, 52, 14],
    shelf: [232, 112, 22],
    land: [246, 158, 16],
    plateau: [252, 196, 48],
    high: [255, 244, 206],
    pole: [255, 228, 168],
    emissiveColor: [255, 132, 36],
    seedOffset: 73,
    bandWeight: 0.42,
    mode: "solar",
  },
  nebula: {
    deep: [30, 10, 58],
    mid: [84, 24, 136],
    shelf: [148, 48, 236],
    land: [216, 38, 122],
    plateau: [244, 116, 188],
    high: [176, 244, 255],
    pole: [246, 228, 255],
    emissiveColor: [236, 120, 255],
    seedOffset: 113,
    bandWeight: 0.28,
    mode: "nebula",
  },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function lerpRgb(c1: Rgb, c2: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * k),
    Math.round(c1[1] + (c2[1] - c1[1]) * k),
    Math.round(c1[2] + (c2[2] - c1[2]) * k),
  ];
}

function hash2D(ix: number, iy: number, periodX: number, seed: number): number {
  let wx = ix % periodX;
  if (wx < 0) wx += periodX;
  let h =
    Math.imul(wx + 374761393, 668265263) ^
    Math.imul(iy + 1274126177, 2246822519) ^
    Math.imul(seed + 1, 3266489917);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise2D(x: number, y: number, periodX: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, periodX, seed);
  const b = hash2D(ix + 1, iy, periodX, seed);
  const c = hash2D(ix, iy + 1, periodX, seed);
  const d = hash2D(ix + 1, iy + 1, periodX, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  seed: number,
  octaves = 5
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freqX = baseFreqX;
  let freqY = baseFreqY;

  for (let o = 0; o < octaves; o += 1) {
    sum += amp * periodicNoise2D(u * freqX, v * freqY, freqX, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    freqX *= 2;
    freqY *= 2;
  }
  return sum / norm;
}

function ridgedFbm(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  seed: number,
  octaves = 5
): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let freqX = baseFreqX;
  let freqY = baseFreqY;

  for (let o = 0; o < octaves; o += 1) {
    const n = periodicNoise2D(u * freqX, v * freqY, freqX, seed + o * 23);
    const ridge = 1 - Math.abs(2 * n - 1);
    sum += amp * ridge * ridge;
    norm += amp;
    amp *= 0.5;
    freqX *= 2;
    freqY *= 2;
  }
  return sum / norm;
}

function createCanvasPair(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  img: ImageData | null;
} {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const img = ctx ? ctx.createImageData(width, height) : null;
  return { canvas, ctx, img };
}

/**
 * 同步生成高清 PBR 行星四通道贴图组（surface + bump + roughness + emissive）。
 * 使用统一域畸变 + 山脊多重分形高度场，海岸线、山地浮雕、海面反光与暗面城市群落高度一致。
 */
export function createPlanetTextureBundle(
  preset: PlanetThemePreset = "terra",
  width = 1536,
  height = 768
): PlanetTextureBundle {
  const surf = createCanvasPair(width, height);
  const bump = createCanvasPair(width, height);
  const rough = createCanvasPair(width, height);
  const emis = createCanvasPair(width, height);

  if (!surf.img || !bump.img || !rough.img || !emis.img) {
    return {
      surface: surf.canvas,
      bump: bump.canvas,
      roughness: rough.canvas,
      emissive: emis.canvas,
    };
  }

  const st = SURFACE_THEMES[preset] ?? SURFACE_THEMES.terra;
  const sData = surf.img.data;
  const bData = bump.img.data;
  const rData = rough.img.data;
  const eData = emis.img.data;

  for (let y = 0; y < height; y += 1) {
    const v = y / height;
    const lat = Math.abs(v - 0.5) * 2;
    const bandWave = Math.sin(v * Math.PI * 12) * 0.075 * st.bandWeight;
    const rowOffset = y * width;

    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      const warp = periodicFbm(u, v, 5, 3, 11 + st.seedOffset, 3);
      const heightVal = clamp01(
        periodicFbm(u + warp * 0.095, v + warp * 0.06, 8, 4, 29 + st.seedOffset, 6) + bandWave
      );
      const ridge = ridgedFbm(u + warp * 0.055, v - warp * 0.035, 16, 8, 53 + st.seedOffset, 5);
      const fine = periodicFbm(u, v, 36, 18, 79 + st.seedOffset, 4);

      let rgb: Rgb;
      let bumpByte: number;
      let roughByte: number;
      let glow = 0;

      if (heightVal < 0.46) {
        rgb = lerpRgb(st.deep, st.mid, heightVal / 0.46);
        bumpByte = 0;
        roughByte = clampByte(46 + fine * 14);
        if (st.mode === "solar" && heightVal < 0.34) {
          glow = clamp01((0.34 - heightVal) * 4.2) * 0.85;
        }
      } else if (heightVal < 0.51) {
        rgb = lerpRgb(st.mid, st.shelf, (heightVal - 0.46) / 0.05);
        bumpByte = clampByte(((heightVal - 0.46) / 0.05) * 12);
        roughByte = clampByte(54 + fine * 18);
      } else if (heightVal < 0.65) {
        const landMix = (heightVal - 0.51) / 0.14;
        rgb = lerpRgb(st.land, st.plateau, clamp01(landMix * 0.7 + ridge * 0.42));
        bumpByte = clampByte(36 + landMix * 105 + ridge * 92 + (fine - 0.5) * 28);
        roughByte = clampByte(198 + fine * 36);
        if (st.mode === "terra" && heightVal < 0.57 && fine > 0.66 && lat < 0.68) {
          glow = clamp01((fine - 0.66) * 4.5) * 0.85;
        }
      } else {
        const highMix = (heightVal - 0.65) / 0.25;
        rgb = lerpRgb(st.plateau, st.high, clamp01(highMix * 0.6 + ridge * 0.55));
        bumpByte = clampByte(120 + highMix * 60 + ridge * 75 + (fine - 0.5) * 24);
        roughByte = clampByte(210 + fine * 30);
      }

      if (st.mode === "aurora" && ridge > 0.68 && lat > 0.4) {
        glow = clamp01((ridge - 0.68) * 3.4) * 0.9;
      } else if (st.mode === "solar" && ridge > 0.72) {
        glow = Math.max(glow, clamp01((ridge - 0.72) * 3.8));
      } else if (st.mode === "nebula" && ridge > 0.71) {
        glow = clamp01((ridge - 0.71) * 3.5) * 0.82;
      }

      const detailDelta = (fine - 0.5) * 44 + (heightVal >= 0.51 ? (ridge - 0.32) * 28 : 0);
      rgb = [
        clampByte(rgb[0] + detailDelta),
        clampByte(rgb[1] + detailDelta * 0.9),
        clampByte(rgb[2] + detailDelta * 0.8),
      ];

      const iceThreshold = 0.79 + (heightVal - 0.5) * 0.12;
      if (lat > iceThreshold) {
        const iceBlend = clamp01((lat - iceThreshold) / 0.12);
        rgb = lerpRgb(rgb, st.pole, iceBlend);
        roughByte = clampByte(lerp(roughByte, 232, iceBlend));
        bumpByte = clampByte(lerp(bumpByte, Math.max(bumpByte, 88), iceBlend));
      }

      const idx = (rowOffset + x) * 4;
      sData[idx] = rgb[0];
      sData[idx + 1] = rgb[1];
      sData[idx + 2] = rgb[2];
      sData[idx + 3] = 255;

      bData[idx] = bumpByte;
      bData[idx + 1] = bumpByte;
      bData[idx + 2] = bumpByte;
      bData[idx + 3] = 255;

      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;

      eData[idx] = clampByte(st.emissiveColor[0] * glow);
      eData[idx + 1] = clampByte(st.emissiveColor[1] * glow);
      eData[idx + 2] = clampByte(st.emissiveColor[2] * glow);
      eData[idx + 3] = 255;
    }
  }

  surf.ctx?.putImageData(surf.img, 0, 0);
  bump.ctx?.putImageData(bump.img, 0, 0);
  rough.ctx?.putImageData(rough.img, 0, 0);
  emis.ctx?.putImageData(emis.img, 0, 0);

  return {
    surface: surf.canvas,
    bump: bump.canvas,
    roughness: rough.canvas,
    emissive: emis.canvas,
  };
}

/**
 * 单独生成行星地表彩色纹理（向后兼容接口，内部复用高清纹理管线）
 */
export function createPlanetSurfaceCanvas(
  width = 1536,
  height = 768,
  preset: PlanetThemePreset = "terra"
): HTMLCanvasElement {
  return createPlanetTextureBundle(preset, width, height).surface;
}

/**
 * 单独生成行星地形凹凸高度图（灰度）
 */
export function createPlanetBumpCanvas(
  width = 1536,
  height = 768,
  preset: PlanetThemePreset = "terra"
): HTMLCanvasElement {
  return createPlanetTextureBundle(preset, width, height).bump;
}

/**
 * 高清透明行星大气云层纹理（信风斜切漩涡 + 锐利亮云边缘，不发灰）
 */
export function createPlanetCloudsCanvas(width = 1536, height = 768): HTMLCanvasElement {
  const { canvas, ctx, img } = createCanvasPair(width, height);
  if (!ctx || !img) return canvas;

  const data = img.data;

  for (let y = 0; y < height; y += 1) {
    const v = y / height;
    const band = 0.84 + 0.16 * Math.cos(v * Math.PI * 6);
    const tradeShear = Math.sin(v * Math.PI * 3) * 0.08;
    const rowOffset = y * width;

    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      const swirl = periodicFbm(u + tradeShear, v, 5, 3, 97, 4);
      const wisp = periodicFbm(u + swirl * 0.14, v + swirl * 0.05, 11, 5, 131, 5);
      const density = Math.max(0, (wisp * band - 0.5) / 0.34);
      const alpha = clampByte(Math.min(0.82, Math.pow(density, 1.15) * 0.92) * 255);

      const idx = (rowOffset + x) * 4;
      data[idx] = 242;
      data[idx + 1] = 250;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

interface RingThemePalette {
  cRing: Rgb;
  bInner: Rgb;
  bOuter: Rgb;
  aInner: Rgb;
  aOuter: Rgb;
}

const RING_THEMES: Record<PlanetThemePreset, RingThemePalette> = {
  terra: {
    cRing: [126, 211, 252],
    bInner: [253, 224, 152],
    bOuter: [254, 246, 214],
    aInner: [196, 215, 255],
    aOuter: [167, 139, 250],
  },
  aurora: {
    cRing: [94, 234, 212],
    bInner: [167, 243, 208],
    bOuter: [186, 230, 253],
    aInner: [165, 180, 252],
    aOuter: [196, 181, 253],
  },
  solar: {
    cRing: [253, 186, 116],
    bInner: [253, 224, 71],
    bOuter: [254, 249, 195],
    aInner: [251, 146, 60],
    aOuter: [248, 113, 113],
  },
  nebula: {
    cRing: [244, 114, 182],
    bInner: [245, 208, 254],
    bOuter: [253, 230, 138],
    aInner: [192, 132, 252],
    aOuter: [125, 211, 252],
  },
};

/**
 * 2048 级高清多彩土星环放射条带纹理（高频微细环带 + 卡西尼环缝 + 恩克环缝 + 外缘 F 环）
 */
export function createSaturnRingCanvas(
  width = 2048,
  height = 64,
  preset: PlanetThemePreset = "terra"
): HTMLCanvasElement {
  const { canvas, ctx, img } = createCanvasPair(width, height);
  if (!ctx || !img) return canvas;

  const pal = RING_THEMES[preset] ?? RING_THEMES.terra;
  const data = img.data;

  for (let x = 0; x < width; x += 1) {
    const t = x / (width - 1);
    const ripple =
      0.52 +
      0.22 * Math.sin(t * 140) +
      0.14 * Math.cos(t * 330 + 1.1) +
      0.1 * Math.sin(t * 720) +
      0.06 * Math.cos(t * 1240 + 0.4);

    let r = 200;
    let g = 225;
    let b = 255;
    let alpha = 0;

    if (t < 0.05) {
      alpha = (t / 0.05) * 0.2;
      [r, g, b] = pal.cRing;
    } else if (t < 0.23) {
      alpha = 0.22 + ripple * 0.2;
      [r, g, b] = pal.cRing;
    } else if (t < 0.54) {
      const k = (t - 0.23) / 0.31;
      alpha = 0.62 + ripple * 0.35;
      [r, g, b] = lerpRgb(pal.bInner, pal.bOuter, k);
    } else if (t < 0.6) {
      // 卡西尼环缝
      alpha = 0.03;
      r = 72;
      g = 86;
      b = 124;
    } else if (t < 0.79) {
      const k = (t - 0.6) / 0.19;
      alpha = (0.64 - k * 0.08) * (0.72 + ripple * 0.28);
      [r, g, b] = lerpRgb(pal.aInner, pal.aOuter, k * 0.65);
    } else if (t < 0.815) {
      // 恩克环缝
      alpha = 0.06;
      r = 90;
      g = 104;
      b = 140;
    } else if (t < 0.92) {
      const k = (t - 0.815) / 0.105;
      alpha = (0.56 - k * 0.14) * (0.7 + ripple * 0.3);
      [r, g, b] = lerpRgb(pal.aInner, pal.aOuter, 0.65 + k * 0.35);
    } else if (t > 0.955 && t < 0.98) {
      // 精细外缘 F 环
      const ringlet = 1 - Math.abs((t - 0.9675) / 0.0125);
      alpha = clamp01(ringlet) * 0.52;
      [r, g, b] = pal.bOuter;
    } else {
      alpha = 0.02;
      [r, g, b] = pal.aOuter;
    }

    const aByte = clampByte(alpha * 255);
    for (let y = 0; y < height; y += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = aByte;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * 圆形高光星尘冰晶粒子纹理（替代默认方形粒子点）
 */
export function createSparkleParticleCanvas(size = 64): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.28, "rgba(224, 244, 255, 0.88)");
  grad.addColorStop(0.65, "rgba(186, 230, 253, 0.25)");
  grad.addColorStop(1, "rgba(186, 230, 253, 0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}
