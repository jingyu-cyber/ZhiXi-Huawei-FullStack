"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useBuddy } from "@/components/BuddyProvider";
import { encodeWav16kBase64, isMicSecureContext } from "@/lib/audioCapture";
import { useSpeechRecognition } from "@/lib/useSpeechRecognition";
import { speak } from "@/lib/speech";
import { cleanForSpeech, matchWake, parseCommand, pickWakeReply } from "@/lib/voiceIntent";
import { agentApi, getSessionId, huaweiApi, API_BASE_URL } from "@/lib/api";
import { dispatchAgentCommand } from "@/lib/agentCommandBus";
import { useAuthSession } from "@/lib/session";
import { collectClientContextAsync } from "@/lib/clientContext";
import { popBackTarget } from "@/lib/navHistory";
import { cleanDueItems } from "@/lib/review";
import type { PlanetZoneId } from "@/lib/features";

const QUICK_VOICE_DEMOS = [
  "去花园浇水",
  "查上海天气",
  "打开 3D 知识图谱",
  "生成关于机器学习的PPT",
  "运行Agent编排管线",
  "返回上一页",
];

type AgentPhase = "waiting" | "command" | "busy";

export default function GlobalVoiceAgent() {
  const pathname = usePathname();
  const router = useRouter();
  const {
    prefs,
    setPrefs,
    dispatchBuddyEvent,
    openPlanetZone,
    voiceHudOpen,
    setVoiceHudOpen,
    wakeEnabled,
    setWakeEnabled,
  } = useBuddy();

  const [phase, setPhase] = useState<AgentPhase>("waiting");
  const [pttActive, setPttActive] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [replyText, setReplyText] = useState("直接说指令或点击快捷示例，小析会切页并自动完成操作（Alt+X 随时呼出）");
  const [cmdInput, setCmdInput] = useState("");
  const [sisRecording, setSisRecording] = useState(false);
  const [sisBusy, setSisBusy] = useState(false);

  const phaseRef = useRef<AgentPhase>("waiting");
  const ignoreUntilRef = useRef(0);
  const cmdWindowRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sisChunksRef = useRef<Float32Array[]>([]);
  const sisCtxRef = useRef<AudioContext | null>(null);
  const sisProcRef = useRef<ScriptProcessorNode | null>(null);
  const sisStreamRef = useRef<MediaStream | null>(null);

  const { sessionId } = useAuthSession();
  const isBuddyStage = pathname === "/buddy";
  const secureMic = isMicSecureContext();

  const setAgentPhase = useCallback((next: AgentPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const resetToWaiting = useCallback(
    (delayMs = 2600) => {
      if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
      cmdWindowRef.current = setTimeout(() => {
        setAgentPhase("waiting");
        setPttActive(false);
      }, delayMs);
    },
    [setAgentPhase]
  );

  const speakShort = useCallback(
    async (text: string) => {
      if (prefs.muted || !text.trim()) return;
      try {
        await speak(text);
        ignoreUntilRef.current = Date.now() + 700;
      } catch {
        // 浏览器自动播放受限时静默降级，不打断操作执行
      }
    },
    [prefs.muted]
  );

  const executeTextCommand = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
      setAgentPhase("busy");
      setPttActive(false);
      setLiveText(`指令：${q}`);

      const say = async (msg: string, emotion: "happy" | "located" | "thinking" = "happy") => {
        setReplyText(msg);
        dispatchBuddyEvent({ event: "FOCUS_TICK", emotion, speech_text: msg.slice(0, 60) });
        await speakShort(msg);
      };

      const cmd = parseCommand(q);
      try {
        if (cmd.kind === "none") {
          setReplyText("没太听清，请再说一遍完整指令～");
          resetToWaiting(1800);
          return;
        }
        if (cmd.kind === "back") {
          const curFull =
            typeof window !== "undefined" && pathname
              ? `${pathname}${window.location.search}`
              : (pathname ?? "");
          const target = popBackTarget(curFull);
          await say("好的，正在为你返回上一页。");
          router.push(target);
          resetToWaiting(1500);
          return;
        }
        if (cmd.kind === "mute") {
          setPrefs({ muted: cmd.muted });
          setReplyText(cmd.muted ? "好的，已开启小析静音模式。" : "已恢复小析语音播报。");
          if (!cmd.muted) void speakShort("已恢复语音播报");
          resetToWaiting(1500);
          return;
        }
        if (cmd.kind === "action") {
          dispatchAgentCommand(
            {
              targetPath: cmd.targetPath,
              href: cmd.href,
              action: cmd.action,
              payload: cmd.payload,
              label: cmd.label,
            },
            router
          );
          await say(`好的，已为你执行「${cmd.label}」。`, "located");
          resetToWaiting(1800);
          return;
        }
        if (cmd.kind === "open_planet") {
          openPlanetZone(cmd.zoneId);
          await say(`好的，正在展开${cmd.label}。`);
          resetToWaiting(1800);
          return;
        }
        if (cmd.kind === "navigate") {
          router.push(cmd.href);
          await say(`好的，已切换至${cmd.label}。`);
          resetToWaiting(1500);
          return;
        }
        if (cmd.kind === "search") {
          router.push(`/qa?q=${encodeURIComponent(cmd.query)}`);
          await say(`好的，正在为你检索「${cmd.query}」。`, "located");
          resetToWaiting(1500);
          return;
        }
        if (cmd.kind === "due") {
          const sid = getSessionId() || "";
          const res = await fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const count = cleanDueItems((await res.json()).items || []).length;
          await say(count > 0 ? `今天共有 ${count} 个知识点待复习。` : "今天暂无待复习知识点，状态很棒！", "located");
          resetToWaiting(2200);
          return;
        }

        const sid = getSessionId();
        if (!sid) {
          setReplyText("请先登录后再向小析提问哦～");
          resetToWaiting(1800);
          return;
        }
        setReplyText("小析正在思考与调取能力…");
        const clientContext = await collectClientContextAsync(pathname || "/dashboard");
        const res = await agentApi.ask(cmd.question, sid, {
          saveHistory: false,
          clientContext,
        });
        const spoken = cleanForSpeech(res.answer || "已完成处理");
        const actions = res.actions ?? [];
        const autoAct = actions.find((a) => a.auto_execute !== false);
        if (autoAct) {
          if (autoAct.type === "open_planet") {
            openPlanetZone((autoAct.target as PlanetZoneId) || "knowledge");
          } else if (autoAct.type === "search") {
            router.push(`/qa?q=${encodeURIComponent(autoAct.target)}`);
          } else if (autoAct.target) {
            if (autoAct.target.includes("auto=1") || autoAct.target.includes("action=") || autoAct.target.includes("pair=1")) {
              const u = new URL(autoAct.target, "http://local");
              dispatchAgentCommand(
                {
                  targetPath: u.pathname,
                  href: autoAct.target,
                  action: "auto",
                  label: autoAct.label || autoAct.target,
                },
                router
              );
            } else {
              router.push(autoAct.target);
            }
          }
        }
        await say(spoken || "好的，已为你处理完成。");
      } catch {
        setReplyText("当前操作繁忙，请稍后再试一次。");
      }
      resetToWaiting(2200);
    },
    [dispatchBuddyEvent, openPlanetZone, pathname, resetToWaiting, router, setAgentPhase, setPrefs, speakShort]
  );

  const handleWakeWord = useCallback(
    async (rest: string) => {
      if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
      setVoiceHudOpen(true);
      if (rest) {
        await executeTextCommand(rest);
        return;
      }
      setAgentPhase("command");
      const greeting = pickWakeReply();
      setReplyText(`${greeting}！请直接说出要跳转的页面或操作～`);
      await speakShort(greeting);
      if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
      cmdWindowRef.current = setTimeout(() => {
        setAgentPhase("waiting");
        setPttActive(false);
      }, 9000);
    },
    [executeTextCommand, setAgentPhase, setVoiceHudOpen, speakShort]
  );

  const onTranscript = useCallback(
    (text: string, isFinal: boolean) => {
      if (Date.now() < ignoreUntilRef.current) return;
      setLiveText(text);
      if (phaseRef.current === "waiting") {
        const m = matchWake(text);
        if (m.matched) void handleWakeWord(m.rest);
      } else if (phaseRef.current === "command" && isFinal) {
        const m = matchWake(text);
        const cmdText = (m.matched ? m.rest : text).trim();
        if (cmdText) void executeTextCommand(cmdText);
      }
    },
    [executeTextCommand, handleWakeWord]
  );

  const recEnabled = !isBuddyStage && Boolean(sessionId) && (wakeEnabled || pttActive);
  const { status: recStatus, retry: retryRec } = useSpeechRecognition(recEnabled, onTranscript);

  const startDirectSpeech = useCallback(() => {
    setVoiceHudOpen(true);
    if (!secureMic) {
      setReplyText("当前为非 HTTPS 环境，浏览器禁用了实时麦克风；可直接下方输入指令，或切到 https://47-93-38-7.sslip.io 开启语音唤醒。");
      return;
    }
    setPttActive(true);
    setAgentPhase("command");
    setLiveText("正在聆听你的语音指令…");
    setReplyText("请说话，例如：「生成关于机器学习的PPT」或「去花园浇水」");
    retryRec();
    if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
    cmdWindowRef.current = setTimeout(() => {
      setAgentPhase("waiting");
      setPttActive(false);
    }, 10_000);
  }, [retryRec, secureMic, setAgentPhase, setVoiceHudOpen]);

  const stopSisCapture = useCallback(async () => {
    setSisRecording(false);
    const stream = sisStreamRef.current;
    const proc = sisProcRef.current;
    const ctx = sisCtxRef.current;
    const sampleRate = ctx?.sampleRate || 16000;
    sisStreamRef.current = null;
    sisProcRef.current = null;
    sisCtxRef.current = null;
    if (proc) {
      proc.onaudioprocess = null;
      proc.disconnect();
    }
    if (stream) for (const track of stream.getTracks()) track.stop();
    if (ctx) await ctx.close().catch(() => {});

    const chunks = sisChunksRef.current;
    sisChunksRef.current = [];
    if (!chunks.length) {
      setReplyText("未采集到音频，请重试或直接输入指令。");
      return;
    }
    setSisBusy(true);
    setReplyText("华为云 SIS 语音识别中…");
    try {
      const wavB64 = encodeWav16kBase64(chunks, sampleRate);
      const res = await huaweiApi.sisAsr({ audio_base64: wavB64, audio_format: "wav" });
      if (res.degraded || !res.ok || !(res.text || "").trim()) {
        setReplyText(res.message || "华为云 SIS 暂未识别出清晰指令，请直接文字输入。");
        return;
      }
      await executeTextCommand((res.text || "").trim());
    } catch {
      setReplyText("华为云 SIS 调用异常，请直接文字输入指令。");
    } finally {
      setSisBusy(false);
    }
  }, [executeTextCommand]);

  const toggleSisRecording = useCallback(async () => {
    setVoiceHudOpen(true);
    if (sisBusy) return;
    if (sisRecording) {
      await stopSisCapture();
      return;
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      setReplyText("当前环境不支持麦克风录音，请切 HTTPS 或直接文字输入指令。");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtor();
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      sisChunksRef.current = [];
      proc.onaudioprocess = (ev) => {
        sisChunksRef.current.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      sisStreamRef.current = stream;
      sisCtxRef.current = ctx;
      sisProcRef.current = proc;
      setSisRecording(true);
      setReplyText("华为云 SIS 录音中…说完再次点击「停止识别」即自动执行");
    } catch {
      setReplyText("麦克风未授权（HTTP 域名可访问 https://47-93-38-7.sslip.io），也可直接下方输入指令。");
    }
  }, [setVoiceHudOpen, sisBusy, sisRecording, stopSisCapture]);

  // 全局快捷事件 & Alt+X 快捷键唤起直接语音输入
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "x" || e.key === "X")) {
        e.preventDefault();
        startDirectSpeech();
      }
    };
    const onOpenVoiceEvt = () => startDirectSpeech();
    const onRunTextEvt = (ev: Event) => {
      const txt = (ev as CustomEvent<string>).detail;
      if (txt) {
        setVoiceHudOpen(true);
        void executeTextCommand(txt);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    window.addEventListener("zhixi:open-voice-hud", onOpenVoiceEvt);
    window.addEventListener("zhixi:run-voice-text", onRunTextEvt as EventListener);
    return () => {
      window.removeEventListener("keydown", onGlobalKey);
      window.removeEventListener("zhixi:open-voice-hud", onOpenVoiceEvt);
      window.removeEventListener("zhixi:run-voice-text", onRunTextEvt as EventListener);
      if (cmdWindowRef.current) clearTimeout(cmdWindowRef.current);
    };
  }, [executeTextCommand, setVoiceHudOpen, startDirectSpeech]);

  if (isBuddyStage || !voiceHudOpen) return null;

  const dotActive = phase === "command" || pttActive || sisRecording || (wakeEnabled && recStatus === "listening");

  return (
    <section className="voice-hud" role="dialog" aria-label="小析全站语音智能体控制台">
      <div className="voice-hud-head">
        <div className="voice-hud-status">
          <span className={`voice-hud-dot ${dotActive ? "is-live" : ""}`} />
          <strong>小析本地智能体</strong>
          <span className="voice-hud-badge">
            {sisRecording
              ? "华为云 SIS 录音中…"
              : phase === "command" || pttActive
                ? "直接语音输入中…"
                : wakeEnabled
                  ? recStatus === "listening"
                    ? "唤醒监听中 · 说「你好小析」"
                    : `唤醒状态: ${recStatus}`
                  : "快捷键 Alt+X 或点击说话"}
          </span>
        </div>

        <div className="voice-hud-head-actions">
          <button
            type="button"
            className={`voice-hud-pill ${wakeEnabled ? "is-on" : ""}`}
            onClick={() => setWakeEnabled(!wakeEnabled)}
            title="开启/关闭全站常驻「你好小析」唤醒词监听"
          >
            {wakeEnabled ? "🟢 常驻唤醒已开" : "⚪ 开启语音唤醒"}
          </button>
          <button
            type="button"
            className="voice-hud-close"
            aria-label="收起语音控制台"
            onClick={() => {
              setPttActive(false);
              setVoiceHudOpen(false);
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {liveText && <div className="voice-hud-transcript">{liveText}</div>}
      <div className="voice-hud-reply">{replyText}</div>

      <div className="voice-hud-chips">
        {QUICK_VOICE_DEMOS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="voice-hud-chip"
            disabled={phase === "busy"}
            onClick={() => void executeTextCommand(sample)}
          >
            ⚡ {sample}
          </button>
        ))}
      </div>

      <div className="voice-hud-controls">
        <button
          type="button"
          className={`btn btn-sm ${pttActive || phase === "command" ? "btn-primary" : "btn-outline"}`}
          onClick={startDirectSpeech}
        >
          🎙 直接语音输入
        </button>
        <button
          type="button"
          className={`btn btn-sm ${sisRecording ? "btn-primary" : "btn-outline"}`}
          disabled={sisBusy}
          onClick={() => void toggleSisRecording()}
        >
          {sisRecording ? "⏹ 停止 SIS 识别" : sisBusy ? "识别中…" : "☁ 华为云 SIS"}
        </button>
        <input
          type="text"
          className="voice-hud-input"
          value={cmdInput}
          onChange={(e) => setCmdInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && cmdInput.trim()) {
              const v = cmdInput;
              setCmdInput("");
              void executeTextCommand(v);
            }
          }}
          placeholder="说出或输入指令：如「生成机器学习PPT」「去花园浇水」「查上海天气」…"
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!cmdInput.trim() || phase === "busy"}
          onClick={() => {
            const v = cmdInput;
            setCmdInput("");
            void executeTextCommand(v);
          }}
        >
          执行
        </button>
      </div>
    </section>
  );
}
