import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NODE_TYPE_LABELS, formatNodeType, dedupeRelatedNodes } from "./nodeLabels.ts";

describe("nodeLabels", () => {
  it("maps all five node types to Chinese labels", () => {
    assert.equal(NODE_TYPE_LABELS.topic, "主题");
    assert.equal(NODE_TYPE_LABELS.concept, "概念");
    assert.equal(NODE_TYPE_LABELS.method, "方法");
    assert.equal(NODE_TYPE_LABELS.tool, "工具");
    assert.equal(NODE_TYPE_LABELS.task, "任务");
    assert.equal(formatNodeType("TOPIC"), "主题");
    assert.equal(formatNodeType(" concept "), "概念");
    assert.equal(formatNodeType("Method"), "方法");
    assert.equal(formatNodeType("tool"), "工具");
    assert.equal(formatNodeType("task"), "任务");
  });

  it("handles unknown and empty node types cleanly", () => {
    assert.equal(formatNodeType(undefined), "概念");
    assert.equal(formatNodeType(null), "概念");
    assert.equal(formatNodeType("   "), "概念");
    assert.equal(formatNodeType("custom_type"), "custom_type");
  });

  it("deduplicates related nodes by normalized lowercase name keeping first occurrence", () => {
    const items = [
      { id: 1, name: "König定理" },
      { id: 2, name: "Hall定理" },
      { id: 3, name: "  könig定理 " },
      { id: 4, name: "匈牙利算法" },
      { id: 5, name: "" },
    ];
    const deduped = dedupeRelatedNodes(items);
    assert.deepEqual(deduped, [
      { id: 1, name: "König定理" },
      { id: 2, name: "Hall定理" },
      { id: 4, name: "匈牙利算法" },
    ]);
  });

  it("returns empty array for empty input in dedupeRelatedNodes", () => {
    assert.deepEqual(dedupeRelatedNodes([]), []);
  });
});
