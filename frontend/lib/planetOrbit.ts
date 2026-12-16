export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ProjectedNode {
  index: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  opacity: number;
  zIndex: number;
  isFront: boolean;
  labelOffsetY: number;
}

export interface OrbitVelocity {
  vx: number;
  vy: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * 在 3D 单位球面上均匀生成 count 个斐波那契球面分布点，并将第 0 个点朝向正前方。
 */
export function generateFibonacciSphere(count: number): Vec3[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 0, y: 0, z: 1 }];

  const raw: Vec3[] = [];
  for (let i = 0; i < count; i += 1) {
    // 纬度夹紧至 (-0.78, 0.78)，避免卫星扎堆在正北/正南极与光环视觉重叠
    const y = (1 - (2 * i + 1) / count) * 0.78;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * GOLDEN_ANGLE;
    raw.push({
      x: Math.cos(theta) * r,
      y,
      z: Math.sin(theta) * r,
    });
  }

  // 选中最接近赤道的一个点旋转到正前方 (+Z)，并交换至 index 0
  const midIdx = Math.floor(count / 2);
  const anchor = raw[midIdx];
  const alignYaw = -Math.atan2(anchor.x, anchor.z);
  const cosA = Math.cos(alignYaw);
  const sinA = Math.sin(alignYaw);

  const aligned = raw.map((p) => ({
    x: p.x * cosA + p.z * sinA,
    y: p.y,
    z: -p.x * sinA + p.z * cosA,
  }));

  if (midIdx !== 0) {
    const tmp = aligned[0];
    aligned[0] = aligned[midIdx];
    aligned[midIdx] = tmp;
  }

  return aligned;
}

/**
 * 绕 Y 轴（yaw）和 X 轴（pitch）进行 3D 旋转，保持向量模长不变。
 */
export function rotatePoint3D(p: Vec3, yaw: number, pitch: number): Vec3 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = p.x * cosY + p.z * sinY;
  const z1 = -p.x * sinY + p.z * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y2 = p.y * cosP - z1 * sinP;
  const z2 = p.y * sinP + z1 * cosP;

  return { x: x1, y: y2, z: z2 };
}

const LABEL_COLLISION_DX = 104;
const LABEL_COLLISION_DY = 32;

/**
 * 将球面节点按当前 yaw/pitch 投影到 2D 舞台坐标并计算景深缩放、透明度与前/后景层级。
 * 约定：后景节点 zIndex 落在 10..19，星球核心本体位于 zIndex = 20，前景节点落在 22..36。
 */
export function projectOrbitNodes(
  basePoints: Vec3[],
  yaw: number,
  pitch: number,
  radius: number,
  perspective = 560
): ProjectedNode[] {
  const nodes: ProjectedNode[] = basePoints.map((base, index) => {
    const rot = rotatePoint3D(base, yaw, pitch);
    const depthNorm = Math.min(1, Math.max(0, (rot.z + 1) / 2));
    const denom = Math.max(120, perspective - rot.z * radius);
    const proj = perspective / denom;
    const isFront = rot.z >= 0;

    let opacity: number;
    let scale: number;
    if (isFront) {
      const frontNorm = Math.min(1, Math.max(0, rot.z));
      opacity = 0.85 + frontNorm * 0.15;
      scale = 0.84 + frontNorm * 0.28;
    } else {
      const backNorm = Math.min(1, Math.max(0, rot.z + 1));
      opacity = 0.18 + backNorm * 0.2;
      scale = 0.64 + backNorm * 0.16;
    }

    return {
      index,
      x: rot.x * radius * proj,
      y: rot.y * radius * proj,
      z: rot.z,
      scale,
      opacity,
      zIndex: isFront ? 22 + Math.round(depthNorm * 14) : 10 + Math.round(depthNorm * 9),
      isFront,
      labelOffsetY: 0,
    };
  });

  // 前景节点 2D 标签防重叠：按屏幕 y 排序，对 dx < 104 && dy < 32 的邻近节点平滑纵向避让
  const frontNodes = nodes.filter((n) => n.isFront).sort((a, b) => a.y - b.y || a.index - b.index);
  for (let i = 0; i < frontNodes.length; i += 1) {
    const upper = frontNodes[i];
    for (let j = i + 1; j < frontNodes.length; j += 1) {
      const lower = frontNodes[j];
      const dx = Math.abs(upper.x - lower.x);
      if (dx >= LABEL_COLLISION_DX) continue;

      const upperY = upper.y + upper.labelOffsetY;
      const lowerY = lower.y + lower.labelOffsetY;
      const dy = lowerY - upperY;
      if (dy >= LABEL_COLLISION_DY) continue;

      const tx = Math.min(1, Math.max(0, (LABEL_COLLISION_DX - dx) / 28));
      const smoothX = tx * tx * (3 - 2 * tx);
      const push = (LABEL_COLLISION_DY - dy) * smoothX;

      upper.labelOffsetY = Math.max(-20, upper.labelOffsetY - push * 0.35);
      lower.labelOffsetY = Math.min(36, lower.labelOffsetY + push * 0.65);
    }
  }

  return nodes;
}

/**
 * 步进计算每一帧的惯性衰减与空闲自转角增量。
 */
export function stepOrbitVelocity(
  vel: OrbitVelocity,
  friction = 0.94,
  idleYaw = 0.0042,
  paused = false
): { dYaw: number; dPitch: number; vx: number; vy: number } {
  if (paused) {
    const vx = Math.abs(vel.vx) < 1e-4 ? 0 : vel.vx * 0.8;
    const vy = Math.abs(vel.vy) < 1e-4 ? 0 : vel.vy * 0.8;
    return { dYaw: 0, dPitch: 0, vx, vy };
  }

  const nextVx = Math.abs(vel.vx) < 1e-4 ? 0 : vel.vx * friction;
  const nextVy = Math.abs(vel.vy) < 1e-4 ? 0 : vel.vy * friction;
  return {
    dYaw: idleYaw + nextVx,
    dPitch: nextVy,
    vx: nextVx,
    vy: nextVy,
  };
}
