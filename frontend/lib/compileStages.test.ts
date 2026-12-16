import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPILE_STEPS, resolveCompileStepIndex } from "./compileStages.ts";

test("COMPILE_STEPS 包含 5 个完整阶段", () => {
  assert.equal(COMPILE_STEPS.length, 5);
});

test("resolveCompileStepIndex 优先按 CompileStage 枚举映射", () => {
  assert.equal(resolveCompileStepIndex("queued", 0.9), 0);
  assert.equal(resolveCompileStepIndex("fetching_subtitle", 0.5), 0);
  assert.equal(resolveCompileStepIndex("transcribing_asr", 0.1), 1);
  assert.equal(resolveCompileStepIndex("extracting_frames", 0.1), 1);
  assert.equal(resolveCompileStepIndex("extracting_graph", 0.1), 3);
  assert.equal(resolveCompileStepIndex("completed", 0.1), 4);
});

test("resolveCompileStepIndex 其次按日志消息与进度比兜底", () => {
  assert.equal(resolveCompileStepIndex(undefined, 0.1, "正在语义分段"), 2);
  assert.equal(resolveCompileStepIndex(undefined, 0.1, "抽取核心概念"), 3);
  assert.equal(resolveCompileStepIndex(undefined, 0.1, "写入知识树"), 4);
  assert.equal(resolveCompileStepIndex(undefined, 0.1), 0);
  assert.equal(resolveCompileStepIndex(undefined, 0.35), 1);
  assert.equal(resolveCompileStepIndex(undefined, 0.5), 2);
  assert.equal(resolveCompileStepIndex(undefined, 0.72), 3);
  assert.equal(resolveCompileStepIndex(undefined, 95), 4);
});
