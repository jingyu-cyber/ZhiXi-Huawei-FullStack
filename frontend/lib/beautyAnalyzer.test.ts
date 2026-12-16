import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyBodyShape,
  classifySkinToneAndFace,
  computeBmiSummary,
  generateOutfitsForWeather,
  getTrendsForGender,
} from "./beautyAnalyzer.ts";

describe("beautyAnalyzer", () => {
  it("generates weather-appropriate outfits and appends rain gear when raining", () => {
    const sunny = generateOutfitsForWeather(24, "晴朗", false, "图书馆自习");
    assert.equal(sunny.length, 4);
    assert.equal(sunny[0].tempBand, "舒适");
    assert.ok(!sunny[0].items.some((x) => x.includes("雨伞")));

    const rainy = generateOutfitsForWeather(14, "小雨", true, "校园上课");
    assert.equal(rainy[0].tempBand, "偏凉");
    assert.ok(rainy[0].items.some((x) => x.includes("雨伞")));
  });

  it("handles hot weather (>= 28C) and cold weather (< 11C) properly", () => {
    const hot = generateOutfitsForWeather(33, "晴热", false);
    assert.equal(hot.length, 4);
    assert.equal(hot[0].tempBand, "炎热");

    const cold = generateOutfitsForWeather(4, "阴冷", false);
    assert.equal(cold.length, 4);
    assert.equal(cold[0].tempBand, "寒冷");
  });

  it("classifies skin tone, face shape, and matches Douyin trend", () => {
    const coolFair = classifySkinToneAndFace(215, 205, 205, 0.95);
    assert.equal(coolFair.skinTone, "冷白透亮皮");
    assert.equal(coolFair.faceShape, "鹅蛋脸");
    assert.equal(coolFair.recommendedTrend.name, "韩系水光肌");

    const warmRound = classifySkinToneAndFace(190, 165, 145, 1.25);
    assert.equal(warmRound.skinTone, "暖黄蜜桃皮");
    assert.equal(warmRound.faceShape, "圆脸型");
    assert.equal(warmRound.recommendedTrend.name, "纯欲蜜桃妆");
  });

  it("computes BMI summary cleanly and handles invalid numbers", () => {
    const ok = computeBmiSummary(170, 62);
    assert.equal(ok.bmi, 21.5);
    assert.ok(ok.label.includes("均衡体型"));

    const invalid = computeBmiSummary(0, 0);
    assert.equal(invalid.bmi, null);
  });

  it("classifies body shapes accurately from measurements or BMI", () => {
    const pear = classifyBodyShape(158, 49, 82, 64, 94);
    assert.equal(pear.bodyShape, "梨形身材");
    assert.equal(pear.heightTier, "小个子");

    const hourglass = classifyBodyShape(168, 55, 90, 62, 91);
    assert.equal(hourglass.bodyShape, "沙漏型身材");

    const slimFallback = classifyBodyShape(172, 52);
    assert.equal(slimFallback.bodyShape, "纤细轻盈型");
    assert.equal(slimFallback.heightTier, "高挑身材");
  });

  it("tailors outfits and grooming trends accurately for male gender and occasions", () => {
    const maleOutfits = generateOutfitsForWeather(14, "多云", false, "求职面试", "male");
    assert.equal(maleOutfits.length, 4);
    for (const o of maleOutfits) {
      assert.ok(!o.items.some((x) => x.includes("裙")), JSON.stringify(o));
    }
    assert.ok(maleOutfits[0].items.some((x) => x.includes("腕表")));

    const maleTrends = getTrendsForGender("male");
    assert.ok(maleTrends.every((t) => !t.name.includes("纯欲")));
    const maleRes = classifySkinToneAndFace(185, 165, 150, 0.95, "male");
    assert.equal(maleRes.recommendedTrend.name, "职场利落精神仪容");
  });
});
