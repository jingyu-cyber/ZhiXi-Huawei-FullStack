import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReadableMath, latexToUnicode } from "./mathRender.ts";

test("latexToUnicode 将常见反向传播 LaTeX 转为清晰可读公式", () => {
  const forward = latexToUnicode(String.raw`z^{(l)} = W^{(l)} a^{(l-1)} + b^{(l)}, \quad a^{(l)} = \sigma(z^{(l)})`);
  assert.ok(forward.includes("z^(l) = W^(l) a^(l-1) + b^(l)"));
  assert.ok(forward.includes("σ(z^(l))"));
  assert.ok(!forward.includes("\\quad"));

  const delta = latexToUnicode(String.raw`\delta^{(l)} = \frac{\partial L}{\partial z^{(l)}}`);
  assert.equal(delta, "δ^(l) = ∂L / ∂z^(l)");

  const grad = latexToUnicode(String.raw`\frac{\partial L}{\partial W^{(l)}} = \delta^{(l)} \left(a^{(l-1)}\right)^T`);
  assert.equal(grad, "∂L / ∂W^(l) = δ^(l) (a^(l-1))^T");
});

test("formatReadableMath 渲染块级与行内公式，同时保护代码块与货币金额", () => {
  const input = [
    "预测值 $\\hat{y}$ 与损失 $L(\\hat{y}, y)$，价格为 $100 到 $200。",
    "",
    "$$\\delta^{(L)} = \\nabla_{a^{(L)}} L \\odot \\sigma'(z^{(L)})$$",
    "",
    "```latex",
    "$$\\frac{\\partial L}{\\partial W}$$",
    "```",
  ].join("\n");

  const out = formatReadableMath(input);
  assert.ok(out.includes("`ŷ`"));
  assert.ok(out.includes("`L(ŷ, y)`"));
  assert.ok(out.includes("$100 到 $200"));
  assert.ok(out.includes("> **δ^(L) = ∇_(a^(L)) L ⊙ σ'(z^(L))**"), out);
  // 代码块中的原始 LaTeX 不应被改写
  assert.ok(out.includes("$$\\frac{\\partial L}{\\partial W}$$"));
});
