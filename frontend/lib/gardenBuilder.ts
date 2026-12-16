import * as THREE from "three";

export type GardenAmbience = "day" | "sunset" | "night";
export type TreeSpecies = "sakura" | "oak" | "ginkgo" | "cedar";

export interface GardenMeta {
  kind: "tree" | "crystal" | "spire";
  title: string;
  subtitle: string;
  href: string;
}

export interface GardenAmbiencePalette {
  skyTop: number;
  skyMid: number;
  skyHorizon: number;
  sunDisc: number;
  fogColor: number;
  fogDensity: number;
  ambientColor: number;
  ambientIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  grassBase: number;
  grassTip: number;
  grassMoss: number;
  waterShallow: number;
  waterDeep: number;
  lanternIntensity: number;
  starOpacity: number;
  cloudTint: number;
  cloudOpacity: number;
  exposure: number;
  bloomStrength: number;
  bloomThreshold: number;
}

export interface TreePlacement {
  x: number;
  z: number;
  y: number;
  scale: number;
  rotationY: number;
  species: TreeSpecies;
  seed: number;
}

export interface CrystalPlacement {
  x: number;
  z: number;
  y: number;
  scale: number;
  rotationY: number;
  colorIndex: number;
}

export interface GardenLayoutResult {
  trees: TreePlacement[];
  crystals: CrystalPlacement[];
}

export const ISLAND_BASE_RADIUS = 4.9;
export const SANCTUARY_CLEAR_RADIUS = 1.68;
export const POND_CENTER_X = -1.78;
export const POND_CENTER_Z = 1.52;
export const POND_RADIUS = 1.24;

const TREE_SPECIES_ORDER: TreeSpecies[] = ["sakura", "oak", "ginkgo", "cedar"];

export function createSeededRandom(seed: number): () => number {
  let s = (Math.floor(seed) || 1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 不规则有机岛屿海岸线半径（海湾 + 岩岬，告别机械正圆）
 */
export function getIslandRimRadius(angle: number): number {
  return (
    ISLAND_BASE_RADIUS +
    0.34 * Math.sin(angle * 3.0 + 0.5) +
    0.22 * Math.cos(angle * 5.0 - 0.8) +
    0.11 * Math.sin(angle * 7.0 + 1.4)
  );
}

/**
 * 双层台地与有机丘陵高度场：
 * - 中央圣殿台地 (r < 1.38) 抬高至 y≈0.58，形成庄重祭坛台基
 * - 西南灵泉凹池 (中心 -1.78, 1.52) 与瀑布流道下沉
 * - 其余草坡呈现柔和丘陵起伏并向有机海岸线收坡
 */
export function getIslandSurfaceY(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const rimR = getIslandRimRadius(angle);
  const edgeRatio = Math.min(1, r / Math.max(1, rimR));
  const edgeRoll = Math.pow(edgeRatio, 3.6) * 0.24;

  const hills =
    0.16 * Math.sin(x * 0.68 + 0.35) * Math.cos(z * 0.65 - 0.25) +
    0.08 * Math.sin((x + z) * 1.1) +
    0.04 * Math.cos(x * 1.6 - z * 1.35);

  // 中央抬高台地（平滑台坡 1.25 -> 1.85）
  const terraceWeight = 1 - Math.min(1, Math.max(0, (r - 1.22) / 0.68));
  const smoothTerrace = terraceWeight * terraceWeight * (3 - 2 * terraceWeight);
  const terraceBoost = smoothTerrace * 0.24;

  // 灵泉池底凹槽
  const dPond = Math.hypot(x - POND_CENTER_X, z - POND_CENTER_Z);
  let pondDip = 0;
  if (dPond < POND_RADIUS * 1.32) {
    const k = Math.max(0, 1 - dPond / (POND_RADIUS * 1.32));
    pondDip = 0.48 * k * k;
  }

  // 瀑布流道浅槽：从 (-1.78, 1.52) 流向西南崖缘 (-3.65, 3.12)
  let streamDip = 0;
  const sx = x - POND_CENTER_X;
  const sz = z - POND_CENTER_Z;
  const dirX = -1.88;
  const dirZ = 1.62;
  const dirLen = Math.hypot(dirX, dirZ);
  const ux = dirX / dirLen;
  const uz = dirZ / dirLen;
  const proj = sx * ux + sz * uz;
  if (proj > 0 && proj < dirLen + 0.75) {
    const perp = Math.abs(sx * -uz + sz * ux);
    if (perp < 0.76) {
      const k = Math.cos((perp / 0.76) * (Math.PI / 2));
      streamDip = 0.24 * k * k;
    }
  }

  return 0.34 + terraceBoost + hills * (1 - smoothTerrace) - pondDip - streamDip - edgeRoll;
}

export function getAmbiencePalette(ambience: GardenAmbience, isDark: boolean): GardenAmbiencePalette {
  if (ambience === "sunset") {
    return {
      skyTop: 0x1e1b4b,
      skyMid: 0xa855f7,
      skyHorizon: 0xfb923c,
      sunDisc: 0xfef08a,
      fogColor: 0x58315a,
      fogDensity: 0.011,
      ambientColor: 0xfde68a,
      ambientIntensity: 0.48,
      hemiSky: 0xfdba74,
      hemiGround: 0x3b2640,
      hemiIntensity: 0.78,
      sunColor: 0xffa94d,
      sunIntensity: 2.35,
      sunPos: [10, 7.5, -5.5],
      rimColor: 0xe879f9,
      rimIntensity: 1.05,
      grassBase: 0x226845,
      grassTip: 0xa3e635,
      grassMoss: 0x1e4d3b,
      waterShallow: 0x38bdf8,
      waterDeep: 0x1e3a8a,
      lanternIntensity: 2.1,
      starOpacity: 0.45,
      cloudTint: 0xffedd5,
      cloudOpacity: 0.78,
      exposure: 0.98,
      bloomStrength: 0.24,
      bloomThreshold: 0.94,
    };
  }
  if (ambience === "night" || isDark) {
    return {
      skyTop: 0x040814,
      skyMid: 0x0f2544,
      skyHorizon: 0x155e75,
      sunDisc: 0xe0f2fe,
      fogColor: 0x091526,
      fogDensity: 0.012,
      ambientColor: 0x94a3b8,
      ambientIntensity: 0.45,
      hemiSky: 0x38bdf8,
      hemiGround: 0x0f172a,
      hemiIntensity: 0.65,
      sunColor: 0x93c5fd,
      sunIntensity: 1.6,
      sunPos: [-9, 13, 6],
      rimColor: 0x2dd4bf,
      rimIntensity: 1.15,
      grassBase: 0x104736,
      grassTip: 0x34d399,
      grassMoss: 0x0a2e26,
      waterShallow: 0x22d3ee,
      waterDeep: 0x0c4a6e,
      lanternIntensity: 2.5,
      starOpacity: 0.92,
      cloudTint: 0x64748b,
      cloudOpacity: 0.36,
      exposure: 1.02,
      bloomStrength: 0.3,
      bloomThreshold: 0.9,
    };
  }
  return {
    skyTop: 0x1d4ed8,
    skyMid: 0x60a5fa,
    skyHorizon: 0xe0f2fe,
    sunDisc: 0xfef9c3,
    fogColor: 0xc7e6ff,
    fogDensity: 0.0085,
    ambientColor: 0xffffff,
    ambientIntensity: 0.5,
    hemiSky: 0xe0f2fe,
    hemiGround: 0x3f6212,
    hemiIntensity: 0.88,
    sunColor: 0xfff7e0,
    sunIntensity: 2.2,
    sunPos: [8.5, 13.5, 7.5],
    rimColor: 0x7dd3fc,
    rimIntensity: 0.7,
    grassBase: 0x2a7d4a,
    grassTip: 0x86efac,
    grassMoss: 0x1e5638,
    waterShallow: 0x38bdf8,
    waterDeep: 0x0284c7,
    lanternIntensity: 0.65,
    starOpacity: 0.0,
    cloudTint: 0xffffff,
    cloudOpacity: 0.9,
    exposure: 0.96,
    bloomStrength: 0.18,
    bloomThreshold: 0.96,
  };
}

function isBlockedFromPondOrCenter(x: number, z: number, extraMargin = 0): boolean {
  const r = Math.hypot(x, z);
  const rimR = getIslandRimRadius(Math.atan2(z, x));
  if (r < SANCTUARY_CLEAR_RADIUS + extraMargin || r > rimR - 0.72) return true;
  if (Math.hypot(x - POND_CENTER_X, z - POND_CENTER_Z) < POND_RADIUS + 0.38 + extraMargin) return true;
  if (x < -1.1 && z > 1.0 && Math.abs(x + z) < 0.95 && Math.hypot(x - POND_CENTER_X, z - POND_CENTER_Z) < 2.95) {
    return true;
  }
  return false;
}

/**
 * 确定性分配多树种与晶花簇位置，确保四类树种均匀覆盖且避让飞檐亭与灵泉瀑布
 */
export function computeGardenLayout(treeCount: number, crystalCount: number): GardenLayoutResult {
  const rand = createSeededRandom(20261215);
  const trees: TreePlacement[] = [];
  const crystals: CrystalPlacement[] = [];

  const golden = 2.39996323;
  let attempts = 0;
  let idx = 0;
  while (trees.length < treeCount && attempts < Math.max(240, treeCount * 24)) {
    attempts += 1;
    const angle = idx * golden + (rand() - 0.5) * 0.38;
    const rim = getIslandRimRadius(angle);
    const radius = SANCTUARY_CLEAR_RADIUS + 0.38 + ((idx * 0.6180339) % 1) * Math.max(1.2, rim - SANCTUARY_CLEAR_RADIUS - 1.15);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    idx += 1;

    if (isBlockedFromPondOrCenter(x, z, 0.16)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.12)) continue;

    trees.push({
      x,
      z,
      y: getIslandSurfaceY(x, z) - 0.04,
      scale: 0.85 + rand() * 0.34,
      rotationY: rand() * Math.PI * 2,
      species: TREE_SPECIES_ORDER[trees.length % TREE_SPECIES_ORDER.length],
      seed: 1000 + trees.length * 101,
    });
  }

  let cAttempts = 0;
  let cIdx = 0;
  while (crystals.length < crystalCount && cAttempts < Math.max(450, crystalCount * 40)) {
    cAttempts += 1;
    const angle = cIdx * golden + 0.42 + (rand() - 0.5) * 0.48;
    const rim = getIslandRimRadius(angle);
    const radius = SANCTUARY_CLEAR_RADIUS + 0.08 + rand() * Math.max(1.4, rim - SANCTUARY_CLEAR_RADIUS - 0.82);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    cIdx += 1;

    if (isBlockedFromPondOrCenter(x, z, 0.02)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 0.6)) continue;
    if (crystals.some((c) => Math.hypot(c.x - x, c.z - z) < 0.52)) continue;

    crystals.push({
      x,
      z,
      y: getIslandSurfaceY(x, z) - 0.01,
      scale: 0.86 + rand() * 0.42,
      rotationY: rand() * Math.PI * 2,
      colorIndex: crystals.length,
    });
  }

  return { trees, crystals };
}

export function findGardenMetaInAncestors(obj: THREE.Object3D | null): { meta: GardenMeta; target: THREE.Object3D } | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const meta = cur.userData?.gardenMeta as GardenMeta | undefined;
    if (meta) return { meta, target: cur };
    cur = cur.parent;
  }
  return null;
}

// ======================= 程序化手绘质感贴图 =======================

function makeLeafAtlasTexture(style: "leaf" | "sakura" | "needle"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 256);

  const rand = createSeededRandom(style === "sakura" ? 81 : style === "needle" ? 93 : 65);
  const cx = 128;
  const cy = 128;

  if (style === "sakura") {
    // 柔美重叠樱花瓣团簇
    for (let i = 0; i < 42; i += 1) {
      const a = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * 84;
      const px = cx + Math.cos(a) * dist;
      const py = cy + Math.sin(a) * dist;
      const r = 14 + rand() * 14;
      const shade = Math.floor(225 + rand() * 30);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.fillStyle = `rgb(${shade}, ${Math.floor(185 + rand() * 45)}, ${Math.floor(205 + rand() * 40)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.15, r * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else if (style === "needle") {
    // 松针星芒簇
    for (let i = 0; i < 56; i += 1) {
      const a = rand() * Math.PI * 2;
      const dist = rand() * 68;
      const px = cx + Math.cos(a) * dist;
      const py = cy + Math.sin(a) * dist;
      const g = Math.floor(175 + rand() * 75);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a + (rand() - 0.5) * 0.5);
      ctx.fillStyle = `rgb(${Math.floor(g * 0.6)}, ${g}, ${Math.floor(g * 0.76)})`;
      ctx.beginPath();
      ctx.moveTo(0, -24 - rand() * 16);
      ctx.lineTo(7, 10);
      ctx.lineTo(-7, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  } else {
    // 手绘吉卜力叶片簇（锯齿椭圆叶群）
    for (let i = 0; i < 48; i += 1) {
      const a = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * 82;
      const px = cx + Math.cos(a) * dist;
      const py = cy + Math.sin(a) * dist;
      const lw = 14 + rand() * 14;
      const lh = 22 + rand() * 14;
      const tone = Math.floor(188 + rand() * 66);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.fillStyle = `rgb(${tone}, ${Math.min(255, tone + 12)}, ${tone - 14})`;
      ctx.beginPath();
      ctx.moveTo(0, -lh);
      ctx.quadraticCurveTo(lw, -lh * 0.25, 0, lh);
      ctx.quadraticCurveTo(-lw, -lh * 0.25, 0, -lh);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSoftCloudTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 160);
  const puffs: Array<[number, number, number, number]> = [
    [128, 86, 62, 0.92],
    [82, 98, 46, 0.82],
    [176, 98, 48, 0.84],
    [104, 66, 44, 0.78],
    [154, 68, 42, 0.78],
  ];
  for (const [px, py, rad, alpha] of puffs) {
    const grad = ctx.createRadialGradient(px, py - 6, rad * 0.12, px, py, rad);
    grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    grad.addColorStop(0.6, `rgba(244, 249, 255, ${alpha * 0.55})`);
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeParticleGlowTexture(innerHex: string, outerRgba: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.28, innerHex);
  grad.addColorStop(0.68, outerRgba);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeGrassBumpTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 256, 256);
  const rand = createSeededRandom(77);
  for (let i = 0; i < 1800; i += 1) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = Math.floor(105 + rand() * 115);
    ctx.strokeStyle = `rgb(${v},${v},${v})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 3.5, y - 4 - rand() * 6);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.needsUpdate = true;
  return tex;
}

function makeRockTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#888480";
  ctx.fillRect(0, 0, 256, 256);
  const rand = createSeededRandom(909);
  for (let i = 0; i < 460; i += 1) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 4 + rand() * 14;
    const v = Math.floor(92 + rand() * 82);
    ctx.fillStyle = `rgba(${v},${v - 2},${v - 6},0.38)`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.5, r * 0.48, rand() * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  return tex;
}

function makeBarkTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#6c4932";
  ctx.fillRect(0, 0, 128, 256);
  const rand = createSeededRandom(303);
  for (let i = 0; i < 260; i += 1) {
    const x = rand() * 128;
    const y = rand() * 256;
    const h = 14 + rand() * 38;
    ctx.fillStyle = rand() > 0.5 ? "rgba(40, 22, 12, 0.36)" : "rgba(170, 122, 88, 0.24)";
    ctx.fillRect(x, y, 1.5 + rand() * 2.5, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ======================= 吉卜力叶卡与草簇几何体构造 =======================

/**
 * 构建带球面法线重映射的吉卜力树冠叶卡合并几何体（单树仅 1 个 DrawCall）
 */
function buildGhibliCanopyGeometry(
  centers: Array<{ pos: THREE.Vector3; radius: number; count: number }>,
  seed: number
): THREE.BufferGeometry {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const phases: number[] = [];
  const tints: number[] = [];
  const indices: number[] = [];

  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const localCorners = [
    new THREE.Vector3(-0.5, -0.5, 0),
    new THREE.Vector3(0.5, -0.5, 0),
    new THREE.Vector3(0.5, 0.5, 0),
    new THREE.Vector3(-0.5, 0.5, 0),
  ];
  const cornerUvs = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];

  let vOffset = 0;
  for (const cluster of centers) {
    for (let i = 0; i < cluster.count; i += 1) {
      // 在球壳与微偏内部均匀撒卡片
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = cluster.radius * (0.42 + rand() * 0.62);
      const dir = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi) * 0.84,
        Math.sin(phi) * Math.sin(theta)
      );
      const cardPos = cluster.pos.clone().addScaledVector(dir, r);
      const cardSize = cluster.radius * (0.72 + rand() * 0.48);

      // 随机朝外倾斜角，保证各个角度看都丰盈饱满
      euler.set((rand() - 0.5) * 1.4, rand() * Math.PI * 2, (rand() - 0.5) * 1.4);
      q.setFromEuler(euler);

      const sphereNorm = dir.clone().normalize();
      // 上部偏暖亮、下部偏深影
      const tint = Math.min(1, Math.max(0, 0.48 + sphereNorm.y * 0.42 + (rand() - 0.5) * 0.2));
      const phase = rand() * Math.PI * 2;

      for (let c = 0; c < 4; c += 1) {
        const pt = localCorners[c].clone().multiplyScalar(cardSize).applyQuaternion(q).add(cardPos);
        positions.push(pt.x, pt.y, pt.z);
        normals.push(sphereNorm.x, sphereNorm.y, sphereNorm.z);
        uvs.push(cornerUvs[c][0], cornerUvs[c][1]);
        phases.push(phase);
        tints.push(tint);
      }
      indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
      vOffset += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("aPhase", new THREE.Float32BufferAttribute(phases, 1));
  geo.setAttribute("aTint", new THREE.Float32BufferAttribute(tints, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * 构建 3 叶片优雅微弯草簇几何体
 */
function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const heights: number[] = [];
  const indices: number[] = [];

  const bladeConfigs = [
    { angle: 0, lean: 0.08, h: 0.25, w: 0.028 },
    { angle: 2.1, lean: 0.11, h: 0.21, w: 0.025 },
    { angle: 4.2, lean: 0.09, h: 0.23, w: 0.024 },
  ];
  let vBase = 0;
  for (const cfg of bladeConfigs) {
    const cosA = Math.cos(cfg.angle);
    const sinA = Math.sin(cfg.angle);
    const perpX = -sinA * cfg.w;
    const perpZ = cosA * cfg.w;
    const midX = cosA * cfg.lean * 0.45;
    const midZ = sinA * cfg.lean * 0.45;
    const tipX = cosA * cfg.lean;
    const tipZ = sinA * cfg.lean;

    // 底部两顶点、中部两顶点、草尖一顶点
    positions.push(-perpX, 0, -perpZ);
    positions.push(perpX, 0, perpZ);
    positions.push(midX - perpX * 0.55, cfg.h * 0.52, midZ - perpZ * 0.55);
    positions.push(midX + perpX * 0.55, cfg.h * 0.52, midZ + perpZ * 0.55);
    positions.push(tipX, cfg.h, tipZ);
    heights.push(0, 0, 0.52, 0.52, 1.0);

    indices.push(vBase, vBase + 1, vBase + 3, vBase, vBase + 3, vBase + 2, vBase + 2, vBase + 3, vBase + 4);
    vBase += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("aHeight", new THREE.Float32BufferAttribute(heights, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 构建贴合崖壁向下舒展的宽幅弯曲瀑布曲面几何体
 */
function buildWaterfallRibbonGeometry(curve: THREE.CatmullRomCurve3): THREE.BufferGeometry {
  const lenSegs = 26;
  const widSegs = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= lenSegs; i += 1) {
    const v = i / lenSegs;
    const pt = curve.getPoint(v);
    const tan = curve.getTangent(v).normalize();
    let side = new THREE.Vector3().crossVectors(tan, up);
    if (side.lengthSq() < 0.001) {
      side = new THREE.Vector3(1, 0, 1).normalize();
    } else {
      side.normalize();
    }
    const halfWidth = 0.28 + Math.sin(v * Math.PI * 0.85) * 0.16 + v * 0.14;

    for (let j = 0; j <= widSegs; j += 1) {
      const u = j / widSegs;
      const offset = (u - 0.5) * 2 * halfWidth;
      // 中间略微拱起，增强水柱饱满体积感
      const arch = Math.cos((u - 0.5) * Math.PI) * 0.06;
      positions.push(pt.x + side.x * offset, pt.y + arch, pt.z + side.z * offset);
      uvs.push(u, v);
    }
  }

  const rowStride = widSegs + 1;
  for (let i = 0; i < lenSegs; i += 1) {
    for (let j = 0; j < widSegs; j += 1) {
      const a = i * rowStride + j;
      const b = a + rowStride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ======================= 主场景构建接口 =======================

export interface BuiltGardenScene {
  skyMesh: THREE.Mesh;
  starPoints: THREE.Points;
  islandGroup: THREE.Group;
  pickTargets: THREE.Object3D[];
  selectorRing: THREE.Mesh;
  updateAnimation: (elapsed: number, reduceMotion: boolean) => void;
  triggerCareEffect: (kind: "water" | "fertilize" | "harvest") => void;
  dispose: () => void;
}

export interface BuildGardenParams {
  compiledVideos: number;
  knowledgeNodes: number;
  memoryNodes: number;
  topics: Array<{ id: number; name: string; definition?: string }>;
  concepts: Array<{ id: number; name: string; definition?: string }>;
  palette: GardenAmbiencePalette;
  ambience: GardenAmbience;
  isDark: boolean;
}

export function buildKnowledgeGardenScene(
  scene: THREE.Scene,
  params: BuildGardenParams
): BuiltGardenScene {
  const { compiledVideos, knowledgeNodes, memoryNodes, topics, concepts, palette, ambience, isDark } = params;
  const disposables: Array<{ dispose: () => void }> = [];
  const pickTargets: THREE.Object3D[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);
  const sharedTimeUniform = { value: 0 };
  const sunDir = new THREE.Vector3(...palette.sunPos).normalize();

  // 1. 光照系统
  const hemiLight = new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity);
  const ambientLight = new THREE.AmbientLight(palette.ambientColor, palette.ambientIntensity);
  const sunLight = new THREE.DirectionalLight(palette.sunColor, palette.sunIntensity);
  sunLight.position.set(...palette.sunPos);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 36;
  sunLight.shadow.camera.left = -7.8;
  sunLight.shadow.camera.right = 7.8;
  sunLight.shadow.camera.top = 7.8;
  sunLight.shadow.camera.bottom = -7.8;
  sunLight.shadow.bias = -0.0005;

  const rimLight = new THREE.DirectionalLight(palette.rimColor, palette.rimIntensity);
  rimLight.position.set(-palette.sunPos[0] * 0.85, 5.5, -palette.sunPos[2] * 0.85);
  scene.add(hemiLight, ambientLight, sunLight, rimLight);

  // 2. GLSL 大气渐变天空球 + 繁星
  const skyGeo = track(new THREE.SphereGeometry(62, 32, 24));
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(palette.skyTop) },
        uMid: { value: new THREE.Color(palette.skyMid) },
        uHorizon: { value: new THREE.Color(palette.skyHorizon) },
        uSunDisc: { value: new THREE.Color(palette.sunDisc) },
        uSunDir: { value: sunDir },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunDisc;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.32, 0.62, h));
          col = mix(col, uTop, smoothstep(0.60, 0.96, h));
          float sunDot = max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0);
          col += uSunDisc * pow(sunDot, 22.0) * 0.45;
          col += uSunDisc * smoothstep(0.9965, 0.9992, sunDot) * 0.95;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);

  const starCount = 260;
  const starPos = new Float32Array(starCount * 3);
  const starRand = createSeededRandom(555);
  for (let i = 0; i < starCount; i += 1) {
    const theta = starRand() * Math.PI * 2;
    const phi = Math.acos(0.14 + starRand() * 0.86);
    const rad = 45 + starRand() * 9;
    starPos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = rad * Math.cos(phi);
    starPos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = track(new THREE.BufferGeometry());
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starTex = track(makeParticleGlowTexture("#ffffff", "rgba(186,230,253,0.22)"));
  const starMat = track(
    new THREE.PointsMaterial({
      map: starTex,
      color: 0xe0f2fe,
      size: 0.75,
      transparent: true,
      opacity: palette.starOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const starPoints = new THREE.Points(starGeo, starMat);
  scene.add(starPoints);

  const islandGroup = new THREE.Group();
  scene.add(islandGroup);

  // 3. 不规则双层台地浮空仙岛（光滑起伏草坪 + 开放土壤裙边 + 平滑岩层悬崖 + 小浮石 + 叶片藤蔓）
  const grassBump = track(makeGrassBumpTexture());
  const rockTex = track(makeRockTexture());
  const barkTex = track(makeBarkTexture());

  const rings = 26;
  const segs = 72;
  const grassPositions: number[] = [];
  const grassColors: number[] = [];
  const grassUvs: number[] = [];
  const grassIndices: number[] = [];
  const cGrassBase = new THREE.Color(palette.grassBase);
  const cGrassTip = new THREE.Color(palette.grassTip);
  const cGrassMoss = new THREE.Color(palette.grassMoss);

  for (let rIdx = 0; rIdx <= rings; rIdx += 1) {
    const t = rIdx / rings;
    for (let sIdx = 0; sIdx <= segs; sIdx += 1) {
      const a = (sIdx / segs) * Math.PI * 2;
      const rimR = getIslandRimRadius(a);
      const rad = t * rimR;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = getIslandSurfaceY(x, z);
      grassPositions.push(x, y, z);
      grassUvs.push(x * 0.16 + 0.5, z * 0.16 + 0.5);

      const dPond = Math.hypot(x - POND_CENTER_X, z - POND_CENTER_Z);
      const col = cGrassBase.clone();
      if (dPond < POND_RADIUS * 1.38) {
        col.lerp(cGrassMoss, 0.65 * (1 - dPond / (POND_RADIUS * 1.38)));
      } else if (y > 0.44) {
        col.lerp(cGrassTip, Math.min(0.42, (y - 0.36) * 1.65));
      } else if (t > 0.84) {
        col.lerp(cGrassMoss, 0.35);
      }
      grassColors.push(col.r, col.g, col.b);
    }
  }
  const stride = segs + 1;
  for (let rIdx = 0; rIdx < rings; rIdx += 1) {
    for (let sIdx = 0; sIdx < segs; sIdx += 1) {
      const a = rIdx * stride + sIdx;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      grassIndices.push(a, d, b, b, d, c);
    }
  }
  const grassGeo = track(new THREE.BufferGeometry());
  grassGeo.setAttribute("position", new THREE.Float32BufferAttribute(grassPositions, 3));
  grassGeo.setAttribute("color", new THREE.Float32BufferAttribute(grassColors, 3));
  grassGeo.setAttribute("uv", new THREE.Float32BufferAttribute(grassUvs, 2));
  grassGeo.setIndex(grassIndices);
  grassGeo.computeVertexNormals();

  const grassMat = track(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: grassBump,
      bumpScale: 0.035,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  const grassMesh = new THREE.Mesh(grassGeo, grassMat);
  grassMesh.receiveShadow = true;
  islandGroup.add(grassMesh);

  // 开放不规则土壤裙边（无顶盖，严禁穿入池底）
  const soilMat = track(
    new THREE.MeshStandardMaterial({
      color: isDark || ambience === "night" ? 0x453229 : 0x6f513e,
      bumpMap: rockTex,
      bumpScale: 0.06,
      roughness: 0.94,
    })
  );
  const skirtGeo = track(new THREE.CylinderGeometry(1, 0.92, 0.46, segs, 3, true));
  const skirtPos = skirtGeo.attributes.position;
  for (let i = 0; i < skirtPos.count; i += 1) {
    const vx = skirtPos.getX(i);
    const vy = skirtPos.getY(i);
    const vz = skirtPos.getZ(i);
    const ang = Math.atan2(vz, vx);
    const rimR = getIslandRimRadius(ang);
    const t = (vy + 0.23) / 0.46; // 0 bottom .. 1 top
    const rx = Math.cos(ang) * rimR * (0.94 + t * 0.058);
    const rz = Math.sin(ang) * rimR * (0.94 + t * 0.058);
    const topY = getIslandSurfaceY(Math.cos(ang) * rimR, Math.sin(ang) * rimR) - 0.02;
    const botY = -0.32 + 0.07 * Math.sin(ang * 4.0);
    skirtPos.setXYZ(i, rx, botY + t * (topY - botY), rz);
  }
  skirtGeo.computeVertexNormals();
  const skirtMesh = new THREE.Mesh(skirtGeo, soilMat);
  skirtMesh.castShadow = true;
  skirtMesh.receiveShadow = true;
  islandGroup.add(skirtMesh);

  // 有机光滑岩层浮崖（禁用生硬 flatShading，采用多阶噪声轮廓 + 顶点渐变）
  const cliffSegs = 48;
  const cliffRings = 10;
  const cliffPosArr: number[] = [];
  const cliffColArr: number[] = [];
  const cliffUvs: number[] = [];
  const cliffIndices: number[] = [];
  const rockTopC = new THREE.Color(isDark || ambience === "night" ? 0x475569 : 0x877b70);
  const rockBotC = new THREE.Color(isDark || ambience === "night" ? 0x1e293b : 0x57534e);

  for (let rIdx = 0; rIdx <= cliffRings; rIdx += 1) {
    const v = rIdx / cliffRings; // 0 top -> 1 bottom tip
    const taper = Math.pow(1 - v, 0.72);
    for (let sIdx = 0; sIdx <= cliffSegs; sIdx += 1) {
      const ang = (sIdx / cliffSegs) * Math.PI * 2;
      const rimR = getIslandRimRadius(ang) * 0.945;
      const strata = 1 + 0.1 * Math.sin(ang * 5 + v * 4.5) + 0.06 * Math.cos(ang * 9 - v * 6.0);
      const rad = rimR * taper * strata;
      const cx = Math.cos(ang) * rad;
      const cz = Math.sin(ang) * rad;
      const cy = -0.31 - Math.pow(v, 1.15) * 3.25 + 0.08 * Math.sin(ang * 4);
      cliffPosArr.push(cx, cy, cz);
      cliffUvs.push(sIdx / cliffSegs, v);
      const col = rockTopC.clone().lerp(rockBotC, v);
      cliffColArr.push(col.r, col.g, col.b);
    }
  }
  const cStride = cliffSegs + 1;
  for (let rIdx = 0; rIdx < cliffRings; rIdx += 1) {
    for (let sIdx = 0; sIdx < cliffSegs; sIdx += 1) {
      const a = rIdx * cStride + sIdx;
      const b = a + cStride;
      const c = b + 1;
      const d = a + 1;
      cliffIndices.push(a, d, b, b, d, c);
    }
  }
  const cliffGeo = track(new THREE.BufferGeometry());
  cliffGeo.setAttribute("position", new THREE.Float32BufferAttribute(cliffPosArr, 3));
  cliffGeo.setAttribute("color", new THREE.Float32BufferAttribute(cliffColArr, 3));
  cliffGeo.setAttribute("uv", new THREE.Float32BufferAttribute(cliffUvs, 2));
  cliffGeo.setIndex(cliffIndices);
  cliffGeo.computeVertexNormals();

  const rockMat = track(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: rockTex,
      bumpScale: 0.08,
      roughness: 0.9,
      metalness: 0.04,
    })
  );
  const cliffMesh = new THREE.Mesh(cliffGeo, rockMat);
  cliffMesh.castShadow = true;
  cliffMesh.receiveShadow = true;
  islandGroup.add(cliffMesh);

  // 4 座绕岛小浮石（苔帽+微石簇，平滑材质）
  const isletGeo = track(new THREE.IcosahedronGeometry(0.58, 2));
  const ip = isletGeo.attributes.position;
  for (let i = 0; i < ip.count; i += 1) {
    const vx = ip.getX(i);
    const vy = ip.getY(i);
    const vz = ip.getZ(i);
    const noise = 1 + 0.14 * Math.sin(vx * 3.5 + vz * 2.8);
    ip.setXYZ(i, vx * noise, vy > 0 ? vy * 0.45 : vy * 1.45 * noise, vz * noise);
  }
  isletGeo.computeVertexNormals();
  const isletRockMat = track(
    new THREE.MeshStandardMaterial({
      color: isDark || ambience === "night" ? 0x3b485b : 0x7c746c,
      bumpMap: rockTex,
      bumpScale: 0.06,
      roughness: 0.92,
    })
  );
  const isletOffsets = [
    { a: 0.4, r: 6.3, y: -0.25, s: 1.0, moss: true },
    { a: 1.95, r: 6.65, y: 0.4, s: 0.82, moss: false },
    { a: 3.45, r: 6.15, y: -0.75, s: 1.12, moss: true },
    { a: 5.05, r: 6.45, y: 0.15, s: 0.76, moss: true },
  ];
  const isletGroup = new THREE.Group();
  const capMat = track(new THREE.MeshStandardMaterial({ color: palette.grassBase, bumpMap: grassBump, roughness: 0.86 }));
  for (const iso of isletOffsets) {
    const node = new THREE.Group();
    const m = new THREE.Mesh(isletGeo, isletRockMat);
    m.scale.set(iso.s, iso.s * 0.9, iso.s * 0.92);
    m.castShadow = true;
    node.add(m);
    if (iso.moss) {
      const capGeo = track(new THREE.CylinderGeometry(0.45 * iso.s, 0.52 * iso.s, 0.13, 18));
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.y = 0.25 * iso.s;
      node.add(cap);
    }
    node.position.set(Math.cos(iso.a) * iso.r, iso.y, Math.sin(iso.a) * iso.r);
    isletGroup.add(node);
  }
  islandGroup.add(isletGroup);

  // 崖缘自然藤蔓叶链（深翠叶片交错垂挂）
  const vineGroup = new THREE.Group();
  const vineLeafGeo = track(new THREE.ConeGeometry(0.055, 0.13, 5));
  const vineLeafMat = track(
    new THREE.MeshStandardMaterial({
      color: ambience === "night" || isDark ? 0x059669 : 0x15803d,
      roughness: 0.82,
    })
  );
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.32;
    const rimR = getIslandRimRadius(a);
    if (Math.hypot(Math.cos(a) * rimR + 3.6, Math.sin(a) * rimR - 3.1) < 1.3) continue;
    const strand = new THREE.Group();
    const leafCount = 7 + (i % 4);
    for (let k = 0; k < leafCount; k += 1) {
      const lf = new THREE.Mesh(vineLeafGeo, vineLeafMat);
      lf.position.set(Math.sin(k * 1.1) * 0.04, -k * 0.12, Math.cos(k * 1.1) * 0.04);
      lf.rotation.set(0.7, k * 1.35, 0.3);
      lf.scale.set(1.0, 1.0, 0.5);
      strand.add(lf);
    }
    strand.position.set(Math.cos(a) * (rimR - 0.08), getIslandSurfaceY(Math.cos(a) * rimR, Math.sin(a) * rimR) - 0.05, Math.sin(a) * (rimR - 0.08));
    vineGroup.add(strand);
  }
  islandGroup.add(vineGroup);

  // 4. Voronoi 细胞焦散灵泉水池 + 宽幅瀑布曲面绸带 + 睡莲 + 溪畔木拱桥
  const pondGeo = track(new THREE.CircleGeometry(POND_RADIUS * 1.16, 48));
  const pondMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: sharedTimeUniform,
        uShallow: { value: new THREE.Color(palette.waterShallow) },
        uDeep: { value: new THREE.Color(palette.waterDeep) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        varying vec2 vUv;

        vec2 hash2(vec2 p) {
          return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
        }

        float voronoi(vec2 x, float t) {
          vec2 n = floor(x);
          vec2 f = fract(x);
          float md = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = hash2(n + g);
              o = 0.5 + 0.45 * sin(t + 6.2831 * o);
              vec2 r = g + o - f;
              float d = dot(r, r);
              if (d < md) md = d;
            }
          }
          return sqrt(md);
        }

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float dist = length(p);
          float c1 = voronoi(vUv * 5.2 + vec2(uTime * 0.08, -uTime * 0.05), uTime * 1.15);
          float c2 = voronoi(vUv * 7.6 - vec2(uTime * 0.06, uTime * 0.09), uTime * 1.35);
          float caustic = smoothstep(0.32, 0.78, c1 * c2 * 2.6);

          vec3 col = mix(uDeep, uShallow, smoothstep(0.1, 0.94, dist * 0.85));
          col += vec3(0.45, 0.78, 0.95) * caustic * 0.48;

          float foamNoise = sin(p.x * 11.0 + uTime * 2.1) * cos(p.y * 10.0 - uTime * 1.7) * 0.05;
          float shoreFoam = smoothstep(0.84, 0.96, dist + foamNoise);
          col = mix(col, vec3(0.94, 0.99, 1.0), shoreFoam * 0.68);

          float alpha = mix(0.86, 0.55, shoreFoam) * smoothstep(1.01, 0.91, dist);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    })
  );
  const pondMesh = new THREE.Mesh(pondGeo, pondMat);
  pondMesh.rotation.x = -Math.PI / 2;
  pondMesh.position.set(POND_CENTER_X, 0.19, POND_CENTER_Z);
  islandGroup.add(pondMesh);

  // 宽幅曲面瀑布绸带（替代圆形蓝色水管）
  const wfCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-2.38, 0.19, 2.08),
    new THREE.Vector3(-3.08, 0.14, 2.68),
    new THREE.Vector3(-3.68, 0.01, 3.18),
    new THREE.Vector3(-3.92, -1.05, 3.42),
    new THREE.Vector3(-4.04, -2.65, 3.58),
  ]);
  const wfGeo = track(buildWaterfallRibbonGeometry(wfCurve));
  const wfMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: sharedTimeUniform,
        uColor: { value: new THREE.Color(palette.waterShallow) },
        uDeep: { value: new THREE.Color(palette.waterDeep) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform vec3 uDeep;
        varying vec2 vUv;
        void main() {
          float flow1 = sin(vUv.y * 24.0 - uTime * 5.2 + sin(vUv.x * 14.0) * 1.5);
          float flow2 = cos(vUv.y * 38.0 - uTime * 7.6 + vUv.x * 18.0);
          float foamStreaks = smoothstep(0.35, 0.95, (flow1 * 0.5 + 0.5) * (flow2 * 0.5 + 0.5) + 0.25);
          float crestFoam = smoothstep(0.18, 0.34, vUv.y) * (1.0 - smoothstep(0.34, 0.48, vUv.y));
          float sideFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
          float bottomFade = 1.0 - smoothstep(0.7, 1.0, vUv.y);

          vec3 col = mix(uDeep, uColor, 0.65);
          col = mix(col, vec3(0.95, 0.99, 1.0), clamp(foamStreaks * 0.72 + crestFoam * 0.45, 0.0, 1.0));
          float alpha = (0.62 + foamStreaks * 0.26) * sideFade * bottomFade;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    })
  );
  const wfMesh = new THREE.Mesh(wfGeo, wfMat);
  islandGroup.add(wfMesh);

  // 睡莲与莲花
  const lilyMat = track(new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.62, side: THREE.DoubleSide }));
  const lotusMat = track(new THREE.MeshStandardMaterial({ color: 0xfbcfe8, emissive: 0xf472b6, emissiveIntensity: 0.28, roughness: 0.38 }));
  const lilyGeo = track(new THREE.CircleGeometry(0.18, 14, 0.25, Math.PI * 1.72));
  const lotusGeo = track(new THREE.ConeGeometry(0.08, 0.1, 6));
  const lilySpots = [
    [-1.28, 1.18, 1.0, true],
    [-2.08, 1.24, 0.82, false],
    [-1.48, 1.92, 0.92, true],
  ] as const;
  for (const [lx, lz, ls, hasFlower] of lilySpots) {
    const pad = new THREE.Mesh(lilyGeo, lilyMat);
    pad.rotation.x = -Math.PI / 2;
    pad.rotation.z = lx * 2.1;
    pad.scale.setScalar(ls);
    pad.position.set(lx, 0.21, lz);
    islandGroup.add(pad);
    if (hasFlower) {
      const flower = new THREE.Mesh(lotusGeo, lotusMat);
      flower.rotation.x = Math.PI;
      flower.position.set(lx, 0.255, lz);
      islandGroup.add(flower);
    }
  }

  // 溪畔鹅卵石
  const pebbleGeo = track(new THREE.IcosahedronGeometry(0.17, 1));
  for (let i = 0; i < 11; i += 1) {
    const a = (i / 11) * Math.PI * 1.5 - 0.55;
    const px = POND_CENTER_X + Math.cos(a) * (POND_RADIUS + 0.12);
    const pz = POND_CENTER_Z + Math.sin(a) * (POND_RADIUS + 0.12);
    const peb = new THREE.Mesh(pebbleGeo, isletRockMat);
    peb.position.set(px, getIslandSurfaceY(px, pz) + 0.015, pz);
    peb.scale.set(0.95 + (i % 3) * 0.22, 0.52, 0.82 + (i % 2) * 0.2);
    peb.rotation.y = i * 0.7;
    peb.castShadow = true;
    islandGroup.add(peb);
  }

  // 弧形红木拱桥
  const bridgeGroup = new THREE.Group();
  const woodMat = track(new THREE.MeshStandardMaterial({ map: barkTex, color: 0x92400e, roughness: 0.76 }));
  const plankGeo = track(new THREE.BoxGeometry(0.46, 0.055, 0.16));
  for (let i = -4; i <= 4; i += 1) {
    const t = i / 4;
    const plank = new THREE.Mesh(plankGeo, woodMat);
    plank.position.set(0, 0.18 * (1 - t * t), i * 0.175);
    plank.rotation.x = -t * 0.22;
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridgeGroup.add(plank);
  }
  const railGeo = track(new THREE.CylinderGeometry(0.022, 0.028, 0.27, 6));
  for (const sx of [-0.22, 0.22]) {
    for (const sz of [-0.64, 0, 0.64]) {
      const post = new THREE.Mesh(railGeo, woodMat);
      post.position.set(sx, sz === 0 ? 0.28 : 0.15, sz);
      post.castShadow = true;
      bridgeGroup.add(post);
    }
  }
  bridgeGroup.position.set(-1.38, 0.22, 0.72);
  bridgeGroup.rotation.y = 0.64;
  islandGroup.add(bridgeGroup);

  // 青石踏步小径
  const pathStoneGeo = track(new THREE.CylinderGeometry(0.24, 0.27, 0.055, 8));
  const pathStoneMat = track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, bumpMap: rockTex, bumpScale: 0.02, roughness: 0.78 }));
  const stoneSteps: Array<[number, number, number]> = [
    [-0.65, 1.05, 1.0],
    [-0.98, 1.18, 0.92],
    [0.95, 1.05, 0.95],
    [1.52, 1.15, 0.88],
    [2.08, 1.24, 0.82],
    [0.12, -1.62, 0.96],
    [0.32, -2.18, 0.9],
  ];
  for (const [sx, sz, ss] of stoneSteps) {
    const st = new THREE.Mesh(pathStoneGeo, pathStoneMat);
    st.position.set(sx, getIslandSurfaceY(sx, sz) + 0.015, sz);
    st.scale.set(ss * 1.15, 1, ss * 0.85);
    st.rotation.y = sx + sz;
    st.receiveShadow = true;
    islandGroup.add(st);
  }

  // 5. 东方六角重檐飞檐知析亭（取代原先白柱八面体）
  const spireGroup = new THREE.Group();
  const spireMeta: GardenMeta = {
    kind: "spire",
    title: "知析共享知识圣殿",
    subtitle: `已收录 ${compiledVideos} 门视频课程、${knowledgeNodes} 个知识节点与 ${memoryNodes} 条记忆轨迹。`,
    href: "/graph",
  };

  const jadeStoneMat = track(new THREE.MeshStandardMaterial({ color: 0x8b99ab, bumpMap: rockTex, bumpScale: 0.02, roughness: 0.76 }));
  const crimsonWoodMat = track(new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.58 }));
  const tileMat = track(
    new THREE.MeshStandardMaterial({
      color: isDark || ambience === "night" ? 0x1e3a5f : 0x1e40af,
      roughness: 0.42,
      metalness: 0.25,
    })
  );
  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
      roughness: 0.26,
      metalness: 0.8,
    })
  );

  // 六角双层玉石台基
  const plinth1 = new THREE.Mesh(track(new THREE.CylinderGeometry(1.36, 1.46, 0.16, 6)), jadeStoneMat);
  plinth1.position.y = 0.58;
  plinth1.receiveShadow = true;
  plinth1.castShadow = true;
  plinth1.userData.gardenMeta = spireMeta;

  const plinth2 = new THREE.Mesh(track(new THREE.CylinderGeometry(1.16, 1.26, 0.18, 6)), jadeStoneMat);
  plinth2.position.y = 0.72;
  plinth2.receiveShadow = true;
  plinth2.castShadow = true;
  plinth2.userData.gardenMeta = spireMeta;

  // 6 根朱漆立柱 + 石柱础 + 石栏柱
  const colGeo = track(new THREE.CylinderGeometry(0.052, 0.062, 1.18, 10));
  const colPlinthGeo = track(new THREE.CylinderGeometry(0.085, 0.1, 0.1, 8));
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    const px = Math.cos(a) * 0.96;
    const pz = Math.sin(a) * 0.96;
    const cp = new THREE.Mesh(colPlinthGeo, jadeStoneMat);
    cp.position.set(px, 0.84, pz);
    cp.userData.gardenMeta = spireMeta;
    const colMesh = new THREE.Mesh(colGeo, crimsonWoodMat);
    colMesh.position.set(px, 1.42, pz);
    colMesh.castShadow = true;
    colMesh.userData.gardenMeta = spireMeta;
    spireGroup.add(cp, colMesh);
    pickTargets.push(colMesh, cp);
  }

  // 重檐上翘弧形青瓦屋顶（下檐 + 上檐 + 6 条翘角飞脊 + 金色莲花宝顶）
  const buildCurvedRoof = (outerR: number, innerR: number, height: number, yBase: number, segments = 6) => {
    const pts = [
      new THREE.Vector2(outerR, 0.14),
      new THREE.Vector2(outerR * 0.82, 0.05),
      new THREE.Vector2(outerR * 0.54, height * 0.38),
      new THREE.Vector2(innerR, height),
    ];
    const roofGeo = track(new THREE.LatheGeometry(pts, segments));
    const roofMesh = new THREE.Mesh(roofGeo, tileMat);
    roofMesh.position.y = yBase;
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    roofMesh.userData.gardenMeta = spireMeta;
    spireGroup.add(roofMesh);
    pickTargets.push(roofMesh);

    // 6 条弧形翘角飞脊
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const ridgeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a) * innerR, yBase + height, Math.sin(a) * innerR),
        new THREE.Vector3(Math.cos(a) * outerR * 0.72, yBase + height * 0.25, Math.sin(a) * outerR * 0.72),
        new THREE.Vector3(Math.cos(a) * (outerR + 0.08), yBase + 0.2, Math.sin(a) * (outerR + 0.08)),
      ]);
      const rGeo = track(new THREE.TubeGeometry(ridgeCurve, 8, 0.025, 5, false));
      const rMesh = new THREE.Mesh(rGeo, goldMat);
      rMesh.userData.gardenMeta = spireMeta;
      spireGroup.add(rMesh);
    }
  };

  buildCurvedRoof(1.42, 0.55, 0.42, 1.92, 6);
  // 阁楼中间木围栏层
  const drumMesh = new THREE.Mesh(track(new THREE.CylinderGeometry(0.62, 0.68, 0.28, 6)), crimsonWoodMat);
  drumMesh.position.y = 2.28;
  drumMesh.userData.gardenMeta = spireMeta;
  spireGroup.add(drumMesh);
  buildCurvedRoof(0.98, 0.06, 0.52, 2.34, 6);

  // 金色宝顶
  const finial = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.11, 1)), goldMat);
  finial.position.y = 2.94;
  finial.scale.set(0.85, 1.5, 0.85);
  finial.userData.gardenMeta = spireMeta;

  // 亭下悬浮暖红灯笼
  const paperLanternMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfca5a5,
      emissive: 0xf97316,
      emissiveIntensity: Math.max(0.85, palette.lanternIntensity * 0.85),
      roughness: 0.4,
    })
  );
  const paperLanternGeo = track(new THREE.SphereGeometry(0.075, 10, 8));
  const pavilionLanterns: THREE.Group[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 + 0.52;
    const lg = new THREE.Group();
    const bulb = new THREE.Mesh(paperLanternGeo, paperLanternMat);
    bulb.scale.set(0.85, 1.15, 0.85);
    bulb.position.y = -0.11;
    lg.add(bulb);
    lg.position.set(Math.cos(a) * 1.18, 1.98, Math.sin(a) * 1.18);
    spireGroup.add(lg);
    pavilionLanterns.push(lg);
  }

  // 亭心悬浮知析星核 + 双金环 + 柔和 GLSL 光柱
  const coreGeo = track(new THREE.OctahedronGeometry(0.36, 0));
  const coreMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.95,
      roughness: 0.12,
      metalness: 0.45,
    })
  );
  const coreCrystal = new THREE.Mesh(coreGeo, coreMat);
  coreCrystal.position.set(0, 1.42, 0);
  coreCrystal.userData.gardenMeta = spireMeta;

  const ring1 = new THREE.Mesh(track(new THREE.TorusGeometry(0.56, 0.018, 10, 56)), goldMat);
  ring1.position.set(0, 1.42, 0);
  ring1.rotation.x = Math.PI / 3;
  ring1.userData.gardenMeta = spireMeta;
  const ring2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.66, 0.015, 10, 56)), goldMat);
  ring2.position.set(0, 1.42, 0);
  ring2.rotation.y = Math.PI / 3;
  ring2.userData.gardenMeta = spireMeta;

  const beamGeo = track(new THREE.CylinderGeometry(0.28, 0.48, 2.2, 24, 1, true));
  const beamMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: sharedTimeUniform,
        uColor: { value: new THREE.Color(0x38bdf8) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float vert = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
          float pulse = 0.75 + 0.25 * sin(uTime * 2.2 - vUv.y * 5.0);
          gl_FragColor = vec4(uColor, vert * pulse * 0.22);
        }
      `,
    })
  );
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.y = 1.95;

  const spireLight = new THREE.PointLight(0x38bdf8, 0.85, 5.2);
  spireLight.position.set(0, 1.5, 0);

  pickTargets.push(plinth1, plinth2, finial, coreCrystal, ring1, ring2);
  spireGroup.add(plinth1, plinth2, finial, coreCrystal, ring1, ring2, beamMesh, spireLight);
  islandGroup.add(spireGroup);

  // 选中指示光环
  const selGeo = track(new THREE.RingGeometry(0.32, 0.44, 32));
  const selMat = track(
    new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
  );
  const selectorRing = new THREE.Mesh(selGeo, selMat);
  selectorRing.rotation.x = -Math.PI / 2;
  selectorRing.visible = false;
  islandGroup.add(selectorRing);

  // 6. 路径旁东方石灯笼群
  const lanternStoneMat = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, bumpMap: rockTex, roughness: 0.88 }));
  const lanternGlowMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: palette.lanternIntensity,
      roughness: 0.25,
    })
  );
  const lanternCoords: Array<[number, number]> = [
    [-0.95, 0.62],
    [1.22, 1.02],
    [0.25, -1.78],
  ];
  for (const [lx, lz] of lanternCoords) {
    const lg = new THREE.Group();
    const ly = getIslandSurfaceY(lx, lz);
    const lBase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.14, 0.1, 6)), lanternStoneMat);
    lBase.position.y = 0.05;
    const lPost = new THREE.Mesh(track(new THREE.CylinderGeometry(0.042, 0.052, 0.32, 6)), lanternStoneMat);
    lPost.position.y = 0.24;
    const lBox = new THREE.Mesh(track(new THREE.BoxGeometry(0.13, 0.13, 0.13)), lanternGlowMat);
    lBox.position.y = 0.46;
    const lRoof = new THREE.Mesh(track(new THREE.ConeGeometry(0.19, 0.12, 6)), lanternStoneMat);
    lRoof.position.y = 0.59;
    lg.add(lBase, lPost, lBox, lRoof);
    if (ambience !== "day" || isDark) {
      const pt = new THREE.PointLight(0xfbbf24, palette.lanternIntensity * 0.55, 3.8);
      pt.position.y = 0.48;
      lg.add(pt);
    }
    lg.position.set(lx, ly, lz);
    islandGroup.add(lg);
  }

  // 7. 吉卜力 Alpha 镂空叶卡多树种（彻底消除积木球体）
  const layout = computeGardenLayout(
    Math.min(14, Math.max(4, Math.round(3 + compiledVideos * 0.55))),
    Math.min(28, Math.max(6, Math.round(5 + knowledgeNodes * 0.14)))
  );

  const trunkMat = track(
    new THREE.MeshStandardMaterial({
      map: barkTex,
      color: 0x7c533a,
      roughness: 0.9,
    })
  );

  const leafTexBroad = track(makeLeafAtlasTexture("leaf"));
  const leafTexSakura = track(makeLeafAtlasTexture("sakura"));
  const leafTexNeedle = track(makeLeafAtlasTexture("needle"));

  const speciesFoliageCfg: Record<
    TreeSpecies,
    { tex: THREE.CanvasTexture; dark: number; mid: number; light: number; rim: number }
  > = {
    sakura: { tex: leafTexSakura, dark: 0xc85a82, mid: 0xf48fb1, light: 0xfdcce0, rim: 0xffe4ef },
    oak: { tex: leafTexBroad, dark: 0x166534, mid: 0x22c55e, light: 0x86efac, rim: 0xbef264 },
    ginkgo: { tex: leafTexBroad, dark: 0xb45309, mid: 0xf59e0b, light: 0xfad43b, rim: 0xfef08a },
    cedar: { tex: leafTexNeedle, dark: 0x064e3b, mid: 0x059669, light: 0x34d399, rim: 0x6ee7b7 },
  };

  const foliageMaterials = new Map<TreeSpecies, THREE.ShaderMaterial>();
  for (const sp of TREE_SPECIES_ORDER) {
    const cfg = speciesFoliageCfg[sp];
    const mat = track(
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: {
          uTime: sharedTimeUniform,
          uLeafTex: { value: cfg.tex },
          uSunDir: { value: sunDir },
          uDark: { value: new THREE.Color(cfg.dark) },
          uMid: { value: new THREE.Color(cfg.mid) },
          uLight: { value: new THREE.Color(cfg.light) },
          uRim: { value: new THREE.Color(cfg.rim) },
        },
        vertexShader: `
          attribute float aPhase;
          attribute float aTint;
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          varying vec3 vViewDir;
          varying float vTint;

          void main() {
            vUv = uv;
            vTint = aTint;
            vec3 pos = position;
            float sway = sin(uTime * 1.9 + aPhase + pos.x * 2.0) * 0.032;
            pos.x += sway;
            pos.z += cos(uTime * 1.6 + aPhase + pos.z * 2.0) * 0.024;
            vec4 worldPos = modelMatrix * vec4(pos, 1.0);
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - worldPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform sampler2D uLeafTex;
          uniform vec3 uSunDir;
          uniform vec3 uDark;
          uniform vec3 uMid;
          uniform vec3 uLight;
          uniform vec3 uRim;
          varying vec2 vUv;
          varying vec3 vWorldNormal;
          varying vec3 vViewDir;
          varying float vTint;

          void main() {
            vec4 tex = texture2D(uLeafTex, vUv);
            if (tex.a < 0.42) discard;

            float ndl = dot(normalize(vWorldNormal), normalize(uSunDir)) * 0.5 + 0.5;
            float lit = clamp(ndl * 0.72 + vTint * 0.28, 0.0, 1.0);

            vec3 col = mix(uDark, uMid, smoothstep(0.28, 0.55, lit));
            col = mix(col, uLight, smoothstep(0.62, 0.88, lit));

            float rim = pow(1.0 - max(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0), 2.4);
            col += uRim * rim * 0.28;
            col *= mix(0.85, 1.08, tex.r);

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    foliageMaterials.set(sp, mat);
  }

  const animatedTrees: Array<{ group: THREE.Group; phase: number; crown: THREE.Object3D }> = [];
  const sakuraTreePositions: Array<[number, number, number]> = [];

  layout.trees.forEach((tp, idx) => {
    const tRand = createSeededRandom(tp.seed);
    const topic = topics.length > 0 ? topics[idx % topics.length] : null;
    const speciesLabel =
      tp.species === "sakura"
        ? "樱花知识树"
        : tp.species === "ginkgo"
        ? "金叶银杏树"
        : tp.species === "cedar"
        ? "青翠云杉树"
        : "常青古榕树";
    const meta: GardenMeta = {
      kind: "tree",
      title: topic ? `${speciesLabel} · ${topic.name}` : `${speciesLabel} #${idx + 1}`,
      subtitle: topic?.definition || "由已编译视频沉淀出的课程主干枝叶，点击可进入视频编译或知识图谱。",
      href: "/compile",
    };

    const treeGroup = new THREE.Group();
    const leanX = (tRand() - 0.5) * 0.24;
    const leanZ = (tRand() - 0.5) * 0.24;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.05, 0),
      new THREE.Vector3(leanX * 0.45, 0.48, leanZ * 0.45),
      new THREE.Vector3(leanX, 1.02, leanZ),
    ]);
    const trunkGeo = track(new THREE.TubeGeometry(trunkCurve, 10, 0.088, 7, false));
    const tPos = trunkGeo.attributes.position;
    for (let i = 0; i < tPos.count; i += 1) {
      const vy = tPos.getY(i);
      const factor = Math.max(0.36, 1.35 - vy * 0.8);
      const center = trunkCurve.getPoint(Math.min(1, Math.max(0, (vy + 0.05) / 1.1)));
      tPos.setX(i, center.x + (tPos.getX(i) - center.x) * factor);
      tPos.setZ(i, center.z + (tPos.getZ(i) - center.z) * factor);
    }
    trunkGeo.computeVertexNormals();
    const trunkMesh = new THREE.Mesh(trunkGeo, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    trunkMesh.userData.gardenMeta = meta;
    treeGroup.add(trunkMesh);
    pickTargets.push(trunkMesh);

    // 3 根扭曲分枝
    const branchTips: THREE.Vector3[] = [new THREE.Vector3(leanX, 1.34, leanZ)];
    for (let b = 0; b < 3; b += 1) {
      const ba = (b / 3) * Math.PI * 2 + tRand() * 0.7;
      const bx = leanX * 0.7 + Math.cos(ba) * (0.28 + tRand() * 0.14);
      const bz = leanZ * 0.7 + Math.sin(ba) * (0.28 + tRand() * 0.14);
      const by = 1.05 + tRand() * 0.24;
      const brCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(leanX * 0.68, 0.72, leanZ * 0.68),
        new THREE.Vector3(bx, by, bz),
      ]);
      const brGeo = track(new THREE.TubeGeometry(brCurve, 5, 0.032, 5, false));
      const brMesh = new THREE.Mesh(brGeo, trunkMat);
      brMesh.castShadow = true;
      treeGroup.add(brMesh);
      branchTips.push(new THREE.Vector3(bx, by + 0.14, bz));
    }

    // 叶卡群簇
    const clusters =
      tp.species === "cedar"
        ? [
            { pos: new THREE.Vector3(leanX * 0.7, 0.95, leanZ * 0.7), radius: 0.62, count: 16 },
            { pos: new THREE.Vector3(leanX * 0.85, 1.34, leanZ * 0.85), radius: 0.48, count: 14 },
            { pos: new THREE.Vector3(leanX, 1.68, leanZ), radius: 0.34, count: 10 },
          ]
        : branchTips.map((pt, bIdx) => ({
            pos: pt,
            radius: bIdx === 0 ? 0.56 : 0.42,
            count: bIdx === 0 ? 18 : 10,
          }));

    const canopyGeo = track(buildGhibliCanopyGeometry(clusters, tp.seed + 17));
    const canopyMesh = new THREE.Mesh(canopyGeo, foliageMaterials.get(tp.species)!);
    canopyMesh.castShadow = true;
    canopyMesh.userData.gardenMeta = meta;
    treeGroup.add(canopyMesh);
    pickTargets.push(canopyMesh);

    if (tp.species === "sakura") {
      sakuraTreePositions.push([tp.x, tp.y + 1.45 * tp.scale, tp.z]);
    }

    treeGroup.position.set(tp.x, tp.y, tp.z);
    treeGroup.scale.setScalar(tp.scale);
    treeGroup.rotation.y = tp.rotationY;
    islandGroup.add(treeGroup);
    animatedTrees.push({ group: treeGroup, phase: idx * 1.15, crown: canopyMesh });
  });

  // 8. 多棱柱剔透水晶花簇
  const gemColors = [0x38bdf8, 0xc084fc, 0xfbbf24, 0xf472b6, 0x34d399];
  const gemMats = gemColors.map((c) =>
    track(
      new THREE.MeshStandardMaterial({
        color: c,
        emissive: c,
        emissiveIntensity: isDark || ambience === "night" ? 0.95 : 0.42,
        roughness: 0.14,
        metalness: 0.25,
      })
    )
  );
  const prismGeo = track(new THREE.CylinderGeometry(0.01, 0.068, 0.38, 6));
  const gemBaseGeo = track(new THREE.DodecahedronGeometry(0.11, 1));
  const crystalClusters: THREE.Group[] = [];

  layout.crystals.forEach((cp, idx) => {
    const concept = concepts.length > 0 ? concepts[idx % concepts.length] : null;
    const meta: GardenMeta = {
      kind: "crystal",
      title: concept ? `知识晶花：${concept.name}` : `知识节点 #${idx + 1}`,
      subtitle: concept?.definition || "从视频字幕提取的原子知识概念，点击跳转问答或图谱深入追问。",
      href: concept ? `/qa?mode=ask` : "/graph",
    };

    const cluster = new THREE.Group();
    const base = new THREE.Mesh(gemBaseGeo, isletRockMat);
    base.scale.set(1.2, 0.42, 1.1);
    base.userData.gardenMeta = meta;
    cluster.add(base);

    const gMat = gemMats[cp.colorIndex % gemMats.length];
    const shards: Array<[number, number, number, number, number]> = [
      [0, 0.19, 0, 1.0, 0],
      [0.055, 0.14, 0.035, 0.72, 0.34],
      [-0.055, 0.13, -0.035, 0.64, -0.38],
    ];
    for (const [sx, sy, sz, ss, tilt] of shards) {
      const sh = new THREE.Mesh(prismGeo, gMat);
      sh.position.set(sx, sy, sz);
      sh.scale.setScalar(ss);
      sh.rotation.z = tilt;
      sh.rotation.x = tilt * 0.5;
      sh.userData.gardenMeta = meta;
      cluster.add(sh);
      pickTargets.push(sh);
    }
    cluster.position.set(cp.x, cp.y, cp.z);
    cluster.scale.setScalar(cp.scale);
    cluster.rotation.y = cp.rotationY;
    islandGroup.add(cluster);
    crystalClusters.push(cluster);
  });

  // 9. 1,400 株 GLSL 风浪渐变草海（告别暗绿尖刺锥）
  const grassBladeGeo = track(buildGrassTuftGeometry());
  const grassBladeMat = track(
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: sharedTimeUniform,
        uBase: { value: new THREE.Color(palette.grassBase) },
        uTip: { value: new THREE.Color(palette.grassTip) },
      },
      vertexShader: `
        attribute float aHeight;
        uniform float uTime;
        varying float vH;
        void main() {
          vH = aHeight;
          vec3 pos = position;
          vec4 instWorld = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float wind = sin(uTime * 2.2 + instWorld.x * 1.4 + instWorld.z * 1.1) * 0.095;
          pos.x += wind * aHeight * aHeight;
          pos.z += cos(uTime * 1.8 + instWorld.z * 1.3) * 0.055 * aHeight * aHeight;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uBase;
        uniform vec3 uTip;
        varying float vH;
        void main() {
          vec3 col = mix(uBase, uTip, smoothstep(0.08, 0.96, vH));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );

  const bladeCount = 1400;
  const grassInst = new THREE.InstancedMesh(grassBladeGeo, grassBladeMat, bladeCount);
  const gDummy = new THREE.Object3D();
  const gRand = createSeededRandom(4444);
  let placedBlades = 0;
  for (let i = 0; i < bladeCount * 2 && placedBlades < bladeCount; i += 1) {
    const ang = gRand() * Math.PI * 2;
    const rim = getIslandRimRadius(ang);
    const rad = 1.4 + Math.sqrt(gRand()) * (rim - 1.65);
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    if (isBlockedFromPondOrCenter(tx, tz, 0.02)) continue;
    const ty = getIslandSurfaceY(tx, tz) - 0.015;
    gDummy.position.set(tx, ty, tz);
    gDummy.rotation.set(0, gRand() * Math.PI * 2, 0);
    gDummy.scale.setScalar(0.68 + gRand() * 0.72);
    gDummy.updateMatrix();
    grassInst.setMatrixAt(placedBlades, gDummy.matrix);
    placedBlades += 1;
  }
  grassInst.count = placedBlades;
  grassInst.instanceMatrix.needsUpdate = true;
  islandGroup.add(grassInst);

  // 10. 柔光野花点缀
  const flowerColors = [0xfbcfe8, 0xfef08a, 0xfef2f2];
  const flowerMats = flowerColors.map((c) =>
    track(new THREE.MeshBasicMaterial({ color: c }))
  );
  const flowerGeo = track(new THREE.CircleGeometry(0.055, 6));
  const flowerRand = createSeededRandom(2211);
  for (let i = 0; i < 34; i += 1) {
    const a = flowerRand() * Math.PI * 2;
    const rad = 1.55 + flowerRand() * 2.8;
    const fx = Math.cos(a) * rad;
    const fz = Math.sin(a) * rad;
    if (isBlockedFromPondOrCenter(fx, fz, 0.04)) continue;
    const fl = new THREE.Mesh(flowerGeo, flowerMats[i % flowerMats.length]);
    fl.rotation.x = -Math.PI / 2;
    fl.position.set(fx, getIslandSurfaceY(fx, fz) + 0.08 + flowerRand() * 0.04, fz);
    islandGroup.add(fl);
  }

  // 11. 手绘柔美云海精灵（取代灰暗圆球）
  const cloudTex = track(makeSoftCloudTexture());
  const cloudSpriteMat = track(
    new THREE.SpriteMaterial({
      map: cloudTex,
      color: palette.cloudTint,
      transparent: true,
      opacity: palette.cloudOpacity,
      depthWrite: false,
    })
  );
  const cloudsGroup = new THREE.Group();
  const cloudSpots = [
    { a: 0.35, r: 8.6, y: 3.1, w: 3.6, h: 2.2 },
    { a: 1.9, r: 9.2, y: 3.8, w: 3.1, h: 1.9 },
    { a: 3.6, r: 8.4, y: 2.8, w: 4.0, h: 2.4 },
    { a: 5.1, r: 9.4, y: 3.5, w: 3.3, h: 2.0 },
  ];
  for (const cs of cloudSpots) {
    const sp = new THREE.Sprite(cloudSpriteMat);
    sp.position.set(Math.cos(cs.a) * cs.r, cs.y, Math.sin(cs.a) * cs.r);
    sp.scale.set(cs.w, cs.h, 1);
    cloudsGroup.add(sp);
  }
  islandGroup.add(cloudsGroup);

  // 12. 记忆流萤粒子 + 瀑布水雾粒子 + 落樱花瓣粒子
  const fireflyCount = Math.min(54, Math.max(14, Math.round(12 + memoryNodes * 0.9)));
  const fireTex = track(makeParticleGlowTexture(ambience === "sunset" ? "#fdba74" : "#fef08a", "rgba(253,224,71,0.22)"));
  const firePos = new Float32Array(fireflyCount * 3);
  const firePhase = new Float32Array(fireflyCount);
  const fRand = createSeededRandom(888);
  for (let i = 0; i < fireflyCount; i += 1) {
    const a = fRand() * Math.PI * 2;
    const r = 1.1 + fRand() * 3.6;
    firePos[i * 3] = Math.cos(a) * r;
    firePos[i * 3 + 1] = 0.78 + fRand() * 2.5;
    firePos[i * 3 + 2] = Math.sin(a) * r;
    firePhase[i] = fRand() * Math.PI * 2;
  }
  const fireGeo = track(new THREE.BufferGeometry());
  fireGeo.setAttribute("position", new THREE.BufferAttribute(firePos, 3));
  const fireMat = track(
    new THREE.PointsMaterial({
      map: fireTex,
      color: ambience === "night" || isDark ? 0xfef08a : 0xf59e0b,
      size: isDark || ambience === "night" ? 0.34 : 0.26,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const fireflies = new THREE.Points(fireGeo, fireMat);
  islandGroup.add(fireflies);

  // 瀑布崖底扩散柔和云雾粒子
  const mistCount = 26;
  const mistPos = new Float32Array(mistCount * 3);
  const mistRand = createSeededRandom(616);
  for (let i = 0; i < mistCount; i += 1) {
    mistPos[i * 3] = -3.98 + (mistRand() - 0.5) * 0.85;
    mistPos[i * 3 + 1] = -2.4 + mistRand() * 1.4;
    mistPos[i * 3 + 2] = 3.55 + (mistRand() - 0.5) * 0.85;
  }
  const mistGeo = track(new THREE.BufferGeometry());
  mistGeo.setAttribute("position", new THREE.BufferAttribute(mistPos, 3));
  const mistTex = track(makeParticleGlowTexture("#f0f9ff", "rgba(186,230,253,0.16)"));
  const mistMat = track(
    new THREE.PointsMaterial({
      map: mistTex,
      size: 0.68,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    })
  );
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  islandGroup.add(mistPoints);

  // 樱花花瓣飘落粒子
  const petalCount = Math.max(20, sakuraTreePositions.length * 10);
  const petalPos = new Float32Array(petalCount * 3);
  const pRand = createSeededRandom(314);
  for (let i = 0; i < petalCount; i += 1) {
    const anchor = sakuraTreePositions[i % Math.max(1, sakuraTreePositions.length)] || [2.2, 1.8, -1.8];
    petalPos[i * 3] = anchor[0] + (pRand() - 0.5) * 1.5;
    petalPos[i * 3 + 1] = 0.65 + pRand() * 1.9;
    petalPos[i * 3 + 2] = anchor[2] + (pRand() - 0.5) * 1.5;
  }
  const petalGeo = track(new THREE.BufferGeometry());
  petalGeo.setAttribute("position", new THREE.BufferAttribute(petalPos, 3));
  const petalTex = track(makeParticleGlowTexture("#fbcfe8", "rgba(244,114,182,0.2)"));
  const petalMat = track(
    new THREE.PointsMaterial({
      map: petalTex,
      size: 0.16,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    })
  );
  const petalPoints = new THREE.Points(petalGeo, petalMat);
  islandGroup.add(petalPoints);

  // 13. 培育互动 3D 特效系统
  const careCount = 72;
  const carePos = new Float32Array(careCount * 3);
  const careVel = new Float32Array(careCount * 3);
  const careGeo = track(new THREE.BufferGeometry());
  careGeo.setAttribute("position", new THREE.BufferAttribute(carePos, 3));
  const careMat = track(
    new THREE.PointsMaterial({
      map: mistTex,
      color: 0x60a5fa,
      size: 0.3,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const carePoints = new THREE.Points(careGeo, careMat);
  carePoints.visible = false;
  islandGroup.add(carePoints);

  let activeCareKind: "water" | "fertilize" | "harvest" | null = null;
  let careAge = 0;
  const CARE_DURATION = 2.1;

  const triggerCareEffect = (kind: "water" | "fertilize" | "harvest") => {
    activeCareKind = kind;
    careAge = 0;
    carePoints.visible = true;
    const rand = createSeededRandom(Math.floor(performance.now()) & 0xffffff);
    const posArr = careGeo.attributes.position.array as Float32Array;

    if (kind === "water") {
      careMat.color.setHex(0x60a5fa);
      careMat.size = 0.25;
      for (let i = 0; i < careCount; i += 1) {
        const a = rand() * Math.PI * 2;
        const r = rand() * 3.8;
        posArr[i * 3] = Math.cos(a) * r;
        posArr[i * 3 + 1] = 3.2 + rand() * 2.2;
        posArr[i * 3 + 2] = Math.sin(a) * r;
        careVel[i * 3] = (rand() - 0.5) * 0.2;
        careVel[i * 3 + 1] = -(2.4 + rand() * 1.4);
        careVel[i * 3 + 2] = (rand() - 0.5) * 0.2;
      }
    } else if (kind === "fertilize") {
      careMat.color.setHex(0xfacc15);
      careMat.size = 0.32;
      for (let i = 0; i < careCount; i += 1) {
        const a = (i / careCount) * Math.PI * 6;
        const r = 1.2 + rand() * 3.1;
        posArr[i * 3] = Math.cos(a) * r;
        posArr[i * 3 + 1] = 0.45 + rand() * 0.4;
        posArr[i * 3 + 2] = Math.sin(a) * r;
        careVel[i * 3] = Math.cos(a + 1.57) * 0.42;
        careVel[i * 3 + 1] = 1.15 + rand() * 0.9;
        careVel[i * 3 + 2] = Math.sin(a + 1.57) * 0.42;
      }
    } else {
      careMat.color.setHex(0xfb7185);
      careMat.size = 0.36;
      for (let i = 0; i < careCount; i += 1) {
        const a = rand() * Math.PI * 2;
        const r = 2.0 + rand() * 2.2;
        posArr[i * 3] = Math.cos(a) * r;
        posArr[i * 3 + 1] = 1.2 + rand() * 0.8;
        posArr[i * 3 + 2] = Math.sin(a) * r;
        careVel[i * 3] = -posArr[i * 3] * 0.54;
        careVel[i * 3 + 1] = (1.5 - posArr[i * 3 + 1]) * 0.65;
        careVel[i * 3 + 2] = -posArr[i * 3 + 2] * 0.54;
      }
    }
    careGeo.attributes.position.needsUpdate = true;
  };

  let lastElapsed = 0;
  const updateAnimation = (elapsed: number, reduceMotion: boolean) => {
    const dt = Math.min(0.05, Math.max(0.001, elapsed - lastElapsed));
    lastElapsed = elapsed;
    sharedTimeUniform.value = elapsed;

    if (!reduceMotion) {
      islandGroup.position.y = Math.sin(elapsed * 0.85) * 0.08;
      isletGroup.position.y = Math.sin(elapsed * 1.1 + 0.6) * 0.12;

      coreCrystal.rotation.y = elapsed * 0.72;
      coreCrystal.position.y = 1.42 + Math.sin(elapsed * 1.8) * 0.08;
      ring1.rotation.z = elapsed * 0.55;
      ring2.rotation.x = -elapsed * 0.48;
      spireLight.intensity = 0.78 + Math.sin(elapsed * 2.4) * 0.16;

      pavilionLanterns.forEach((lg, i) => {
        lg.rotation.z = Math.sin(elapsed * 2.0 + i * 1.4) * 0.08;
      });

      for (const tr of animatedTrees) {
        tr.crown.rotation.z = Math.sin(elapsed * 1.25 + tr.phase) * 0.025;
        tr.crown.rotation.x = Math.cos(elapsed * 1.0 + tr.phase) * 0.018;
      }

      crystalClusters.forEach((cc, i) => {
        cc.rotation.y += 0.004;
        cc.position.y = layout.crystals[i].y + Math.sin(elapsed * 1.6 + i) * 0.012;
      });

      vineGroup.rotation.z = Math.sin(elapsed * 1.4) * 0.02;
      cloudsGroup.rotation.y = elapsed * 0.032;

      const fp = fireGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < fireflyCount; i += 1) {
        fp[i * 3 + 1] += Math.sin(elapsed * 1.8 + firePhase[i]) * 0.0024;
      }
      fireGeo.attributes.position.needsUpdate = true;
      fireflies.rotation.y = -elapsed * 0.12;

      const mp = mistGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < mistCount; i += 1) {
        mp[i * 3 + 1] -= dt * 0.55;
        if (mp[i * 3 + 1] < -2.75) {
          mp[i * 3 + 1] = -0.5;
        }
      }
      mistGeo.attributes.position.needsUpdate = true;

      const pp = petalGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < petalCount; i += 1) {
        pp[i * 3 + 1] -= dt * 0.32;
        pp[i * 3] += Math.sin(elapsed * 1.4 + i) * dt * 0.16;
        if (pp[i * 3 + 1] < 0.38) {
          const anchor = sakuraTreePositions[i % Math.max(1, sakuraTreePositions.length)] || [2.2, 1.8, -1.8];
          pp[i * 3] = anchor[0] + Math.sin(i * 1.7) * 0.55;
          pp[i * 3 + 1] = anchor[1] + 0.35;
          pp[i * 3 + 2] = anchor[2] + Math.cos(i * 1.3) * 0.55;
        }
      }
      petalGeo.attributes.position.needsUpdate = true;
    }

    if (activeCareKind) {
      careAge += dt;
      if (careAge >= CARE_DURATION) {
        activeCareKind = null;
        carePoints.visible = false;
        careMat.opacity = 0;
      } else {
        const progress = careAge / CARE_DURATION;
        careMat.opacity = Math.sin(progress * Math.PI);
        const arr = careGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < careCount; i += 1) {
          arr[i * 3] += careVel[i * 3] * dt;
          arr[i * 3 + 1] += careVel[i * 3 + 1] * dt;
          arr[i * 3 + 2] += careVel[i * 3 + 2] * dt;
        }
        careGeo.attributes.position.needsUpdate = true;
      }
    }
  };

  const dispose = () => {
    for (const d of disposables) {
      try {
        d.dispose();
      } catch {
        // ignore
      }
    }
  };

  return {
    skyMesh,
    starPoints,
    islandGroup,
    pickTargets,
    selectorRing,
    updateAnimation,
    triggerCareEffect,
    dispose,
  };
}
