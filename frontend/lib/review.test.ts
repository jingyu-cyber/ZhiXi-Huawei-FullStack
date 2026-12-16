import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDueItems, dedupeReviewItems, isValidReviewItem, type DueItem } from "./review.ts";

const item = (node_id: number, name: string): DueItem => ({
  node_id,
  name,
  definition: null,
  node_type: "concept",
  easiness_factor: 2.5,
  interval_days: 1,
  repetitions: 0,
  next_review_date: null,
  implicit_review: false,
});

test("isValidReviewItem 过滤口语碎片、占位名和过短/过长名称", () => {
  for (const name of ["", "a", "Node 12", "hello", "为什么会这样", "这个东西", "老师讲的", "我们", "很有意思的", "x".repeat(40)]) {
    assert.equal(isValidReviewItem(item(1, name)), false, name);
  }
  for (const name of ["递归", "二叉树", "SQL", "API", "快速排序算法"]) {
    assert.equal(isValidReviewItem(item(1, name)), true, name);
  }
});

test("dedupeReviewItems 合并同名/包含关系条目，保留更长的名称", () => {
  const out = dedupeReviewItems([item(1, "递归"), item(2, "递归算法"), item(3, "二叉树")]);
  assert.deepEqual(out.map((x) => x.name), ["递归算法", "二叉树"]);
  assert.equal(dedupeReviewItems([item(1, "1. 递归"), item(2, "递归")]).length, 1);
});

test("cleanDueItems = 过滤 + 去重（与复习页展示数量一致）", () => {
  const out = cleanDueItems([item(1, "递归"), item(2, "Node 3"), item(3, "递归"), item(4, "队列"), item(5, "为什么")]);
  assert.deepEqual(out.map((x) => x.name), ["递归", "队列"]);
  assert.equal(isValidReviewItem(item(6, "栈")), false); // 单字名称按原规则也会被过滤
});
