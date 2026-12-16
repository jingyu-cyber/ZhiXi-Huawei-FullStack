/**
 * 安全的数学函数表达式求值器（纯递归下降解析，零 eval / Function 构造）
 * 支持变量 x、y，常量 pi、e，运算符 + - * / ^，以及常用初等函数。
 */

type Token =
  | { type: "num"; value: number }
  | { type: "id"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(a),
  acos: (a) => Math.acos(a),
  atan: (a) => Math.atan(a),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  exp: (a) => Math.exp(a),
  ln: (a) => Math.log(a),
  log: (a, base) => (base !== undefined ? Math.log(a) / Math.log(base) : Math.log(a)),
  log10: (a) => Math.log10(a),
  log2: (a) => Math.log2(a),
  sqrt: (a) => Math.sqrt(a),
  abs: (a) => Math.abs(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  round: (a) => Math.round(a),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
};

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < n && expr[i + 1] >= "0" && expr[i + 1] <= "9")) {
      let j = i;
      while (j < n && ((expr[j] >= "0" && expr[j] <= "9") || expr[j] === ".")) j++;
      if (j < n && (expr[j] === "e" || expr[j] === "E")) {
        j++;
        if (j < n && (expr[j] === "+" || expr[j] === "-")) j++;
        while (j < n && expr[j] >= "0" && expr[j] <= "9") j++;
      }
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) throw new Error(`无效数字：${expr.slice(i, j)}`);
      tokens.push({ type: "num", value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_]/.test(expr[j])) j++;
      tokens.push({ type: "id", value: expr.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i++;
      continue;
    }
    throw new Error(`无法识别的字符「${ch}」`);
  }

  // 支持常见数学隐式乘法，如 2x、2(x+1)、(x)(y)、2sin(x)
  const out: Token[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const cur = tokens[k];
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const prevVal = prev.type === "num" || prev.type === "rparen" || (prev.type === "id" && cur.type !== "lparen");
      const curStart = cur.type === "id" || cur.type === "lparen" || cur.type === "num";
      if (prevVal && curStart && !(prev.type === "id" && cur.type === "lparen")) {
        out.push({ type: "op", value: "*" });
      }
    }
    out.push(cur);
  }
  return out;
}

type EvalNode = (x: number, y: number) => number;

export function compileMathExpr(raw: string): (x: number, y?: number) => number {
  const trimmed = (raw || "").trim().replace(/^y\s*=\s*/i, "").replace(/^z\s*=\s*/i, "").replace(/\*\*/g, "^");
  if (!trimmed) throw new Error("请输入数学函数表达式，例如 sin(x) 或 x^2 - 1");

  const tokens = tokenize(trimmed);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): EvalNode {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      const prev = left;
      left = op === "+" ? (x, y) => prev(x, y) + right(x, y) : (x, y) => prev(x, y) - right(x, y);
    }
    return left;
  }

  function parseTerm(): EvalNode {
    let left = parseUnary();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parseUnary();
      const prev = left;
      left = op === "*" ? (x, y) => prev(x, y) * right(x, y) : (x, y) => prev(x, y) / right(x, y);
    }
    return left;
  }

  function parseUnary(): EvalNode {
    if (peek()?.type === "op" && ((peek() as { value: string }).value === "-" || (peek() as { value: string }).value === "+")) {
      const op = (consume() as { value: string }).value;
      const inner = parseUnary();
      return op === "-" ? (x, y) => -inner(x, y) : inner;
    }
    return parsePower();
  }

  function parsePower(): EvalNode {
    const base = parsePrimary();
    if (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
      consume();
      const exp = parseUnary();
      return (x, y) => Math.pow(base(x, y), exp(x, y));
    }
    return base;
  }

  function parsePrimary(): EvalNode {
    const tok = peek();
    if (!tok) throw new Error("表达式不完整");
    if (tok.type === "num") {
      consume();
      return () => tok.value;
    }
    if (tok.type === "lparen") {
      consume();
      const inner = parseExpr();
      if (peek()?.type !== "rparen") throw new Error("括号未闭合");
      consume();
      return inner;
    }
    if (tok.type === "id") {
      consume();
      const name = tok.value;
      if (peek()?.type === "lparen") {
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`不支持的函数名：${name}`);
        consume(); // (
        const args: EvalNode[] = [];
        if (peek()?.type !== "rparen") {
          args.push(parseExpr());
          while (peek()?.type === "comma") {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.type !== "rparen") throw new Error(`函数 ${name}(...) 缺少右括号`);
        consume();
        return (x, y) => fn(...args.map((a) => a(x, y)));
      }
      if (name === "x") return (x) => x;
      if (name === "y") return (_x, y) => y;
      if (name in CONSTANTS) {
        const c = CONSTANTS[name];
        return () => c;
      }
      throw new Error(`未知变量或常量「${name}」（支持 x、y、pi、e）`);
    }
    throw new Error("表达式语法错误");
  }

  const root = parseExpr();
  if (pos < tokens.length) throw new Error("表达式尾部存在多余符号");

  return (x: number, y = 0) => {
    const v = root(x, y);
    return Number.isFinite(v) ? v : Number.NaN;
  };
}
