import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compileMathExpr } from "./mathExpr.ts";

describe("compileMathExpr", () => {
  it("evaluates polynomial and implicit multiplication", () => {
    const fn = compileMathExpr("2x^2 - 3*x + 1");
    assert.equal(fn(0), 1);
    assert.equal(fn(2), 3);
    assert.equal(fn(-1), 6);
  });

  it("evaluates trigonometric and exponential functions with constants", () => {
    const fn = compileMathExpr("sin(pi/2) + cos(0) + exp(0)");
    assert.ok(Math.abs(fn(0) - 3) < 1e-9);
  });

  it("evaluates 3D surface expressions z = f(x, y)", () => {
    const fn = compileMathExpr("z = sin(x) * cos(y) + 0.5*y");
    const val = fn(Math.PI / 2, 0);
    assert.ok(Math.abs(val - 1) < 1e-9);
  });

  it("throws clean error on invalid identifier or unmatched paren", () => {
    assert.throws(() => compileMathExpr("unknown_var + 1"), /未知变量/);
    assert.throws(() => compileMathExpr("sin(x"), /缺少右括号/);
  });
});
