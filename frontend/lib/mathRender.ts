/**
 * 将 Markdown 中常见 LaTeX 数学公式（$$...$$、\[...\]、$...$、\(...\)）
 * 无依赖转为清晰易读的 Unicode 数学排版，避免页面直接裸露 $$ / \frac / \partial 源码。
 * 严格跳过围栏代码块、行内代码及货币数字（如 $100）。
 */

const GREEK_AND_SYMBOLS: Array<[RegExp, string]> = [
  [/\\partial(?![A-Za-z])/g, "∂"],
  [/\\nabla(?![A-Za-z])/g, "∇"],
  [/\\odot(?![A-Za-z])/g, "⊙"],
  [/\\otimes(?![A-Za-z])/g, "⊗"],
  [/\\oplus(?![A-Za-z])/g, "⊕"],
  [/\\times(?![A-Za-z])/g, "×"],
  [/\\cdot(?![A-Za-z])/g, "·"],
  [/\\pm(?![A-Za-z])/g, "±"],
  [/\\mp(?![A-Za-z])/g, "∓"],
  [/\\div(?![A-Za-z])/g, "÷"],
  [/\\sum(?![A-Za-z])/g, "∑"],
  [/\\prod(?![A-Za-z])/g, "∏"],
  [/\\int(?![A-Za-z])/g, "∫"],
  [/\\infty(?![A-Za-z])/g, "∞"],
  [/\\leq?(?![A-Za-z])/g, "≤"],
  [/\\geq?(?![A-Za-z])/g, "≥"],
  [/\\neq?(?![A-Za-z])/g, "≠"],
  [/\\approx(?![A-Za-z])/g, "≈"],
  [/\\equiv(?![A-Za-z])/g, "≡"],
  [/\\propto(?![A-Za-z])/g, "∝"],
  [/\\sim(?![A-Za-z])/g, "~"],
  [/\\Rightarrow(?![A-Za-z])/g, "⇒"],
  [/\\Leftrightarrow(?![A-Za-z])/g, "⇔"],
  [/\\rightarrow(?![A-Za-z])|\\to(?![A-Za-z])/g, "→"],
  [/\\leftarrow(?![A-Za-z])|\\gets(?![A-Za-z])/g, "←"],
  [/\\mapsto(?![A-Za-z])/g, "↦"],
  [/\\forall(?![A-Za-z])/g, "∀"],
  [/\\exists(?![A-Za-z])/g, "∃"],
  [/\\in(?![A-Za-z])/g, "∈"],
  [/\\notin(?![A-Za-z])/g, "∉"],
  [/\\subset(?![A-Za-z])/g, "⊂"],
  [/\\subseteq(?![A-Za-z])/g, "⊆"],
  [/\\cup(?![A-Za-z])/g, "∪"],
  [/\\cap(?![A-Za-z])/g, "∩"],
  [/\\ell(?![A-Za-z])/g, "ℓ"],
  [/\\alpha(?![A-Za-z])/g, "α"],
  [/\\beta(?![A-Za-z])/g, "β"],
  [/\\gamma(?![A-Za-z])/g, "γ"],
  [/\\delta(?![A-Za-z])/g, "δ"],
  [/\\varepsilon(?![A-Za-z])|\\epsilon(?![A-Za-z])/g, "ε"],
  [/\\zeta(?![A-Za-z])/g, "ζ"],
  [/\\eta(?![A-Za-z])/g, "η"],
  [/\\theta(?![A-Za-z])|\\vartheta(?![A-Za-z])/g, "θ"],
  [/\\iota(?![A-Za-z])/g, "ι"],
  [/\\kappa(?![A-Za-z])/g, "κ"],
  [/\\lambda(?![A-Za-z])/g, "λ"],
  [/\\mu(?![A-Za-z])/g, "μ"],
  [/\\nu(?![A-Za-z])/g, "ν"],
  [/\\xi(?![A-Za-z])/g, "ξ"],
  [/\\pi(?![A-Za-z])/g, "π"],
  [/\\rho(?![A-Za-z])/g, "ρ"],
  [/\\sigma(?![A-Za-z])|\\varsigma(?![A-Za-z])/g, "σ"],
  [/\\tau(?![A-Za-z])/g, "τ"],
  [/\\upsilon(?![A-Za-z])/g, "υ"],
  [/\\varphi(?![A-Za-z])|\\phi(?![A-Za-z])/g, "φ"],
  [/\\chi(?![A-Za-z])/g, "χ"],
  [/\\psi(?![A-Za-z])/g, "ψ"],
  [/\\omega(?![A-Za-z])/g, "ω"],
  [/\\Gamma(?![A-Za-z])/g, "Γ"],
  [/\\Delta(?![A-Za-z])/g, "Δ"],
  [/\\Theta(?![A-Za-z])/g, "Θ"],
  [/\\Lambda(?![A-Za-z])/g, "Λ"],
  [/\\Xi(?![A-Za-z])/g, "Ξ"],
  [/\\Pi(?![A-Za-z])/g, "Π"],
  [/\\Sigma(?![A-Za-z])/g, "Σ"],
  [/\\Phi(?![A-Za-z])/g, "Φ"],
  [/\\Psi(?![A-Za-z])/g, "Ψ"],
  [/\\Omega(?![A-Za-z])/g, "Ω"],
];

function readBracedGroup(src: string, openIdx: number): { content: string; nextIdx: number } | null {
  if (src[openIdx] !== "{") return null;
  let depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return { content: src.slice(openIdx + 1, i), nextIdx: i + 1 };
      }
    }
  }
  return null;
}

function replaceCommandWithTwoArgs(
  src: string,
  cmd: string,
  formatter: (a: string, b: string) => string
): string {
  let out = src;
  let guard = 0;
  while (guard < 20) {
    guard += 1;
    const idx = out.indexOf(cmd);
    if (idx < 0) break;
    let cursor = idx + cmd.length;
    while (cursor < out.length && out[cursor] === " ") cursor += 1;
    const g1 = readBracedGroup(out, cursor);
    if (!g1) break;
    let cursor2 = g1.nextIdx;
    while (cursor2 < out.length && out[cursor2] === " ") cursor2 += 1;
    const g2 = readBracedGroup(out, cursor2);
    if (!g2) break;
    const rep = formatter(g1.content, g2.content);
    out = out.slice(0, idx) + rep + out.slice(g2.nextIdx);
  }
  return out;
}

function replaceCommandWithOneArg(
  src: string,
  cmd: string,
  formatter: (arg: string) => string
): string {
  let out = src;
  let guard = 0;
  while (guard < 24) {
    guard += 1;
    const idx = out.indexOf(cmd);
    if (idx < 0) break;
    let cursor = idx + cmd.length;
    while (cursor < out.length && out[cursor] === " ") cursor += 1;
    const g = readBracedGroup(out, cursor);
    if (!g) break;
    out = out.slice(0, idx) + formatter(g.content) + out.slice(g.nextIdx);
  }
  return out;
}

export function latexToUnicode(rawExpr: string): string {
  let s = (rawExpr || "").trim();
  if (!s) return "";

  s = s.replace(/\\left\s*([(\[{|.]?)/g, "$1");
  s = s.replace(/\\right\s*([)\]}|.]?)/g, "$1");
  s = s.replace(/\\(?:displaystyle|textstyle|limits)\b/g, "");
  s = s.replace(/\\qquad\b/g, "    ").replace(/\\quad\b/g, "  ").replace(/\\[,;:!]/g, " ");

  s = replaceCommandWithOneArg(s, "\\hat", (a) => (a.trim() === "y" ? "ŷ" : `${a.trim()}̂`));
  s = replaceCommandWithOneArg(s, "\\bar", (a) => `${a.trim()}̄`);
  s = replaceCommandWithOneArg(s, "\\vec", (a) => `${a.trim()}⃗`);
  s = replaceCommandWithOneArg(s, "\\sqrt", (a) => `√(${a.trim()})`);
  for (const wrapper of ["\\text", "\\mathrm", "\\mathbf", "\\mathit", "\\boldsymbol", "\\operatorname"]) {
    s = replaceCommandWithOneArg(s, wrapper, (a) => a);
  }

  for (const [re, sym] of GREEK_AND_SYMBOLS) {
    s = s.replace(re, sym);
  }

  s = replaceCommandWithTwoArgs(s, "\\frac", (a, b) => {
    const cleanA = a.trim();
    const cleanB = b.trim();
    const lhs = /[+\-*/=]/.test(cleanA) ? `(${cleanA})` : cleanA;
    const rhs = /[+\-*/=]/.test(cleanB) ? `(${cleanB})` : cleanB;
    return `${lhs} / ${rhs}`;
  });
  s = replaceCommandWithTwoArgs(s, "\\dfrac", (a, b) => `(${a.trim()}) / (${b.trim()})`);

  // 简化上标/下标外层花括号：z^{(l)} -> z^(l), a_{i} -> a_i
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, inner: string) => {
    const t = inner.trim();
    if (/^\([^()]+\)$/.test(t) || /^[A-Za-z0-9'+-]+$/.test(t)) return `^${t}`;
    return `^(${t})`;
  });
  s = s.replace(/_\{([^{}]+)\}/g, (_m, inner: string) => {
    const t = inner.trim();
    if (/^\([^()]+\)$/.test(t) || /^[A-Za-z0-9,+-]+$/.test(t)) return `_${t}`;
    return `_(${t})`;
  });

  // 清理多余外层花括号与空白
  s = s.replace(/\{([^{}]{1,28})\}/g, "$1");
  s = s.replace(/([∂])\s+([A-Za-z])/g, "$1$2");
  s = s.replace(/[ \t]{2,}(?=[^ ])/g, "  ").trim();
  return s;
}

function transformMathInSegment(segment: string): string {
  if (!segment) return segment;
  let out = segment;

  // 1) 块级公式 $$...$$ 与 \[...\]
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const formatted = latexToUnicode(expr);
    if (!formatted) return "";
    return `\n\n> **${formatted}**\n\n`;
  });
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => {
    const formatted = latexToUnicode(expr);
    if (!formatted) return "";
    return `\n\n> **${formatted}**\n\n`;
  });

  // 2) 行内括号公式 \(...\)
  out = out.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => `\`${latexToUnicode(expr)}\``);

  // 3) 行内 $...$（避开货币 $100 或前后有空格）
  out = out.replace(/\$([^\n$]{1,120}?)\$/g, (full, expr: string) => {
    const trimmed = expr.trim();
    if (!trimmed) return full;
    // 若像货币数字（如 "$100" 后面又出现 "$200" 被误跨段匹配），仅当含字母/数学符号或不含中文句号逗号长文时转换
    if (/^\d+(?:[.,]\d+)?$/.test(trimmed)) return full;
    if (/^\s|\s$/.test(expr)) return full;
    const hasMathCue = /[\\^_{}=+\-*/<>α-ωΑ-Ω∂∇⊙∑∫≤≥≠≈→←]|^[A-Za-z][A-Za-z0-9'()]*$/.test(trimmed);
    if (!hasMathCue) return full;
    return `\`${latexToUnicode(trimmed)}\``;
  });

  return out.replace(/\n{3,}/g, "\n\n");
}

export function formatReadableMath(markdown: string): string {
  if (!markdown) return "";
  // 按围栏代码块 ```...``` 与行内代码 `...` 切分，代码区内不做公式替换
  const parts = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : transformMathInSegment(part)))
    .join("");
}
