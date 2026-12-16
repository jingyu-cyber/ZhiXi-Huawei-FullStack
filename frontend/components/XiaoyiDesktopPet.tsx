"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import RichMarkdown from "@/components/RichMarkdown";
import { useBuddy } from "@/components/BuddyProvider";
import { agentApi, getSessionId, type AgentUIAction, type BuddyEmotion } from "@/lib/api";
import { collectClientContextAsync } from "@/lib/clientContext";
import { playBubblePopSound } from "@/lib/bubbleAudio";
import type { PlanetZoneId } from "@/lib/features";
import { dispatchAgentCommand } from "@/lib/agentCommandBus";
import { popBackTarget } from "@/lib/navHistory";
import { parseCommand } from "@/lib/voiceIntent";
import {
  ALL_PET_SPRITES,
  PET_SEQUENCES,
  canInterruptPetState,
  computeRunFrameDurationMs,
  resolvePetHitZone,
  type PetState,
} from "@/lib/petStateMachine";

interface XiaoyiDesktopPetProps {
  emotion: BuddyEmotion;
  message: string | null;
  dockOpen: boolean;
  dnd: boolean;
  muted: boolean;
  isBuddyStage: boolean;
  onToggleDock: () => void;
}

const PET_W = 112;
const PET_H = 168;
const CORNER_MARGIN_X = 10;
const CORNER_MARGIN_Y = 10;
const POS_KEY = "zhixi_xiaoyi_pet_pos_v1";
const INACTIVE_SLEEP_MS = 120_000;

const PRIORITY_PET_SPRITES = [
  "/pet/idle/open.webp",
  "/pet/idle/blink_half.webp",
  "/pet/idle/blink_closed.webp",
];

const petBlobUrlCache = new Map<string, string>();
const petBlobInflight = new Map<string, Promise<string | null>>();
let preloadStarted = false;

function loadPetSpriteBlobUrl(url: string): Promise<string | null> {
  const cached = petBlobUrlCache.get(url);
  if (cached) return Promise.resolve(cached);
  const existing = petBlobInflight.get(url);
  if (existing) return existing;

  const task = fetch(url, { cache: "force-cache" })
    .then((res) => (res.ok ? res.blob() : null))
    .then((blob) => {
      if (!blob) return null;
      const objectUrl = URL.createObjectURL(blob);
      petBlobUrlCache.set(url, objectUrl);
      return objectUrl;
    })
    .catch(() => null)
    .finally(() => {
      petBlobInflight.delete(url);
    });

  petBlobInflight.set(url, task);
  return task;
}

function preloadAllPetSprites(): void {
  if (typeof window === "undefined" || preloadStarted) return;
  preloadStarted = true;
  const remaining = ALL_PET_SPRITES.filter((url) => !PRIORITY_PET_SPRITES.includes(url));
  // 优先加载 3 张待机/眨眼帧，其余帧延迟 1.8s 后每批 2 张串行预取，避免抢占首屏 API 连接
  void Promise.all(PRIORITY_PET_SPRITES.map((url) => loadPetSpriteBlobUrl(url))).then(() => {
    setTimeout(() => {
      void (async () => {
        for (let i = 0; i < remaining.length; i += 2) {
          const batch = remaining.slice(i, i + 2).filter((url) => !petBlobUrlCache.has(url));
          if (batch.length > 0) {
            await Promise.all(batch.map((url) => loadPetSpriteBlobUrl(url)));
          }
        }
      })();
    }, 1800);
  });
}

function getCornerLaneBounds(): { minX: number; maxX: number; y: number } {
  const maxX = Math.max(16, window.innerWidth - PET_W - CORNER_MARGIN_X);
  const laneWidth = Math.min(180, Math.max(72, Math.round(window.innerWidth * 0.14)));
  const minX = Math.max(16, maxX - laneWidth);
  const y = Math.max(66, window.innerHeight - PET_H - CORNER_MARGIN_Y);
  return { minX, maxX, y };
}

const HEAD_LINES = ["嘿嘿，摸摸头就有满满动力啦～", "好舒服呀，今天也要一起加油！", "被夸奖啦，小析超开心的～"];
const BELLY_LINES = ["呀！别戳我肚子啦，好痒呀～", "肚子咕咕叫了，快去编译新视频喂我吧！", "护住小肚子！先去复习一道题嘛～"];
const JUMP_LINES = ["起飞咯！知识点全部记牢！", "蹦蹦跳跳，思路更清晰～", "好耶！保持这个好状态！"];
const HAPPY_LINES = ["太棒啦！给你跳一支庆祝舞～", "任务达成，为你鼓掌！"];

function pickLine(list: string[]): string {
  return list[Math.floor(Math.random() * list.length)];
}

export default function XiaoyiDesktopPet({
  emotion,
  message,
  dockOpen,
  dnd,
  muted,
  isBuddyStage,
  onToggleDock,
}: XiaoyiDesktopPetProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { openPlanetZone, voiceHudOpen, setVoiceHudOpen, wakeEnabled, setWakeEnabled, setPrefs } = useBuddy();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [petState, setPetState] = useState<PetState>("idle");
  const [frameIdx, setFrameIdx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isHoldingHead, setIsHoldingHead] = useState(false);
  const [localBubble, setLocalBubble] = useState<string | null>(null);
  const [showHearts, setShowHearts] = useState(false);
  const [patrolOn, setPatrolOn] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatReply, setChatReply] = useState("");
  const [chatActions, setChatActions] = useState<AgentUIAction[]>([]);
  const [displaySrc, setDisplaySrc] = useState<string>(PET_SEQUENCES.idle[0].src);

  const stateRef = useRef<PetState>("idle");
  const frameIdxRef = useRef(0);
  const baseAgentStateRef = useRef<PetState>("idle");
  const runFrameMsRef = useRef(105);
  const holdingHeadRef = useRef(false);
  const posRef = useRef(pos);
  const patrolOnRef = useRef(patrolOn);
  const mutedRef = useRef(muted);
  const dndRef = useRef(dnd);
  const insightToHappyRef = useRef(false);

  const lastActivityRef = useRef<number>(0);

  useEffect(() => {
    stateRef.current = petState;
    frameIdxRef.current = frameIdx;
    holdingHeadRef.current = isHoldingHead;
    posRef.current = pos;
    patrolOnRef.current = patrolOn;
    mutedRef.current = muted;
    dndRef.current = dnd;
  }, [petState, frameIdx, isHoldingHead, pos, patrolOn, muted, dnd]);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const patrolTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const patrolRafRef = useRef<number | null>(null);
  const lastDirRef = useRef<"left" | "right">("right");

  const stopPatrolMotion = useCallback(() => {
    if (patrolTimerRef.current) {
      clearTimeout(patrolTimerRef.current);
      patrolTimerRef.current = null;
    }
    if (patrolRafRef.current !== null) {
      cancelAnimationFrame(patrolRafRef.current);
      patrolRafRef.current = null;
    }
  }, []);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    lastX: number;
    lastTime: number;
    moved: boolean;
    zone: "head" | "belly" | "legs";
  } | null>(null);

  const flashBubble = useCallback((text: string, ms = 3200) => {
    setLocalBubble(text);
    if (!mutedRef.current && !dndRef.current) {
      playBubblePopSound("pop");
    }
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setLocalBubble(null), ms);
  }, []);

  const enterState = useCallback((next: PetState, force = false) => {
    if (!force && !canInterruptPetState(stateRef.current, next)) return;
    stateRef.current = next;
    frameIdxRef.current = 0;
    setPetState(next);
    setFrameIdx(0);
  }, []);

  // 初始化位置 + 监听窗口缩放保持在可视区内（默认锚定右下角紧凑安全区）
  useEffect(() => {
    let cancelled = false;
    lastActivityRef.current = Date.now();
    const clamp = (x: number, y: number) => ({
      x: Math.min(Math.max(10, window.innerWidth - PET_W - CORNER_MARGIN_X), Math.max(10, x)),
      y: Math.min(Math.max(66, window.innerHeight - PET_H - CORNER_MARGIN_Y), Math.max(66, y)),
    });

    const lane = getCornerLaneBounds();
    let initPos = { x: lane.maxX, y: lane.y };
    try {
      const raw = localStorage.getItem(POS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { xRatio?: number; yRatio?: number };
        if (typeof parsed.xRatio === "number" && typeof parsed.yRatio === "number") {
          const restored = clamp(parsed.xRatio * window.innerWidth, parsed.yRatio * window.innerHeight);
          // 仅恢复在右下安全区内的停靠偏移，防止历史拖拽残留在中左区域遮挡主界面按钮
          if (restored.x >= lane.minX - 24 && restored.y >= lane.y - 48) {
            initPos = { x: Math.min(lane.maxX, Math.max(lane.minX, restored.x)), y: lane.y };
          }
        }
      }
    } catch {
      // ignore
    }
    void Promise.resolve().then(() => {
      if (!cancelled) setPos(initPos);
    });

    const onResize = () => {
      setPos((prev) => (prev ? clamp(prev.x, prev.y) : prev));
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // 切换页面后若桌宠远离右下安全区，自动回正至右下角外缘，避免遮挡新页面操作按钮
  useEffect(() => {
    if (typeof window === "undefined") return;
    const lane = getCornerLaneBounds();
    void Promise.resolve().then(() => {
      setPos((prev) => {
        if (!prev) return { x: lane.maxX, y: lane.y };
        if (prev.x < lane.minX - 24 || prev.y < lane.y - 48) {
          return { x: lane.maxX, y: lane.y };
        }
        return prev;
      });
    });
  }, [pathname]);

  const targetSeq = PET_SEQUENCES[petState];
  const curFrame = targetSeq[Math.min(frameIdx, targetSeq.length - 1)] ?? PET_SEQUENCES.idle[0];

  // 将精灵帧转为内存 Blob URL 后再切换，未缓存就绪前保持上一帧，彻底消除 ERR_ABORTED
  useEffect(() => {
    preloadAllPetSprites();
    const target = curFrame.src;
    const cachedBlob = petBlobUrlCache.get(target);
    if (cachedBlob) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled) setDisplaySrc(cachedBlob);
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    void loadPetSpriteBlobUrl(target).then((blobUrl) => {
      if (!cancelled && blobUrl) {
        setDisplaySrc(blobUrl);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [curFrame.src]);

  // 同步外部 BuddyProvider 的 Agent 情绪事件（保持底层真实状态，互动结束后恢复）
  useEffect(() => {
    if (dnd) {
      baseAgentStateRef.current = "sleep_hold";
      if (stateRef.current === "idle" || stateRef.current === "blink") {
        enterState("sleep_enter", true);
      }
      return;
    }

    if (emotion === "thinking") {
      baseAgentStateRef.current = "thinking";
      if (stateRef.current !== "run_left" && stateRef.current !== "run_right") {
        enterState("thinking", true);
      }
    } else {
      const wasThinking = baseAgentStateRef.current === "thinking";
      baseAgentStateRef.current = "idle";
      if (wasThinking && stateRef.current === "thinking") {
        enterState("thinking_insight", true);
      } else if (emotion === "celebrate" || emotion === "happy") {
        enterState("happy");
      } else if (emotion === "sleepy") {
        if (stateRef.current === "idle") enterState("sleep_enter", true);
      }
    }
  }, [emotion, dnd, enterState]);

  // 核心逐帧定时器（按说明书毫秒时长推进）
  useEffect(() => {
    const seq = PET_SEQUENCES[petState];
    const frame = seq[Math.min(frameIdx, seq.length - 1)];
    if (!frame) return;

    // 思考第 2 帧（持续停留）或睡眠第 6 帧（持续停留）或长按摸头第 2 帧：不自动结束
    if (petState === "idle" || petState === "sleep_hold") return;
    if (petState === "thinking" && frameIdx === 1) return;
    if (petState === "headpat" && frameIdx === 1 && isHoldingHead) return;

    const isRunning = petState === "run_left" || petState === "run_right";
    const delay = isRunning && frameIdx >= 1 ? runFrameMsRef.current : frame.durationMs;

    const timer = setTimeout(() => {
      const nextIdx = frameIdx + 1;
      if (isRunning) {
        // 奔跑严格遵循 01 进场，[02-05] (index 1..4) 循环
        const loopIdx = nextIdx >= seq.length ? 1 : nextIdx;
        frameIdxRef.current = loopIdx;
        setFrameIdx(loopIdx);
        return;
      }

      if (nextIdx < seq.length) {
        frameIdxRef.current = nextIdx;
        setFrameIdx(nextIdx);
        return;
      }

      // 序列播完：收尾或恢复底层 Agent 状态
      if (petState === "sleep_enter") {
        enterState("sleep_hold", true);
      } else if (petState === "thinking_insight" && insightToHappyRef.current) {
        insightToHappyRef.current = false;
        enterState("happy", true);
      } else {
        setShowHearts(false);
        const fallback = baseAgentStateRef.current === "thinking" ? "thinking" : "idle";
        enterState(fallback, true);
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [petState, frameIdx, isHoldingHead, enterState]);

  // 待机自然随机眨眼（3–7 秒）+ 长时间无交互自动犯困（120 秒）
  useEffect(() => {
    if (petState !== "idle") return;
    const waitMs = 3000 + Math.random() * 4000;
    const timer = setTimeout(() => {
      if (stateRef.current !== "idle") return;
      if (Date.now() - lastActivityRef.current >= INACTIVE_SLEEP_MS && baseAgentStateRef.current === "idle") {
        enterState("sleep_enter", true);
      } else {
        enterState("blink", true);
      }
    }, waitMs);
    return () => clearTimeout(timer);
  }, [petState, enterState]);

  // 自主散步巡逻（用户开启「漫步」且桌宠处于待机态）
  useEffect(() => {
    if (!patrolOn || petState !== "idle" || isDragging || chatOpen || dockOpen || dnd || !posRef.current) {
      return;
    }
    const waitMs = 4000 + Math.random() * 3000;
    patrolTimerRef.current = setTimeout(() => {
      const curPos = posRef.current;
      if (!patrolOnRef.current || stateRef.current !== "idle" || !curPos) return;
      const { minX, maxX, y: cornerY } = getCornerLaneBounds();
      if (maxX - minX < 40) return;

      const clampedStartX = Math.min(maxX, Math.max(minX, curPos.x));
      let dir: "left" | "right" = Math.random() < 0.5 ? "left" : "right";
      if (clampedStartX <= minX + 24) dir = "right";
      else if (clampedStartX >= maxX - 24) dir = "left";

      const span = maxX - minX;
      const step = Math.min(span, 48 + Math.random() * Math.max(24, span * 0.65));
      const targetX = Math.min(maxX, Math.max(minX, dir === "left" ? clampedStartX - step : clampedStartX + step));
      if (Math.abs(targetX - clampedStartX) < 18) return;

      lastDirRef.current = dir;
      runFrameMsRef.current = 160;
      enterState(dir === "left" ? "run_left" : "run_right", true);

      let lastTs = performance.now();
      const speed = 82;
      const tick = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
        lastTs = now;
        const p = posRef.current;
        if (!patrolOnRef.current || !p || (stateRef.current !== "run_left" && stateRef.current !== "run_right")) {
          patrolRafRef.current = null;
          return;
        }
        const diff = targetX - p.x;
        const move = speed * dt;
        if (Math.abs(diff) <= move) {
          setPos({ x: targetX, y: cornerY });
          patrolRafRef.current = null;
          enterState(dir === "left" ? "run_brake_left" : "run_brake_right", true);
          return;
        }
        setPos({ x: p.x + Math.sign(diff) * move, y: cornerY });
        patrolRafRef.current = requestAnimationFrame(tick);
      };
      patrolRafRef.current = requestAnimationFrame(tick);
    }, waitMs);

    return () => {
      if (patrolTimerRef.current) {
        clearTimeout(patrolTimerRef.current);
        patrolTimerRef.current = null;
      }
    };
  }, [patrolOn, petState, isDragging, chatOpen, dockOpen, dnd, enterState]);

  useEffect(() => {
    return () => {
      stopPatrolMotion();
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
    };
  }, [stopPatrolMotion]);

  const executeChatAction = useCallback(
    (action: AgentUIAction) => {
      if (action.type === "open_planet") {
        setChatOpen(false);
        openPlanetZone((action.target as PlanetZoneId) || "knowledge");
        return;
      }
      if (action.type === "search") {
        setChatOpen(false);
        router.push(`/qa?q=${encodeURIComponent(action.target)}`);
        return;
      }
      if (action.target) {
        setChatOpen(false);
        router.push(action.target);
      }
    },
    [openPlanetZone, router]
  );

  const askPet = async () => {
    const q = chatInput.trim();
    if (!q || chatLoading) return;
    const sid = getSessionId();
    if (!sid) {
      setChatReply("请先登录后再和小析聊天哦～");
      return;
    }
    stopPatrolMotion();
    if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
    lastActivityRef.current = Date.now();
    setChatInput("");
    setChatActions([]);

    const cmd = parseCommand(q);
    if (cmd.kind === "back") {
      const curFull =
        typeof window !== "undefined" ? `${pathname}${window.location.search}` : (pathname ?? "/buddy");
      const target = popBackTarget(curFull);
      setChatReply("好的，正在为你返回上一页～");
      actionTimerRef.current = setTimeout(() => {
        setChatOpen(false);
        router.push(target);
      }, 280);
      return;
    }
    if (cmd.kind === "mute") {
      setPrefs({ muted: cmd.muted });
      setChatReply(cmd.muted ? "好的，已设为静音模式～" : "好的，已恢复语音播报～");
      return;
    }
    if (cmd.kind === "action") {
      setChatReply(`好的，正在为你执行**${cmd.label}**～`);
      actionTimerRef.current = setTimeout(() => {
        setChatOpen(false);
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
      }, 300);
      return;
    }
    if (cmd.kind === "open_planet") {
      const act: AgentUIAction = {
        type: "open_planet",
        target: cmd.zoneId,
        label: cmd.label,
        auto_execute: true,
      };
      setChatReply(`好的，正在为你展开**${cmd.label}**～`);
      setChatActions([act]);
      actionTimerRef.current = setTimeout(() => executeChatAction(act), 350);
      return;
    }
    if (cmd.kind === "navigate") {
      const act: AgentUIAction = {
        type: "navigate",
        target: cmd.href,
        label: cmd.label,
        auto_execute: true,
      };
      setChatReply(`好的，这就带你进入**${cmd.label}**～`);
      setChatActions([act]);
      actionTimerRef.current = setTimeout(() => executeChatAction(act), 350);
      return;
    }
    if (cmd.kind === "search") {
      const act: AgentUIAction = {
        type: "search",
        target: cmd.query,
        label: `搜索：${cmd.query}`,
        auto_execute: true,
      };
      setChatReply(`好的，这就为你检索**${cmd.query}**～`);
      setChatActions([act]);
      actionTimerRef.current = setTimeout(() => executeChatAction(act), 350);
      return;
    }

    setChatLoading(true);
    baseAgentStateRef.current = "thinking";
    enterState("thinking", true);
    try {
      const currentFull =
        typeof window !== "undefined" ? `${pathname}${window.location.search}` : (pathname ?? "/buddy");
      const clientContext = await collectClientContextAsync(currentFull);
      const res = await agentApi.ask(q, sid, { clientContext });
      setChatReply(res.answer || "我在呢，有什么学习问题随时问我～");
      const actions = res.actions ?? [];
      setChatActions(actions);
      baseAgentStateRef.current = "idle";
      insightToHappyRef.current = true;
      enterState("thinking_insight", true);
      const autoAct = actions.find((a) => a.auto_execute !== false);
      if (autoAct) {
        actionTimerRef.current = setTimeout(() => executeChatAction(autoAct), 480);
      }
    } catch (e) {
      baseAgentStateRef.current = "idle";
      insightToHappyRef.current = false;
      setChatReply(e instanceof Error ? `请求出错：${e.message}` : "暂时连不上小析智能体，请稍后再试～");
      enterState("idle", true);
    } finally {
      setChatLoading(false);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !pos) return;
    e.stopPropagation();
    stopPatrolMotion();
    lastActivityRef.current = Date.now();
    e.currentTarget.setPointerCapture(e.pointerId);

    const rect = e.currentTarget.getBoundingClientRect();
    const relY = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const zone = resolvePetHitZone(relY);

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      lastX: e.clientX,
      lastTime: performance.now(),
      moved: false,
      zone,
    };

    // 长按头部 >= 300ms 进入持续摸头享受状态
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    if (zone === "head") {
      holdTimerRef.current = setTimeout(() => {
        if (dragRef.current && !dragRef.current.moved) {
          setIsHoldingHead(true);
          setShowHearts(true);
          enterState("headpat", true);
          flashBubble("唔…被一直摸头好舒服呀～", 2400);
        }
      }, 300);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dxTotal = e.clientX - d.startX;
    const dyTotal = e.clientY - d.startY;

    if (!d.moved && Math.hypot(dxTotal, dyTotal) > 8) {
      d.moved = true;
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      setIsHoldingHead(false);
      setShowHearts(false);
      setIsDragging(true);
    }
    if (!d.moved) return;

    const now = performance.now();
    const dtSec = Math.max(0.016, (now - d.lastTime) / 1000);
    const stepDx = e.clientX - d.lastX;
    const speedX = Math.abs(stepDx) / dtSec;
    runFrameMsRef.current = computeRunFrameDurationMs(speedX);

    if (Math.abs(stepDx) >= 1.5) {
      const nextDir: "left" | "right" = stepDx < 0 ? "left" : "right";
      lastDirRef.current = nextDir;
      const targetRun: PetState = nextDir === "left" ? "run_left" : "run_right";
      if (stateRef.current !== targetRun) {
        enterState(targetRun, true);
      }
    } else if (stateRef.current !== "run_left" && stateRef.current !== "run_right") {
      enterState(lastDirRef.current === "left" ? "run_left" : "run_right", true);
    }

    d.lastX = e.clientX;
    d.lastTime = now;

    const nextX = Math.min(Math.max(10, window.innerWidth - PET_W - CORNER_MARGIN_X), Math.max(10, d.originX + dxTotal));
    const nextY = Math.min(Math.max(66, window.innerHeight - PET_H - CORNER_MARGIN_Y), Math.max(66, d.originY + dyTotal));
    setPos({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    dragRef.current = null;
    lastActivityRef.current = Date.now();

    if (d.moved) {
      setIsDragging(false);
      if (pos) {
        try {
          localStorage.setItem(
            POS_KEY,
            JSON.stringify({
              xRatio: pos.x / Math.max(1, window.innerWidth),
              yRatio: pos.y / Math.max(1, window.innerHeight),
            })
          );
        } catch {
          // ignore
        }
      }
      enterState(lastDirRef.current === "left" ? "run_brake_left" : "run_brake_right", true);
      return;
    }

    // 若刚刚处于长按摸头享受态：松手后平滑推进到害羞收尾帧 03
    if (holdingHeadRef.current) {
      setIsHoldingHead(false);
      frameIdxRef.current = 2;
      setFrameIdx(2);
      return;
    }

    // 睡眠状态轻点先唤醒
    if (stateRef.current === "sleep_enter" || stateRef.current === "sleep_hold") {
      enterState("wake", true);
      flashBubble("嗯…睡醒啦，随时听你差遣！");
      return;
    }

    // 三区域差异化互动
    if (d.zone === "head") {
      setShowHearts(true);
      enterState("headpat", true);
      flashBubble(pickLine(HEAD_LINES));
    } else if (d.zone === "belly") {
      enterState("belly", true);
      flashBubble(pickLine(BELLY_LINES));
    } else {
      // 腿脚点击跳跃（若正在落地缓冲阶段连点，直接接回起跳帧 02）
      if (stateRef.current === "jump" && frameIdxRef.current >= 5) {
        frameIdxRef.current = 1;
        setFrameIdx(1);
      } else {
        enterState("jump", true);
      }
      flashBubble(pickLine(JUMP_LINES));
    }
  };

  if (!pos) return null;

  const jumpOffsetY = curFrame.offsetY ?? 0;
  const isAirborne = jumpOffsetY < -4;
  const activeBubble = !dockOpen && !isDragging && !chatOpen ? localBubble || (!muted && !dnd ? message : null) : null;
  const nearLeftEdge = pos.x < 180;
  const quickAlignClass = nearLeftEdge ? "pet-quickbar--left" : "pet-quickbar--right";

  return (
    <div
      className={`pet-root ${isBuddyStage ? "pet-root--stage" : ""} ${isDragging ? "is-dragging" : ""}`}
      style={{ left: pos.x, top: pos.y }}
      onClick={(e) => e.stopPropagation()}
    >
      {chatOpen && !dockOpen && (
        <div
          className={`pet-chat-pop ${nearLeftEdge ? "pet-chat-pop--left" : "pet-chat-pop--right"}`}
          role="dialog"
          aria-label="和小析快速对话"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="pet-chat-head">
            <strong>小析桌面快聊</strong>
            <button
              type="button"
              className="pet-chat-close"
              aria-label="关闭快聊"
              onClick={() => setChatOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className="pet-chat-body">
            {chatLoading ? (
              <span className="pet-chat-hint">小析正在翻阅知识库与实时状态…</span>
            ) : chatReply ? (
              <>
                <RichMarkdown content={chatReply} />
                {chatActions.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    {chatActions.map((act) => (
                      <button
                        key={`${act.type}:${act.target}`}
                        type="button"
                        data-testid="pet-action-pill"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: "3px 10px", fontSize: 12 }}
                        onClick={() => executeChatAction(act)}
                      >
                        ↗ {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <span className="pet-chat-hint">可直接问我天气/学习进度，或说“打开知识探索星 / 开始复习”～</span>
            )}
          </div>
          <div className="pet-chat-form">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void askPet();
              }}
              placeholder="输入想问小析的问题..."
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={chatLoading || !chatInput.trim()}
              onClick={() => void askPet()}
            >
              发送
            </button>
          </div>
        </div>
      )}

      {activeBubble && (
        <div
          className={`pet-bubble ${nearLeftEdge ? "pet-bubble--left" : "pet-bubble--right"}`}
          role="status"
          aria-live="polite"
        >
          {activeBubble}
        </div>
      )}

      {/* 悬停快捷互动栏 */}
      <div className={`pet-quickbar ${quickAlignClass}`} aria-label="桌宠快捷互动">
        <button
          type="button"
          className="pet-qbtn"
          title="让小析跳起来"
          onClick={() => {
            stopPatrolMotion();
            lastActivityRef.current = Date.now();
            enterState("jump", true);
            flashBubble(pickLine(JUMP_LINES));
          }}
        >
          跳
        </button>
        <button
          type="button"
          className="pet-qbtn"
          title="开心庆祝"
          onClick={() => {
            stopPatrolMotion();
            lastActivityRef.current = Date.now();
            enterState("happy", true);
            flashBubble(pickLine(HAPPY_LINES));
          }}
        >
          欢呼
        </button>
        <button
          type="button"
          className={`pet-qbtn ${patrolOn ? "is-active" : ""}`}
          title={patrolOn ? "关闭自主散步" : "开启桌面自主散步"}
          onClick={() => {
            lastActivityRef.current = Date.now();
            setPatrolOn((prev) => {
              const next = !prev;
              if (!next) stopPatrolMotion();
              flashBubble(next ? "好呀，我在桌面上随便逛逛～" : "好的，我乖乖待在这里陪你！");
              return next;
            });
          }}
        >
          {patrolOn ? "停步" : "漫步"}
        </button>
        <button
          type="button"
          className={`pet-qbtn ${chatOpen ? "is-active" : ""}`}
          title="打开小析桌面快聊"
          onClick={() => {
            lastActivityRef.current = Date.now();
            setChatOpen((v) => !v);
          }}
        >
          聊聊
        </button>
        {!isBuddyStage && (
          <>
            <button
              type="button"
              className={`pet-qbtn ${voiceHudOpen ? "is-active" : ""}`}
              title="直接语音输入或呼出语音智能体控制台 (Alt+X)"
              onClick={() => {
                lastActivityRef.current = Date.now();
                if (voiceHudOpen) {
                  setVoiceHudOpen(false);
                } else {
                  window.dispatchEvent(new CustomEvent("zhixi:open-voice-hud"));
                }
              }}
            >
              🎙 语音
            </button>
            <button
              type="button"
              className={`pet-qbtn ${wakeEnabled ? "is-active" : ""}`}
              title={wakeEnabled ? "关闭全站「你好小析」唤醒词监听" : "开启全站「你好小析」唤醒词监听"}
              onClick={() => {
                lastActivityRef.current = Date.now();
                const next = !wakeEnabled;
                setWakeEnabled(next);
                if (next) setVoiceHudOpen(true);
                flashBubble(next ? "已开启全站「你好小析」语音唤醒！" : "已关闭全站语音唤醒监听。");
              }}
            >
              {wakeEnabled ? "语唤开" : "语唤"}
            </button>
          </>
        )}
        <button
          type="button"
          className="pet-qbtn"
          title={petState === "sleep_hold" || petState === "sleep_enter" ? "唤醒小析" : "让小析小憩"}
          onClick={() => {
            stopPatrolMotion();
            lastActivityRef.current = Date.now();
            if (petState === "sleep_hold" || petState === "sleep_enter") {
              enterState("wake", true);
              flashBubble("精神满满回来啦！");
            } else {
              enterState("sleep_enter", true);
              flashBubble("稍微打个盹，有事叫我哦…");
            }
          }}
        >
          {petState === "sleep_hold" || petState === "sleep_enter" ? "叫醒" : "小憩"}
        </button>
      </div>

      {/* 桌宠可拖动、可三区互动主体 */}
      <div
        className={`pet-body ${petState === "idle" ? "is-breathing" : ""} ${isHoldingHead ? "is-swaying" : ""}`}
        role="button"
        tabIndex={0}
        aria-label="小析互动桌宠：拖动奔跑，点击头部摸头、腹部抱肚、腿部跳跃，双击打开星球导航"
        title="拖动我到处跑 · 点头摸摸/点肚子/点腿跳 · 双击展开 3D 星球导航"
        data-pet-state={petState}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => onToggleDock()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleDock();
          }
        }}
      >
        <span
          className="pet-shadow"
          style={{
            transform: `translateX(-50%) scale(${isAirborne ? 0.68 : 1})`,
            opacity: isAirborne ? 0.25 : 0.45,
          }}
          aria-hidden="true"
        />

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={displaySrc}
          alt="小析互动桌宠"
          draggable={false}
          className="pet-sprite"
          style={{
            transform: jumpOffsetY ? `translateY(${jumpOffsetY}px)` : undefined,
          }}
        />

        {showHearts && (
          <span className="pet-fx pet-fx-hearts" aria-hidden="true">
            ♥ ♥
          </span>
        )}

        {(petState === "sleep_hold" || petState === "sleep_enter") && (
          <span className="pet-fx pet-fx-zzz" aria-hidden="true">
            Zzz
          </span>
        )}

        {petState === "thinking" && (
          <span className="pet-fx pet-fx-think" aria-hidden="true">
            思考中…
          </span>
        )}
      </div>

      {/* 独立 3D 星球导航入口按钮（保留 .dock-ball 与无障碍标签，不与拖动冲突） */}
      <button
        type="button"
        className={`dock-ball pet-planet-trigger ${dockOpen ? "is-open" : ""}`}
        aria-label="打开知析星球功能球"
        aria-expanded={dockOpen}
        title="展开 4 大 3D 宇宙星球功能导航"
        onClick={onToggleDock}
      >
        <span className="dock-planet-ring" aria-hidden="true" />
        <span className="pet-planet-label">星球</span>
      </button>
    </div>
  );
}
