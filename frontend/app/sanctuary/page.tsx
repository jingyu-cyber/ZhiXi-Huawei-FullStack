"use client";

import { useEffect, useRef, useState } from "react";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { useBuddy } from "@/components/BuddyProvider";
import { agentApi } from "@/lib/api";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

interface MoodEntry {
  id: string;
  mood: string;
  text: string;
  createdAt: string;
}

type AmbientSoundId = "off" | "rain" | "breeze" | "meditate";

const MOODS = [
  { label: "开心", color: "#f59e0b" },
  { label: "平静", color: "#06b6d4" },
  { label: "专注", color: "#10b981" },
  { label: "疲惫", color: "#64748b" },
  { label: "焦虑", color: "#8b5cf6" },
  { label: "低落", color: "#3b82f6" },
];

const MOOD_HINTS: Record<string, string> = {
  开心: "状态很棒，可以把这份轻快灵感记录下来或开启一段高效复习。",
  平静: "心绪平稳柔和，适合做知识梳理、阅读卡片或 15 分钟温和推进。",
  专注: "专注力在线，把握当下的心流窗口去攻克一个核心难点吧。",
  疲惫: "辛苦啦，允许自己先喝口水休息一下，写几句随笔或做 1 轮 4-7-8 深呼吸。",
  焦虑: "不必一口气解决全部问题，点右侧小析帮你拆成 10 分钟零压力小步。",
  低落: "我一直在这里陪你，哪怕今天只回顾 1 个小概念也很值得肯定。",
};

const BREATH_PHASES = [
  { label: "吸气", hint: "用鼻腔缓慢吸满气息", sec: 4, scale: 1.24 },
  { label: "屏息", hint: "保持肩颈放松，轻稳停住", sec: 7, scale: 1.24 },
  { label: "慢呼气", hint: "像吹蜡烛一样匀长吐出", sec: 8, scale: 0.9 },
] as const;

const STARTER_PROMPTS = [
  "学到一个难点总卡壳，怎样调整心态？",
  "帮我拆解一个零压力的 10 分钟微行动",
  "刚刷完一节硬核课程，夸夸我或给我点鼓励",
];

const SOUNDSCAPES: Array<{ id: AmbientSoundId; label: string }> = [
  { id: "off", label: "静音" },
  { id: "rain", label: "林间细雨" },
  { id: "breeze", label: "暖阳微风" },
  { id: "meditate", label: "静谧泛音" },
];

export default function SanctuaryPage() {
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [mood, setMood] = useState("平静");
  const [note, setNote] = useState("");
  const [entries, setEntries] = useState<MoodEntry[]>([]);

  const [chatMsg, setChatMsg] = useState("");
  const [chatHistory, setChatHistory] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const [sending, setSending] = useState(false);

  const [breathOn, setBreathOn] = useState(false);
  const [breathImmersive, setBreathImmersive] = useState(false);
  const [breathStep, setBreathStep] = useState(0);
  const [breathRemain, setBreathRemain] = useState<number>(BREATH_PHASES[0].sec);
  const [breathCycles, setBreathCycles] = useState(0);

  const [ambient, setAmbient] = useState<AmbientSoundId>("off");
  const [volume, setVolume] = useState(0.35);
  const volumeRef = useRef(volume);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const oscListRef = useRef<AudioNode[]>([]);

  const journalKey = `zhixi_mood_journal_${sessionId || "guest"}`;
  const chatKey = `zhixi_sanctuary_chat_${sessionId || "guest"}`;

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const raw = localStorage.getItem(journalKey);
        setEntries(raw ? (JSON.parse(raw) as MoodEntry[]) : []);
      } catch {
        setEntries([]);
      }
      try {
        const rawChat = localStorage.getItem(chatKey);
        setChatHistory(rawChat ? (JSON.parse(rawChat) as Array<{ role: "user" | "assistant"; text: string }>) : []);
      } catch {
        setChatHistory([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [journalKey, chatKey]);

  // 1 秒步进的真实 4-7-8 倒计时
  useEffect(() => {
    if (!breathOn) return;
    const t = setInterval(() => {
      setBreathRemain((prev) => {
        if (prev > 1) return prev - 1;
        const nextStep = (breathStep + 1) % BREATH_PHASES.length;
        if (nextStep === 0) setBreathCycles((c) => c + 1);
        setBreathStep(nextStep);
        return BREATH_PHASES[nextStep].sec;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [breathOn, breathStep]);

  // 纯 Web Audio API 环境白噪音 / 静谧泛音合成
  const stopAudioNodes = () => {
    for (const node of oscListRef.current) {
      try {
        if ("stop" in node && typeof (node as AudioScheduledSourceNode).stop === "function") {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore
      }
    }
    oscListRef.current = [];
  };

  useEffect(() => {
    if (ambient === "off") {
      stopAudioNodes();
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") void ctx.resume();

      stopAudioNodes();
      const master = ctx.createGain();
      master.gain.value = volumeRef.current * 0.25;
      master.connect(ctx.destination);
      gainRef.current = master;

      if (ambient === "rain" || ambient === "breeze") {
        const len = ctx.sampleRate * 2;
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < len; i += 1) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.04 * white) / 1.04;
          data[i] = lastOut * 2.5;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = ambient === "rain" ? "lowpass" : "bandpass";
        filter.frequency.value = ambient === "rain" ? 720 : 420;
        filter.Q.value = ambient === "rain" ? 0.6 : 1.1;

        src.connect(filter);
        filter.connect(master);
        src.start();
        oscListRef.current = [src, filter, master];
      } else {
        // 静谧泛音：柔和五度和谐泛音和弦
        const freqs = [220, 329.63, 440];
        const nodes: AudioNode[] = [master];
        for (const f of freqs) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = f;
          g.gain.value = 0.08;
          osc.connect(g);
          g.connect(master);
          osc.start();
          nodes.push(osc, g);
        }
        oscListRef.current = nodes;
      }
    } catch {
      // ignore audio init restrictions
    }
    return () => {
      stopAudioNodes();
    };
  }, [ambient]);

  useEffect(() => {
    volumeRef.current = volume;
    if (gainRef.current) {
      gainRef.current.gain.value = volume * 0.25;
    }
  }, [volume]);

  useEffect(() => {
    return () => {
      stopAudioNodes();
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const saveEntries = (next: MoodEntry[]) => {
    setEntries(next);
    try {
      localStorage.setItem(journalKey, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const persistChat = (next: Array<{ role: "user" | "assistant"; text: string }>) => {
    setChatHistory(next);
    try {
      localStorage.setItem(chatKey, JSON.stringify(next.slice(-30)));
    } catch {
      // ignore
    }
  };

  const sendCompanionChat = async (overrideMsg?: string) => {
    const clean = (overrideMsg ?? chatMsg).trim();
    if (!clean || !sessionId || sending) return;
    if (!overrideMsg) setChatMsg("");
    const nextWithUser = [...chatHistory, { role: "user" as const, text: clean }];
    persistChat(nextWithUser);
    setSending(true);
    try {
      const prompt = `我现在的心情是「${mood}」，我想对你说：${clean}。\n请你作为温柔耐心的学习陪伴伙伴「小析」，先共情回应我的情绪，再给出一条轻松可行的小建议。`;
      const res = await agentApi.ask(prompt, sessionId, { saveHistory: false });
      persistChat([
        ...nextWithUser,
        { role: "assistant", text: res.answer || "我在呢，慢慢来，不用着急。" },
      ]);
      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        emotion: "comfort",
        speech_text: "无论进度快慢，休息好了我们再继续。",
      });
    } catch {
      persistChat([
        ...nextWithUser,
        { role: "assistant", text: "我在呢，先把手头的事放缓一点，做一轮深呼吸吧。" },
      ]);
    } finally {
      setSending(false);
    }
  };

  useAgentCommand("/sanctuary", (cmd) => {
    const msg = (cmd.payload?.message || cmd.payload?.q || "").trim();
    if (msg) {
      void sendCompanionChat(msg);
    }
  });

  const addJournal = (withAiReply: boolean) => {
    const clean = note.trim();
    if (!clean) return;
    const item: MoodEntry = {
      id: String(Date.now()),
      mood,
      text: clean,
      createdAt: new Date().toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }),
    };
    saveEntries([item, ...entries].slice(0, 30));
    setNote("");
    dispatchBuddyEvent({
      event: "FOCUS_TICK",
      emotion: mood === "开心" || mood === "专注" ? "happy" : "comfort",
      speech_text: "记下来就好啦，我会一直陪你稳步前行。",
    });
    if (withAiReply) {
      void sendCompanionChat(`我刚在树洞记录了一条「${mood}」随笔：${clean}`);
    }
  };

  const toggleBreath = () => {
    if (breathOn) {
      setBreathOn(false);
      return;
    }
    setBreathStep(0);
    setBreathRemain(BREATH_PHASES[0].sec);
    setBreathOn(true);
  };

  const curBreath = BREATH_PHASES[breathStep];

  return (
    <FeatureShell title="情绪树洞" subtitle="心情随笔 · 4-7-8 沉浸呼吸 · 白噪音音轨 · 小析暖心陪伴">
      <div className="lx-page">
        <div className="lx-sound-bar">
          <span className="lx-card-tag">专注声景</span>
          {SOUNDSCAPES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`lx-chip ${ambient === s.id ? "is-active" : ""}`}
              onClick={() => setAmbient(s.id)}
            >
              {s.label}
            </button>
          ))}
          <span className="lx-muted-note" style={{ marginLeft: "auto" }}>
            {ambient === "off"
              ? "当前静音"
              : `♪ 播放中：${SOUNDSCAPES.find((s) => s.id === ambient)?.label} · ${Math.round(volume * 100)}%`}
          </span>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)" }}>
            音量
            <input
              type="range"
              min="0.05"
              max="1"
              step="0.05"
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="lx-studio-grid">
          <section className="lx-card lx-studio-panel">
            <h3>此刻的心情状态</h3>
            <div className="lx-pill-group">
              {MOODS.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  className={`lx-chip ${mood === m.label ? "is-active" : ""}`}
                  style={{ borderColor: mood === m.label ? m.color : undefined }}
                  onClick={() => setMood(m.label)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="lx-muted-note" style={{ margin: "2px 0 10px" }}>
              当前心情：{mood} — {MOOD_HINTS[mood] || MOOD_HINTS["平静"]}
            </p>

            <textarea
              className="lx-textarea"
              rows={4}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="写下今天的学习感受、困惑或微小的进步..."
            />
            <div className="lx-btn-row">
              <button type="button" className="btn btn-primary" disabled={!note.trim() || sending} onClick={() => addJournal(true)}>
                存入并请小析回应
              </button>
              <button type="button" className="lx-chip" disabled={!note.trim()} onClick={() => addJournal(false)}>
                仅存入树洞
              </button>
            </div>

            <div className="lx-breath-card">
              <div className="lx-chain-head" style={{ width: "100%" }}>
                <strong>4-7-8 专注呼吸引导</strong>
                <span className="lx-muted-note">已完成 {breathCycles} 轮</span>
              </div>
              <div
                className="lx-breath-ring"
                style={{
                  transform: `scale(${breathOn ? curBreath.scale : 1})`,
                  transitionDuration: `${breathOn ? curBreath.sec : 0.6}s`,
                }}
              >
                <strong>{breathOn ? `${breathRemain}s` : "静心"}</strong>
                <small>{breathOn ? curBreath.label : "准备就绪"}</small>
              </div>
              <p className="lx-muted-note" style={{ margin: 0 }}>
                {breathOn ? `${curBreath.label} · ${curBreath.hint}` : "用 19 秒 4-7-8 呼吸节律平复学习焦虑"}
              </p>
              <div className="lx-btn-row">
                <button type="button" className="lx-chip is-active" onClick={toggleBreath}>
                  {breathOn ? "暂停呼吸" : "开始呼吸"}
                </button>
                <button
                  type="button"
                  className="lx-chip"
                  onClick={() => {
                    if (!breathOn) toggleBreath();
                    setBreathImmersive(true);
                  }}
                >
                  全屏沉浸模式
                </button>
              </div>
            </div>

            {entries.length > 0 && (
              <div className="lx-journal-list">
                <h4>情绪轨迹（{entries.length}）</h4>
                {entries.slice(0, 6).map((e) => (
                  <div key={e.id} className="lx-journal-item">
                    <div>
                      <span className="lx-card-tag">{e.mood}</span>
                      <small>{e.createdAt}</small>
                      <button
                        type="button"
                        className="lx-del-btn"
                        aria-label="删除记录"
                        onClick={() => saveEntries(entries.filter((x) => x.id !== e.id))}
                      >
                        ✕
                      </button>
                    </div>
                    <p>{e.text}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lx-card lx-studio-preview">
            <div className="lx-chain-head">
              <h3>陪伴伙伴 · 小析暖心对话</h3>
              {chatHistory.length > 0 && (
                <button type="button" className="lx-del-btn" onClick={() => persistChat([])}>
                  清空对话
                </button>
              )}
            </div>

            <div className="lx-prompt-chips">
              {STARTER_PROMPTS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className="lx-chip"
                  disabled={sending}
                  onClick={() => void sendCompanionChat(sp)}
                >
                  {sp}
                </button>
              ))}
            </div>

            <div className="lx-chat-log">
              {chatHistory.length === 0 ? (
                <div className="lx-empty">
                  无论刚啃完一节硬核课程还是有点疲惫，点上方话题或直接和「小析」聊聊（对话将自动保存）。
                </div>
              ) : (
                chatHistory.map((m, i) => (
                  <div
                    key={i}
                    className={`lx-chat-msg ${m.role === "user" ? "is-user" : "is-ai"}`}
                    style={{ whiteSpace: m.role === "assistant" ? "normal" : "pre-wrap" }}
                  >
                    {m.role === "assistant" ? <RichMarkdown content={m.text} /> : m.text}
                  </div>
                ))
              )}
            </div>
            <div className="lx-input-row lx-sanctuary-chat-bar">
              <input
                type="text"
                value={chatMsg}
                onChange={(e) => setChatMsg(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void sendCompanionChat()}
                placeholder="跟小析说说现在的想法..."
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={sending || !chatMsg.trim()}
                onClick={() => void sendCompanionChat()}
              >
                {sending ? "回复中…" : "倾诉"}
              </button>
            </div>
          </section>
        </div>
      </div>

      {breathImmersive && (
        <div className="lx-breath-modal" role="dialog" aria-modal="true" aria-label="4-7-8 全屏呼吸引导">
          <div style={{ textAlign: "center" }}>
            <h2 style={{ margin: "0 0 6px" }}>4-7-8 沉浸式呼吸放松</h2>
            <p style={{ margin: 0, color: "#94a3b8", fontSize: 14 }}>已完成 {breathCycles} 轮 · {curBreath.hint}</p>
          </div>
          <div
            className="lx-breath-ring"
            style={{
              transform: `scale(${breathOn ? curBreath.scale : 1})`,
              transitionDuration: `${breathOn ? curBreath.sec : 0.6}s`,
            }}
          >
            <strong>{breathOn ? `${breathRemain}s` : "静"}</strong>
            <small>{breathOn ? curBreath.label : "已暂停"}</small>
          </div>
          <div className="lx-btn-row">
            <button type="button" className="btn btn-primary" onClick={toggleBreath}>
              {breathOn ? "暂停节拍" : "继续呼吸"}
            </button>
            <button type="button" className="lx-chip" onClick={() => setBreathImmersive(false)}>
              退出沉浸
            </button>
          </div>
        </div>
      )}
    </FeatureShell>
  );
}
