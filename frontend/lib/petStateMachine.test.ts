import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_PET_SPRITES,
  PET_SEQUENCES,
  canInterruptPetState,
  computeRunFrameDurationMs,
  resolvePetHitZone,
} from "./petStateMachine.ts";

test("ALL_PET_SPRITES 包含全部 42 帧唯一桌宠素材", () => {
  assert.equal(ALL_PET_SPRITES.length, 42);
  assert.ok(ALL_PET_SPRITES.every((p) => p.startsWith("/pet/") && p.endsWith(".webp")));
});

test("resolvePetHitZone 正确区分头、腹、腿脚三处热区", () => {
  assert.equal(resolvePetHitZone(0.15), "head");
  assert.equal(resolvePetHitZone(0.39), "head");
  assert.equal(resolvePetHitZone(0.55), "belly");
  assert.equal(resolvePetHitZone(0.82), "legs");
});

test("computeRunFrameDurationMs 随拖动速度调节奔跑帧时长", () => {
  assert.equal(computeRunFrameDurationMs(80), 160);
  assert.equal(computeRunFrameDurationMs(260), 105);
  assert.equal(computeRunFrameDurationMs(620), 78);
});

test("状态优先级符合拖动 > 跳跃 > 摸头/抱腹 > 开心 > 思考 > 睡眠/待机", () => {
  assert.equal(canInterruptPetState("thinking", "headpat"), true);
  assert.equal(canInterruptPetState("headpat", "run_right"), true);
  assert.equal(canInterruptPetState("jump", "blink"), false);
  assert.equal(canInterruptPetState("run_left", "belly"), false);
  assert.equal(PET_SEQUENCES.jump.length, 8);
  assert.equal(PET_SEQUENCES.sleep_enter.length, 5);
});
