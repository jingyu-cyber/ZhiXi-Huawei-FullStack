import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeGardenLayout,
  createSeededRandom,
  getAmbiencePalette,
  getIslandRimRadius,
  getIslandSurfaceY,
  POND_CENTER_X,
  POND_CENTER_Z,
  POND_RADIUS,
  SANCTUARY_CLEAR_RADIUS,
} from "./gardenBuilder.ts";

describe("gardenBuilder", () => {
  it("shapes an organic irregular island coastline with elevated sanctuary terrace and sunken pond", () => {
    const radii = [0, 0.9, 1.8, 2.7, 3.6, 4.5].map((a) => getIslandRimRadius(a));
    const spread = Math.max(...radii) - Math.min(...radii);
    assert.ok(spread > 0.35, "island rim should have organic coves and headlands");

    const center = getIslandSurfaceY(0, 0);
    const terraceEdge = getIslandSurfaceY(0.55, -0.4);
    assert.ok(center > 0.5 && Math.abs(terraceEdge - center) < 0.04, "sanctuary terrace should sit elevated and level");

    const pondBottom = getIslandSurfaceY(POND_CENTER_X, POND_CENTER_Z);
    assert.ok(pondBottom < center - 0.45, "pond center should dip clearly below sanctuary terrace");

    const rimRadiusAtZero = getIslandRimRadius(0);
    const outer = getIslandSurfaceY(rimRadiusAtZero * 0.95, 0);
    assert.ok(outer < center - 0.25, "outer island shoreline should taper gently");
  });

  it("places trees and crystals without colliding with sanctuary, pond, or each other", () => {
    const layout = computeGardenLayout(10, 20);
    assert.equal(layout.trees.length, 10);
    assert.equal(layout.crystals.length, 20);

    const speciesSet = new Set(layout.trees.map((t) => t.species));
    assert.equal(speciesSet.size, 4, "should cover all 4 organic tree species");

    for (const tree of layout.trees) {
      const distCenter = Math.hypot(tree.x, tree.z);
      const distPond = Math.hypot(tree.x - POND_CENTER_X, tree.z - POND_CENTER_Z);
      assert.ok(distCenter >= SANCTUARY_CLEAR_RADIUS, "tree must stay outside sanctuary platform");
      assert.ok(distPond >= POND_RADIUS + 0.38, "tree must not sit inside the spring pond");
    }

    for (let i = 0; i < layout.trees.length; i += 1) {
      for (let j = i + 1; j < layout.trees.length; j += 1) {
        const d = Math.hypot(layout.trees[i].x - layout.trees[j].x, layout.trees[i].z - layout.trees[j].z);
        assert.ok(d >= 1.1, "adjacent trees must maintain canopy spacing");
      }
    }
  });

  it("provides distinct ambience palettes, bloom configs, and deterministic PRNG", () => {
    const day = getAmbiencePalette("day", false);
    const sunset = getAmbiencePalette("sunset", false);
    const night = getAmbiencePalette("night", true);

    assert.equal(day.starOpacity, 0);
    assert.ok(sunset.lanternIntensity > day.lanternIntensity);
    assert.ok(night.starOpacity > 0.8);
    assert.ok(night.bloomStrength > day.bloomStrength);

    const r1 = createSeededRandom(42);
    const r2 = createSeededRandom(42);
    assert.equal(r1(), r2());
    assert.equal(r1(), r2());
  });
});
