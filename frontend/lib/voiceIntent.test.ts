import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV_TARGETS, WAKE_REPLIES, cleanForSpeech, matchWake, normalize, parseCommand, pickWakeReply } from "./voiceIntent.ts";

test("normalize 去掉空白和标点并转小写", () => {
  assert.equal(normalize(" 你好， 小析！ "), "你好小析");
  assert.equal(normalize("Hello, 小析"), "hello小析");
});

test("三种官方唤醒说法都能唤醒", () => {
  for (const phrase of ["你好小析", "你好知析", "小析小析"]) {
    assert.equal(matchWake(phrase).matched, true, phrase);
  }
});

test("带标点、空格、问候变体仍能唤醒", () => {
  for (const phrase of ["你好，小析！", "你好 知析", "您好小析", "嗨小析", "哈喽知析", "小析，小析", "Hello 小析"]) {
    assert.equal(matchWake(phrase).matched, true, phrase);
  }
});

test("同音字误识别也能唤醒", () => {
  for (const phrase of ["你好小溪", "你好小希", "你好之析", "你好知夕", "小溪小溪", "小西小西", "你好知悉"]) {
    assert.equal(matchWake(phrase).matched, true, phrase);
  }
});

test("普通句子和不完整唤醒词不会误触发", () => {
  for (const phrase of ["小析", "知析", "你好", "今天天气不错", "你好吗", "打开知识树", "小溪流水", "我想知道怎么学习", ""]) {
    assert.equal(matchWake(phrase).matched, false, phrase);
  }
});

test("rest 返回唤醒词之后的内容", () => {
  assert.equal(matchWake("你好小析打开知识树").rest, "打开知识树");
  assert.equal(matchWake("小析小析，搜索递归").rest, "搜索递归");
  assert.equal(matchWake("你好知析").rest, "");
});

test("唤醒词前有其他内容也能识别", () => {
  const m = matchWake("那个，你好小析，帮我看看复习");
  assert.equal(m.matched, true);
  assert.equal(m.rest, "帮我看看复习");
});

test("pickWakeReply 只返回预设回复，边界值安全", () => {
  assert.equal(pickWakeReply(() => 0), WAKE_REPLIES[0]);
  assert.equal(pickWakeReply(() => 0.999999), WAKE_REPLIES[WAKE_REPLIES.length - 1]);
  assert.equal(pickWakeReply(() => 1), WAKE_REPLIES[WAKE_REPLIES.length - 1]);
  for (let i = 0; i < 50; i++) assert.ok(WAKE_REPLIES.includes(pickWakeReply()));
});

test("打开页面指令：各页面与说法变体", () => {
  const cases: Array<[string, string]> = [
    ["打开知识树", "/graph"],
    ["打开知识图谱", "/graph"],
    ["请打开工作台", "/compile"],
    ["打开视频编译", "/compile"],
    ["进入复习页面", "/plan"],
    ["去学习路径", "/plan"],
    ["帮我打开一下知识对战", "/quiz"],
    ["打开知识自测", "/quiz"],
    ["打开收藏整理中心", "/library"],
    ["切换到记忆", "/library"],
    ["回到黑底小析", "/buddy"],
    ["打开智能体", "/qa"],
    ["打开搜索", "/qa"],
    ["打开主动伴学", "/proactive"],
    ["前往鸿蒙全场景", "/harmony"],
    ["打开智创工坊", "/studio"],
    ["去心理树洞", "/sanctuary"],
    ["打开学习气象", "/weather"],
    ["打开知识花园", "/garden"],
  ];
  for (const [phrase, href] of cases) {
    const c = parseCommand(phrase);
    assert.equal(c.kind, "navigate", phrase);
    if (c.kind === "navigate") assert.equal(c.href, href, phrase);
  }
});

test("NAV_TARGETS 路径唯一且别名不为空", () => {
  assert.equal(new Set(NAV_TARGETS.map((t) => t.href)).size, NAV_TARGETS.length);
  for (const t of NAV_TARGETS) assert.ok(t.aliases.length > 0, t.href);
});

test("搜索指令：带关键词搜索，单独说搜索则打开搜索页", () => {
  const a = parseCommand("搜索递归");
  assert.deepEqual(a, { kind: "search", query: "递归" });
  const b = parseCommand("帮我搜一下 二叉树遍历");
  assert.deepEqual(b, { kind: "search", query: "二叉树遍历" });
  const c = parseCommand("搜索");
  assert.deepEqual(c, { kind: "navigate", href: "/qa", label: "知识检索与问答" });
});

test("查询待复习数量", () => {
  for (const phrase of ["今天要复习几个知识点", "我有多少待复习的内容", "今天需要复习哪些", "还有几个要复习"]) {
    assert.deepEqual(parseCommand(phrase), { kind: "due" }, phrase);
  }
});

test("其余内容当作提问，保留原句", () => {
  const c = parseCommand("什么是递归，它和循环有什么区别？");
  assert.deepEqual(c, { kind: "ask", question: "什么是递归，它和循环有什么区别？" });
  assert.equal(parseCommand("复习一下递归").kind, "ask");
  assert.equal(parseCommand("去吃饭了").kind, "ask");
});

test("没听清：太短或语气词不当作指令", () => {
  for (const phrase of ["", "嗯", "啊啊", "哦哦哦", " ， "]) {
    assert.deepEqual(parseCommand(phrase), { kind: "none" }, JSON.stringify(phrase));
  }
});

test("cleanForSpeech 去掉 Markdown 与引用角标", () => {
  const md = "## 递归\n递归是**函数调用自身**的方法[1]，见 [文档](https://a.com/x)。\n- 终止条件\n- 递归步骤\n```py\nprint(1)\n```\n网址 https://b.com 更多";
  const out = cleanForSpeech(md);
  assert.ok(!/[#*`\[\]]|https?:|print/.test(out), out);
  assert.ok(out.includes("递归是函数调用自身的方法"), out);
  assert.ok(out.includes("终止条件") && out.includes("递归步骤"), out);
});

test("cleanForSpeech 过长时在句末截断", () => {
  const long = "这是一个比较完整的句子，用来测试截断逻辑是否合理。".repeat(20);
  const out = cleanForSpeech(long, 80);
  assert.ok(out.length <= 80, String(out.length));
  assert.ok(out.endsWith("。"), out);
  assert.equal(cleanForSpeech("很短的回答。"), "很短的回答。");
  assert.equal(cleanForSpeech("```\ncode only\n```"), "");
});

test("支持直接打开 4 大功能星球与精准子区块（如开始复习）", () => {
  assert.deepEqual(parseCommand("打开知识探索星"), {
    kind: "open_planet",
    zoneId: "knowledge",
    label: "知识探索星",
  });
  assert.deepEqual(parseCommand("帮我展开高效创作星"), {
    kind: "open_planet",
    zoneId: "studio",
    label: "高效创作星",
  });
  assert.deepEqual(parseCommand("开始复习"), {
    kind: "navigate",
    href: "/plan?tab=review",
    label: "间隔重复复习",
  });
  assert.deepEqual(parseCommand("打开复习区块"), {
    kind: "navigate",
    href: "/plan?tab=review",
    label: "间隔重复复习",
  });
  assert.deepEqual(parseCommand("打开文献精读"), {
    kind: "navigate",
    href: "/studio?tab=literature",
    label: "文献精读",
  });
  assert.equal(parseCommand("今天天气和我的学习状况怎么样").kind, "ask");
});

test("支持全站跨页自动执行指令、返回上一页与静音控制", () => {
  assert.deepEqual(parseCommand("返回上一页"), { kind: "back" });
  assert.deepEqual(parseCommand("帮我静音"), { kind: "mute", muted: true });
  assert.deepEqual(parseCommand("取消静音"), { kind: "mute", muted: false });

  const ppt = parseCommand("帮我生成关于机器学习的PPT");
  assert.equal(ppt.kind, "action");
  if (ppt.kind === "action") {
    assert.equal(ppt.targetPath, "/studio");
    assert.equal(ppt.action, "generate_ppt");
    assert.equal(ppt.payload?.topic, "机器学习");
  }

  const c2d = parseCommand("画一个sin(x)函数图");
  assert.equal(c2d.kind, "action");
  if (c2d.kind === "action") {
    assert.equal(c2d.targetPath, "/studio");
    assert.equal(c2d.action, "chart_func2d");
    assert.equal(c2d.payload?.expr, "sin(x)");
  }

  const c3d = parseCommand("帮我绘制3D曲面图");
  assert.equal(c3d.kind, "action");
  if (c3d.kind === "action") assert.equal(c3d.action, "chart_surface3d");

  const lit = parseCommand("载入示例文献");
  assert.equal(lit.kind, "action");
  if (lit.kind === "action") assert.equal(lit.action, "load_sample_literature");

  const poster = parseCommand("帮我生成一张未来校园的海报");
  assert.equal(poster.kind, "action");
  if (poster.kind === "action") {
    assert.equal(poster.action, "generate_poster");
    assert.equal(poster.payload?.prompt, "未来校园");
  }

  const g3d = parseCommand("打开3D知识图谱");
  assert.equal(g3d.kind, "action");
  if (g3d.kind === "action") {
    assert.equal(g3d.targetPath, "/graph");
    assert.equal(g3d.action, "view_3d");
  }

  const water = parseCommand("去花园浇水");
  assert.equal(water.kind, "action");
  if (water.kind === "action") {
    assert.equal(water.targetPath, "/garden");
    assert.equal(water.action, "water");
  }

  const weather = parseCommand("查一下上海天气");
  assert.equal(weather.kind, "action");
  if (weather.kind === "action") {
    assert.equal(weather.targetPath, "/weather");
    assert.equal(weather.action, "set_city");
    assert.equal(weather.payload?.city, "上海");
  }

  const pipe = parseCommand("运行Agent编排管线");
  assert.equal(pipe.kind, "action");
  if (pipe.kind === "action") {
    assert.equal(pipe.targetPath, "/agent-pipeline");
    assert.equal(pipe.action, "run_pipeline");
  }

  const pair = parseCommand("生成鸿蒙配对码");
  assert.equal(pair.kind, "action");
  if (pair.kind === "action") {
    assert.equal(pair.targetPath, "/harmony");
    assert.equal(pair.action, "create_pair");
  }

  const qa = parseCommand("在知识库问什么是注意力机制");
  assert.equal(qa.kind, "action");
  if (qa.kind === "action") {
    assert.equal(qa.targetPath, "/qa");
    assert.equal(qa.action, "qa_ask");
  }

  const plan = parseCommand("规划线性代数的学习路径");
  assert.equal(plan.kind, "action");
  if (plan.kind === "action") {
    assert.equal(plan.targetPath, "/plan");
    assert.equal(plan.action, "generate_path");
    assert.equal(plan.payload?.target, "线性代数");
  }

  const beauty = parseCommand("推荐今日穿搭");
  assert.equal(beauty.kind, "action");
  if (beauty.kind === "action") {
    assert.equal(beauty.targetPath, "/beauty");
    assert.equal(beauty.action, "smart_recommend");
  }
});
