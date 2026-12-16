import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getRouteLabel,
  isTrackableRoute,
  peekPreviousRoute,
  popPreviousRoute,
  pushDockJumpFrom,
  pushNavHistory,
} from "./navHistory.ts";

describe("navHistory", () => {
  it("skips landing / and /embed routes", () => {
    assert.equal(isTrackableRoute("/"), false);
    assert.equal(isTrackableRoute("/embed"), false);
    assert.equal(isTrackableRoute("/embed?tab=qa"), false);
    assert.equal(isTrackableRoute("/graph"), true);
    assert.equal(isTrackableRoute("/node/3771"), true);
  });

  it("deduplicates consecutive visits and resolves multi-hop back targets without hitting /", () => {
    let stack: string[] = [];
    stack = pushNavHistory(stack, "/");
    stack = pushNavHistory(stack, "/dashboard");
    stack = pushNavHistory(stack, "/graph");
    stack = pushNavHistory(stack, "/graph");
    stack = pushNavHistory(stack, "/harmony");

    assert.deepEqual(stack, ["/dashboard", "/graph", "/harmony"]);
    assert.equal(peekPreviousRoute(stack, "/harmony"), "/graph");

    const step1 = popPreviousRoute(stack, "/harmony");
    assert.equal(step1.target, "/graph");
    assert.deepEqual(step1.nextStack, ["/dashboard", "/graph"]);

    const step2 = popPreviousRoute(step1.nextStack, "/graph");
    assert.equal(step2.target, "/dashboard");
    assert.deepEqual(step2.nextStack, ["/dashboard"]);

    const step3 = popPreviousRoute(step2.nextStack, "/dashboard");
    assert.equal(step3.target, "/buddy");
  });

  it("falls back to /dashboard on empty stack for any feature page except /dashboard", () => {
    assert.equal(popPreviousRoute([], "/harmony").target, "/dashboard");
    assert.equal(popPreviousRoute(["/buddy"], "/buddy").target, "/dashboard");
    assert.equal(getRouteLabel("/node/3771"), "知识点详情");
    assert.equal(getRouteLabel("/harmony"), "鸿蒙全场景");
    assert.equal(getRouteLabel("/galaxy"), "功能宇宙地图");
    // /galaxy 是 3D 星球页，用户从它进入功能页后需要能返回它，必须可记录
    assert.equal(isTrackableRoute("/galaxy"), true);
  });

  it("returns to the planet page when going back from a feature entered via /galaxy", () => {
    // 用户期望：星球页(/galaxy) → 进入「学习规划与复习」(/plan) → 返回上一页
    // 必须回到星球页，而不是登录默认页 /buddy（黑底小析页）。
    let stack: string[] = [];
    for (const route of ["/buddy", "/galaxy", "/plan"]) {
      stack = pushNavHistory(stack, route);
    }
    assert.deepEqual(stack, ["/buddy", "/galaxy", "/plan"]);
    assert.equal(peekPreviousRoute(stack, "/plan"), "/galaxy");

    const back = popPreviousRoute(stack, "/plan");
    assert.equal(back.target, "/galaxy");
    assert.deepEqual(back.nextStack, ["/buddy", "/galaxy"]);
    assert.notEqual(back.target, "/buddy");
  });

  it("resolves multi-hop back cleanly and treats query-bearing routes properly", () => {
    let stack: string[] = [];
    for (const route of ["/buddy", "/dashboard", "/plan?tab=review", "/compile"]) {
      stack = pushNavHistory(stack, route);
    }
    assert.equal(peekPreviousRoute(stack, "/compile"), "/plan?tab=review");
    const back1 = popPreviousRoute(stack, "/compile");
    assert.equal(back1.target, "/plan?tab=review");
    // 当调用方仅传入基础路径 /plan 时，应自动跳过栈顶的 /plan?tab=review 回到 /dashboard
    assert.equal(peekPreviousRoute(back1.nextStack, "/plan"), "/dashboard");
    const back2 = popPreviousRoute(back1.nextStack, "/plan");
    assert.equal(back2.target, "/dashboard");
    assert.notEqual(back2.target, "/buddy");
  });

  it("promotes /dashboard before jumping out of /buddy via PlanetDockOrb", () => {
    let stack = pushNavHistory([], "/buddy");
    stack = pushDockJumpFrom(stack, "/buddy");
    stack = pushNavHistory(stack, "/compile");
    assert.deepEqual(stack, ["/buddy", "/dashboard", "/compile"]);
    const back = popPreviousRoute(stack, "/compile");
    assert.equal(back.target, "/dashboard");
  });

  it("still resolves multi-hop back correctly across real feature pages", () => {
    let stack: string[] = [];
    for (const route of ["/buddy", "/galaxy", "/dashboard", "/graph", "/studio"]) {
      stack = pushNavHistory(stack, route);
    }
    assert.deepEqual(stack, ["/buddy", "/galaxy", "/dashboard", "/graph", "/studio"]);

    const s1 = popPreviousRoute(stack, "/studio");
    assert.equal(s1.target, "/graph");
    const s2 = popPreviousRoute(s1.nextStack, "/graph");
    assert.equal(s2.target, "/dashboard");
    const s3 = popPreviousRoute(s2.nextStack, "/dashboard");
    assert.equal(s3.target, "/galaxy");
    const s4 = popPreviousRoute(s3.nextStack, "/galaxy");
    assert.equal(s4.target, "/buddy");
  });
});
