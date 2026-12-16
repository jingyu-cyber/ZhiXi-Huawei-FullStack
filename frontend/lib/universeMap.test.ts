import test from "node:test";
import assert from "node:assert/strict";
import { PLANET_ZONES, type PlanetZoneId } from "./features.ts";
import {
  UNIVERSE_MAP_NODES,
  UNIVERSE_MAP_ORDER,
  UNIVERSE_MAP_VIEWBOX,
  UNIVERSE_SECTOR_COUNT,
  UNIVERSE_TOTAL_MODULES,
  buildWarpRoutePath,
  findFeatureByPath,
  getPlanetDefaultFeature,
  getUniverseModuleCount,
  resolveWarpDurationMs,
} from "./universeMap.ts";

test("UNIVERSE_MAP_NODES 完整覆盖 4 大星球且坐标处于视图安全区", () => {
  assert.equal(UNIVERSE_MAP_ORDER.length, PLANET_ZONES.length);
  for (const zone of PLANET_ZONES) {
    const node = UNIVERSE_MAP_NODES[zone.id as PlanetZoneId];
    assert.ok(node, `missing node for ${zone.id}`);
    assert.ok(node.cx > node.r && node.cx < UNIVERSE_MAP_VIEWBOX.width - node.r);
    assert.ok(node.cy > node.r && node.cy < UNIVERSE_MAP_VIEWBOX.height - node.r);
    assert.match(node.sectorCode, /^SEC-0[1-4]$/);
  }
});

test("getPlanetDefaultFeature 为每个星球返回对应主学习入口", () => {
  const expected: Record<PlanetZoneId, string> = {
    knowledge: "/graph",
    companion: "/plan",
    studio: "/studio?tab=ppt",
    sanctuary: "/sanctuary",
  };
  for (const id of UNIVERSE_MAP_ORDER) {
    const feat = getPlanetDefaultFeature(id);
    assert.equal(feat.href, expected[id]);
  }
});

test("buildWarpRoutePath 返回合法 SVG 二次贝塞尔航线", () => {
  const d = buildWarpRoutePath("knowledge", "sanctuary");
  assert.match(d, /^M \d+(\.\d+)? \d+(\.\d+)? Q -?\d+(\.\d+)? -?\d+(\.\d+)? \d+(\.\d+)? \d+(\.\d+)?$/);
});

test("resolveWarpDurationMs 遵循减弱动画偏好与穿梭模式时长", () => {
  assert.equal(resolveWarpDurationMs("switch-planet", false), 950);
  assert.equal(resolveWarpDurationMs("enter-feature", false), 1080);
  assert.equal(resolveWarpDurationMs("switch-planet", true), 180);
  assert.equal(resolveWarpDurationMs("enter-feature", true), 180);
});

test("星区与模块计数由功能数据实时推导，不依赖硬编码文案", () => {
  const counted = PLANET_ZONES.reduce((sum, zone) => sum + zone.features.length, 0);
  assert.equal(UNIVERSE_TOTAL_MODULES, counted);
  assert.equal(UNIVERSE_TOTAL_MODULES, 21);
  assert.equal(UNIVERSE_SECTOR_COUNT, 4);
  for (const id of UNIVERSE_MAP_ORDER) {
    assert.ok(getUniverseModuleCount(id) > 0);
  }
});

test("findFeatureByPath 忽略 query 且能识别当前所在模块", () => {
  assert.equal(findFeatureByPath("knowledge", "/graph")?.shortLabel, "知识图谱");
  assert.equal(findFeatureByPath("knowledge", "/graph?focus=node-1")?.shortLabel, "知识图谱");
  assert.equal(findFeatureByPath("studio", "/studio?tab=ppt")?.href, "/studio?tab=ppt");
  assert.equal(findFeatureByPath("studio", "/studio?tab=charts")?.href, "/studio?tab=charts");
  assert.equal(findFeatureByPath("knowledge", "/galaxy"), undefined);
  assert.equal(findFeatureByPath("knowledge", ""), undefined);
});
