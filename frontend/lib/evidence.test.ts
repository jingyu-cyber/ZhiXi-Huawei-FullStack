import { test } from "node:test";
import assert from "node:assert/strict";
import { formatSeconds, GROUNDING_META, linkifyCitations, parseCitationSegments, resolveGroundingStatus } from "./evidence.ts";

test("linkifyCitations 仅转换独立角标 [n]，保留普通 Markdown 链接", () => {
  assert.equal(
    linkifyCitations("见[1]和[文档](https://a.com)[2]"),
    "见[1](#zhixi-cite-1)和[文档](https://a.com)[2](#zhixi-cite-2)"
  );
});

test("parseCitationSegments 解析 [1][2] 且不误伤 Markdown 链接", () => {
  const segs = parseCitationSegments("这是定义[1]，详细案例见[2]，更多看[教程](https://example.com)[3]。");
  assert.deepEqual(segs, [
    { type: "text", text: "这是定义" },
    { type: "ref", index: 1 },
    { type: "text", text: "，详细案例见" },
    { type: "ref", index: 2 },
    { type: "text", text: "，更多看[教程](https://example.com)" },
    { type: "ref", index: 3 },
    { type: "text", text: "。" },
  ]);
  assert.deepEqual(parseCitationSegments(""), []);
});

test("resolveGroundingStatus 优先采用后端枚举，缺省时按证据数量判定", () => {
  assert.equal(resolveGroundingStatus({ grounding_status: "partial_supplement", evidence: [{}, {}] as never[] }), "partial_supplement");
  assert.equal(resolveGroundingStatus({ evidence: [{}, {}] as never[] }), "grounded");
  assert.equal(resolveGroundingStatus({ evidence: [{}] as never[] }), "partial_supplement");
  assert.equal(resolveGroundingStatus({ evidence: [] }), "insufficient");
});

test("GROUNDING_META 三色映射与 formatSeconds 格式化", () => {
  assert.equal(GROUNDING_META.grounded.tone, "green");
  assert.equal(GROUNDING_META.partial_supplement.tone, "amber");
  assert.equal(GROUNDING_META.insufficient.tone, "gray");
  assert.equal(formatSeconds(0), "0:00");
  assert.equal(formatSeconds(125.9), "2:05");
  assert.equal(formatSeconds(null), "0:00");
});
