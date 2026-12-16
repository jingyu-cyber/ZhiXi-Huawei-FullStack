"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import BuddyFace, { BUDDY_EMOTIONS } from "@/components/BuddyFace";
import { useBuddy } from "@/components/BuddyProvider";
import { clearAuthSession, useAuthSession, useRequireSession } from "@/lib/session";
import { clearNavHistory, popBackTarget } from "@/lib/navHistory";
import { useSpeechRecognition } from "@/lib/useSpeechRecognition";
import {
  AutoplayBlockedError,
  HUAWEI_SIS_VOICES,
  type HuaweiSisVoiceId,
  getSelectedVoice,
  preloadSpeech,
  setSelectedVoice,
  speak,
  stopSpeaking,
} from "@/lib/speech";
import { WAKE_REPLIES, cleanForSpeech, matchWake, parseCommand, pickWakeReply } from "@/lib/voiceIntent";
import { cleanDueItems } from "@/lib/review";
import { API_BASE_URL, agentApi, authApi, getSessionId, huaweiApi } from "@/lib/api";
import type { AgentUIAction, BuddyEmotion } from "@/lib/api";
import { collectClientContextAsync } from "@/lib/clientContext";
import { encodeWav16kBase64 } from "@/lib/audioCapture";
import { dispatchAgentCommand } from "@/lib/agentCommandBus";
import type { PlanetZoneId } from "@/lib/features";

/**
 * 登录后的第一个页面：黑底全屏小熊表情 + 语音唤醒。
 * - 待机：发呆；长时间无动静会犯困；点击/按键：困时被惊醒，否则开心一下
 * - 说「你好小析 / 你好知析 / 小析小析」唤醒：惊讶 -> 说话回复 -> 聆听指令
 * - 指令：打开页面 / 搜索关键词 / 查今天待复习数量 / 其余交给智能体回答并读出来
 * - URL 带 ?emotion=xxx 固定某个表情用于预览（预览时不开启麦克风）
 */

const IDLE_SLEEP_MS = 20000;
const REACT_MS = 1400;
const COMMAND_WINDOW_MS = 8000;
const POST_SPEECH_IGNORE_MS = 800;

type Phase = "waiting" | "replying" | "command";

const STATUS_TEXT = {
  starting: "正在请求麦克风…",
  listening: "麦克风监听中 · 说「你好小析」唤醒",
  denied: "浏览器持续唤醒未开启 · 可点下方「🎙 华为SIS说话」或直接文字对话",
  network: "语音识别连接中，正在重试…",
  offline: "语音识别离线 · 可直接文字对话或点击麦克风重试",
  unsupported: "当前浏览器不支持语音识别，请使用 Chrome 或 Edge",
  error: "没有找到可用的麦克风",
} as const;

export default function BuddyStagePage() {
  const authed = useRequireSession();
  const { userName } = useAuthSession();
  const router = useRouter();
  const { toggleDock, openPlanetZone, prefs, setPrefs } = useBuddy();
  const [pinned, setPinned] = useState<boolean | null>(null); // null：尚未读取 URL
  const [emotion, setEmotion] = useState<BuddyEmotion>("dazed");
  const [subtitle, setSubtitle] = useState("");
  const [actionButtons, setActionButtons] = useState<AgentUIAction[]>([]);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [micNoticeDismissed, setMicNoticeDismissed] = useState(false);
  const [cmdInput, setCmdInput] = useState("");
  const [cmdRunning, setCmdRunning] = useState(false);
  const [sisVoice, setSisVoice] = useState<HuaweiSisVoiceId>(() => getSelectedVoice());
  const [sisRecording, setSisRecording] = useState(false);
  const [sisRecognizing, setSisRecognizing] = useState(false);

  const sisChunksRef = useRef<Float32Array[]>([]);
  const sisCtxRef = useRef<AudioContext | null>(null);
  const sisProcRef = useRef<ScriptProcessorNode | null>(null);
  const sisStreamRef = useRef<MediaStream | null>(null);

  const aliveRef = useRef(true);
  const phaseRef = useRef<Phase>("waiting");
  const emotionRef = useRef<BuddyEmotion>("dazed");
  const mutedRef = useRef(prefs.muted);
  const ignoreUntilRef = useRef(0);
  const sleepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mutedRef.current = prefs.muted;
    if (prefs.muted) {
      stopSpeaking();
    }
  }, [prefs.muted]);

  const show = useCallback((next: BuddyEmotion) => {
    emotionRef.current = next;
    setEmotion(next);
  }, []);

  const armSleep = useCallback(() => {
    if (sleepTimer.current) clearTimeout(sleepTimer.current);
    sleepTimer.current = setTimeout(() => show("sleepy"), IDLE_SLEEP_MS);
  }, [show]);

  const backToWaiting = useCallback(
    (delayMs: number, clearSub = true) => {
      if (commandTimer.current) clearTimeout(commandTimer.current);
      commandTimer.current = setTimeout(() => {
        phaseRef.current = "waiting";
        show("dazed");
        if (clearSub) setSubtitle("");
        armSleep();
      }, delayMs);
    },
    [show, armSleep]
  );

  const executeUIAction = useCallback(
    (action: AgentUIAction) => {
      if (action.type === "open_planet") {
        openPlanetZone((action.target as PlanetZoneId) || "knowledge");
        return;
      }
      if (action.type === "search") {
        router.push(`/qa?q=${encodeURIComponent(action.target)}`);
        return;
      }
      if (action.target) {
        router.push(action.target);
      }
    },
    [openPlanetZone, router]
  );

  const handleCommand = useCallback(
    async (text: string) => {
      if (commandTimer.current) clearTimeout(commandTimer.current);
      phaseRef.current = "replying";
      show("thinking");
      setSubtitle(`听到：${text}`);
      setActionButtons([]);

      // 显示并朗读一句回复（屏幕上展示完整可读文本，语音播报保持精简；静音时仅保留字幕）
      const say = async (reply: string, displayText?: string) => {
        show("speaking");
        setSubtitle(`小析：${displayText ?? reply}`);
        if (!mutedRef.current) {
          try {
            await speak(reply);
            setNeedsGesture(false);
          } catch (e) {
            if (e instanceof AutoplayBlockedError) setNeedsGesture(true);
          }
        }
        ignoreUntilRef.current = Date.now() + POST_SPEECH_IGNORE_MS;
      };

      // 触发跳转/展开功能球等即时指令时，播报最多等待 850ms，避免 TTS 网络波动卡死「执行中」状态
      const sayQuickForAction = async (reply: string, displayText?: string) => {
        await Promise.race([
          say(reply, displayText),
          new Promise<void>((resolve) => setTimeout(resolve, 850)),
        ]);
      };

      const cmd = parseCommand(text);
      try {
        if (cmd.kind === "none") {
          setSubtitle("没听清，请再说一遍");
          phaseRef.current = "command";
          show("listening");
          backToWaiting(COMMAND_WINDOW_MS);
          return;
        }
        if (cmd.kind === "back") {
          const target = popBackTarget("/buddy");
          await sayQuickForAction("好的，正在为你返回上一页");
          if (aliveRef.current) router.push(target);
          return;
        }
        if (cmd.kind === "mute") {
          setPrefs({ muted: cmd.muted });
          setSubtitle(cmd.muted ? "小析：已为你开启静音" : "小析：已恢复语音播报");
          if (!cmd.muted) await say("已恢复语音播报");
          backToWaiting(1600, false);
          return;
        }
        if (cmd.kind === "action") {
          setActionButtons([{ type: "navigate", target: cmd.href, label: cmd.label, auto_execute: true }]);
          await sayQuickForAction(`好的，正在为你${cmd.label}`);
          if (aliveRef.current) {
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
          }
          return;
        }
        if (cmd.kind === "open_planet") {
          const act: AgentUIAction = {
            type: "open_planet",
            target: cmd.zoneId,
            label: cmd.label,
            auto_execute: true,
          };
          setActionButtons([act]);
          await sayQuickForAction(`好的，为你展开${cmd.label}`);
          if (aliveRef.current) {
            openPlanetZone(cmd.zoneId);
            backToWaiting(1200, false);
          }
          return;
        }
        if (cmd.kind === "navigate") {
          await sayQuickForAction(`好的，打开${cmd.label}`);
          if (aliveRef.current) router.push(cmd.href);
          return;
        }
        if (cmd.kind === "search") {
          await sayQuickForAction(`好的，搜索${cmd.query}`);
          if (aliveRef.current) router.push(`/qa?q=${encodeURIComponent(cmd.query)}`);
          return;
        }
        if (cmd.kind === "due") {
          const sid = getSessionId();
          const res = await fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid ?? "")}`);
          if (!res.ok) throw new Error(`srs/due ${res.status}`);
          const count = cleanDueItems((await res.json()).items || []).length;
          setActionButtons([
            { type: "navigate", target: "/plan?tab=review", label: "前往间隔重复复习" },
          ]);
          await say(count > 0 ? `今天有${count}个知识点待复习` : "今天没有待复习的知识点");
        } else {
          const clientContext = await collectClientContextAsync("/buddy");
          const res = await agentApi.ask(cmd.question, getSessionId(), { clientContext });
          const actions = res.actions ?? [];
          setActionButtons(actions);
          const displayAnswer = cleanForSpeech(res.answer, 600);
          const speechAnswer = cleanForSpeech(res.answer, 180);
          const autoAct = actions.find((a) => a.auto_execute !== false);
          if (autoAct && aliveRef.current) {
            await sayQuickForAction(
              speechAnswer || "这个问题我暂时答不上来",
              displayAnswer || "这个问题我暂时答不上来"
            );
            if (
              autoAct.type === "navigate" &&
              (autoAct.target.includes("auto=1") || autoAct.target.includes("action=") || autoAct.target.includes("pair=1"))
            ) {
              const u = new URL(autoAct.target, "http://local");
              dispatchAgentCommand(
                { targetPath: u.pathname, href: autoAct.target, action: "auto", label: autoAct.label || autoAct.target },
                router
              );
              return;
            }
            executeUIAction(autoAct);
            if (autoAct.type === "navigate" || autoAct.type === "search") return;
          } else {
            await say(
              speechAnswer || "这个问题我暂时答不上来",
              displayAnswer || "这个问题我暂时答不上来"
            );
          }
        }
      } catch {
        if (!aliveRef.current) return;
        show("sad");
        setSubtitle("抱歉，当前服务繁忙，请稍后再试或切换文字检索");
        backToWaiting(5000, false);
        return;
      }
      if (aliveRef.current) backToWaiting(2500, false);
    },
    [show, backToWaiting, router, openPlanetZone, executeUIAction, setPrefs]
  );

  const stopSisCaptureAndRecognize = useCallback(async () => {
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
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    if (ctx) {
      await ctx.close().catch(() => {});
    }

    const chunks = sisChunksRef.current;
    sisChunksRef.current = [];
    if (!chunks.length) {
      setSubtitle("未采集到声音，请再试一次。");
      return;
    }

    setSisRecognizing(true);
    show("thinking");
    setSubtitle("华为云 SIS 语音识别中…");
    try {
      const wavB64 = encodeWav16kBase64(chunks, sampleRate);
      const res = await huaweiApi.sisAsr({ audio_base64: wavB64, audio_format: "wav" });
      if (res.degraded || !res.ok) {
        show("dazed");
        setSubtitle(res.message || "华为云 SIS 语音识别暂不可用，可直接文字对话");
        return;
      }
      const text = (res.text || "").trim();
      if (!text) {
        show("dazed");
        setSubtitle("未检测到清晰语音，可再说一次或直接输入文字指令");
        return;
      }
      await handleCommand(text);
    } catch (err) {
      show("sad");
      setSubtitle(err instanceof Error ? err.message : "华为云 SIS 语音识别暂不可用，可直接文字对话");
    } finally {
      if (aliveRef.current) setSisRecognizing(false);
    }
  }, [handleCommand, show]);

  const toggleSisRecording = useCallback(async () => {
    if (sisRecognizing) return;
    if (sisRecording) {
      await stopSisCaptureAndRecognize();
      return;
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      setSubtitle("当前浏览器不支持麦克风采集，请直接文字输入指令");
      return;
    }
    try {
      stopSpeaking();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtor();
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      sisChunksRef.current = [];
      proc.onaudioprocess = (ev) => {
        const data = ev.inputBuffer.getChannelData(0);
        sisChunksRef.current.push(new Float32Array(data));
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      sisStreamRef.current = stream;
      sisCtxRef.current = ctx;
      sisProcRef.current = proc;
      setSisRecording(true);
      show("listening");
      setSubtitle("华为云 SIS 聆听中 · 说完请点「停止识别」");
    } catch {
      show("dazed");
      setSubtitle("麦克风未授权或不可用，可直接点击下方快捷指令或文字提问");
    }
  }, [sisRecognizing, sisRecording, stopSisCaptureAndRecognize, show]);

  const handleWake = useCallback(
    async (rest: string) => {
      phaseRef.current = "replying";
      if (sleepTimer.current) clearTimeout(sleepTimer.current);
      if (reactTimer.current) clearTimeout(reactTimer.current);
      if (commandTimer.current) clearTimeout(commandTimer.current);

      show("surprised");
      const reply = pickWakeReply();
      setSubtitle(`小析：${reply}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (!aliveRef.current) return;

      show("speaking");
      if (!mutedRef.current) {
        try {
          await speak(reply);
          setNeedsGesture(false);
        } catch (e) {
          if (e instanceof AutoplayBlockedError) setNeedsGesture(true);
        }
      }
      if (!aliveRef.current) return;

      ignoreUntilRef.current = Date.now() + POST_SPEECH_IGNORE_MS;
      if (rest) {
        void handleCommand(rest);
        return;
      }
      phaseRef.current = "command";
      show("listening");
      backToWaiting(COMMAND_WINDOW_MS);
    },
    [show, handleCommand, backToWaiting]
  );

  const onTranscript = useCallback(
    (text: string, isFinal: boolean) => {
      if (Date.now() < ignoreUntilRef.current) return;
      if (phaseRef.current === "waiting") {
        const m = matchWake(text);
        if (m.matched) void handleWake(m.rest);
      } else if (phaseRef.current === "command" && isFinal) {
        // 识别结果里可能带着刚说过的唤醒词，去掉后再当作指令
        const m = matchWake(text);
        const command = (m.matched ? m.rest : text).trim();
        if (command) void handleCommand(command);
      }
    },
    [handleWake, handleCommand]
  );

  const voiceEnabled = authed && pinned === false;
  const { status, retry } = useSpeechRecognition(voiceEnabled, onTranscript);

  const poke = useCallback(() => {
    setNeedsGesture(false);
    if (pinned !== false || phaseRef.current !== "waiting") return;
    if (reactTimer.current) clearTimeout(reactTimer.current);
    show(emotionRef.current === "sleepy" ? "surprised" : "happy");
    reactTimer.current = setTimeout(() => {
      show("dazed");
      armSleep();
    }, REACT_MS);
  }, [pinned, show, armSleep]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopSpeaking();
      for (const t of [sleepTimer, reactTimer, commandTimer]) if (t.current) clearTimeout(t.current);
    };
  }, []);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    const param = new URLSearchParams(window.location.search).get("emotion");
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (param && (BUDDY_EMOTIONS as string[]).includes(param)) {
        setPinned(true);
        show(param as BuddyEmotion);
      } else {
        setPinned(false);
        armSleep();
        preloadSpeech(WAKE_REPLIES);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authed, show, armSleep]);

  const submitTextCommand = useCallback(
    async (raw?: string) => {
      const q = (raw ?? cmdInput).trim();
      if (!q || cmdRunning) return;
      if (!raw) setCmdInput("");
      setCmdRunning(true);
      try {
        await handleCommand(q);
      } finally {
        if (aliveRef.current) setCmdRunning(false);
      }
    },
    [cmdInput, cmdRunning, handleCommand]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
      poke();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [poke]);

  if (!authed) return null;

  const quickCmds = [
    "今天天气和学习状况",
    "打开知识探索星",
    "开始复习",
    "打开智创工坊",
    "你是谁？介绍一下你自己",
  ];

  return (
    <div className="buddy-stage" onClick={poke}>
      <header className="buddy-stage-top">
        <div className="buddy-stage-left">
          <button
            type="button"
            data-testid="buddy-back-btn"
            className="buddy-stage-nav-btn"
            onClick={(e) => {
              e.stopPropagation();
              router.push(popBackTarget("/buddy"));
            }}
            title="返回上一功能页"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>返回上一页</span>
          </button>
          <span className="buddy-stage-brand">
            <span className="landing-logo" role="img" aria-label="知析 ZhiXi" />
            知析 ZhiXi
          </span>
        </div>
        <div className="buddy-stage-actions">
          <div
            className="buddy-sis-select-wrap"
            onClick={(e) => e.stopPropagation()}
            title="选择并试听华为云 SIS 音色"
          >
            <span>华为云 SIS</span>
            <select
              aria-label="选择华为云 SIS 音色"
              value={sisVoice}
              onChange={(e) => {
                const next = e.target.value as HuaweiSisVoiceId;
                setSisVoice(next);
                setSelectedVoice(next);
              }}
            >
              {HUAWEI_SIS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNeedsGesture(false);
                void speak("你好，我是小析，已接入华为云语音与盘古大模型。").catch((err) => {
                  if (err instanceof AutoplayBlockedError) setNeedsGesture(true);
                });
              }}
              style={{
                border: "none",
                background: "rgba(16, 185, 129, 0.22)",
                color: "#ecfdf5",
                borderRadius: 999,
                padding: "2px 8px",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
              }}
              title="试听当前华为云 SIS 音色"
            >
              🔊 试听
            </button>
          </div>
          <button
            type="button"
            className="buddy-stage-switch"
            onClick={(e) => {
              e.stopPropagation();
              toggleDock();
            }}
          >
            功能球 ✦
          </button>
          <button
            type="button"
            data-testid="buddy-workspace-badge"
            className="buddy-stage-badge"
            onClick={(e) => {
              e.stopPropagation();
              router.push("/dashboard");
            }}
            title="进入总览空间与学习应用中心"
          >
            <span className="buddy-stage-badge-dot" aria-hidden="true" />
            <span className="buddy-stage-badge-name">{userName || "我的工作台"}</span>
            <span className="buddy-stage-badge-tag">总览 ›</span>
          </button>
          <button
            type="button"
            data-testid="buddy-logout-btn"
            className="buddy-stage-logout"
            onClick={(e) => {
              e.stopPropagation();
              const sid = getSessionId();
              if (sid) authApi.logout(sid).catch(() => {});
              clearNavHistory();
              clearAuthSession();
              router.replace("/");
            }}
            title="退出登录"
          >
            退出登录
          </button>
        </div>
      </header>

      {voiceEnabled &&
        !(micNoticeDismissed && (status === "denied" || status === "unsupported" || status === "error" || status === "offline" || status === "network")) && (
        <div className={`buddy-stage-status buddy-stage-status--${status}`}>
          {status === "listening" && <span className="buddy-rec-dot" aria-hidden="true" />}
          <span>{STATUS_TEXT[status]}</span>
          {(status === "denied" || status === "offline" || status === "network") && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                retry();
              }}
            >
              {status === "offline" ? "点击麦克风重试" : "重试"}
            </button>
          )}
          {(status === "denied" || status === "unsupported" || status === "error" || status === "offline" || status === "network") && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMicNoticeDismissed(true);
              }}
            >
              ✕ 改用文字
            </button>
          )}
        </div>
      )}

      <div className="buddy-stage-face">
        <BuddyFace emotion={emotion} />
      </div>
      <p className="buddy-stage-sub">{subtitle}</p>
      {actionButtons.length > 0 && (
        <div
          className="buddy-stage-chips"
          style={{ marginTop: 8 }}
          onClick={(e) => e.stopPropagation()}
        >
          {actionButtons.map((act) => (
            <button
              key={`${act.type}:${act.target}`}
              type="button"
              data-testid="buddy-action-pill"
              className="buddy-cmd-chip"
              style={{ borderColor: "rgba(94, 234, 212, 0.7)", color: "#5eead4" }}
              onClick={() => executeUIAction(act)}
            >
              ↗ {act.label}
            </button>
          ))}
        </div>
      )}
      {needsGesture && <p className="buddy-stage-hint">点击屏幕启用声音</p>}

      {!pinned && (
        <div
          className="buddy-stage-cmd"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div className="buddy-stage-chips" role="group" aria-label="表情与心情切换">
            {[
              { emo: "happy" as BuddyEmotion, label: "😊 开心", line: "今天状态超棒，想学哪部分知识？" },
              { emo: "located" as BuddyEmotion, label: "✨ 灵感", line: "灵光一现，帮你抓出关键知识脉络！" },
              { emo: "thinking" as BuddyEmotion, label: "🤔 思考", line: "正在帮你梳理逻辑与前后依赖…" },
              { emo: "encourage" as BuddyEmotion, label: "💪 鼓舞", line: "稳步推进中，每次复习都在变强！" },
              { emo: "sleepy" as BuddyEmotion, label: "😴 小憩", line: "学累了就眨眨眼，适度休息也很重要～" },
              { emo: "celebrate" as BuddyEmotion, label: "🎉 欢呼", line: "太棒啦！继续保持这份好节奏！" },
            ].map((m) => (
              <button
                key={m.emo}
                type="button"
                className={`buddy-cmd-chip ${emotion === m.emo ? "is-active" : ""}`}
                style={emotion === m.emo ? { borderColor: "rgba(94, 234, 212, 0.7)", color: "#5eead4" } : undefined}
                onClick={() => {
                  if (reactTimer.current) clearTimeout(reactTimer.current);
                  if (sleepTimer.current) clearTimeout(sleepTimer.current);
                  show(m.emo);
                  setSubtitle(m.line);
                  armSleep();
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="buddy-stage-chips">
            {quickCmds.map((q) => (
              <button
                key={q}
                type="button"
                className="buddy-cmd-chip"
                disabled={cmdRunning}
                onClick={() => void submitTextCommand(q)}
              >
                {q}
              </button>
            ))}
          </div>
          <div className="buddy-stage-input-row">
            <button
              type="button"
              data-testid="buddy-sis-asr-btn"
              className={`buddy-sis-btn ${sisRecording ? "is-recording" : ""}`}
              disabled={cmdRunning || sisRecognizing}
              onClick={() => void toggleSisRecording()}
              title="使用华为云 SIS 短语音识别"
            >
              {sisRecognizing ? "识别中…" : sisRecording ? "⏹ 停止识别" : "🎙 华为SIS说话"}
            </button>
            <input
              type="text"
              value={cmdInput}
              disabled={cmdRunning || sisRecognizing}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitTextCommand();
              }}
              placeholder="说「你好小析」或用华为云 SIS 语音 / 文字直接提问..."
            />
            <button
              type="button"
              className="buddy-cmd-send"
              disabled={cmdRunning || !cmdInput.trim()}
              onClick={() => void submitTextCommand()}
            >
              {cmdRunning ? "执行中" : "发送"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
