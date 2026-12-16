"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import VideoPlayer from "@/components/VideoPlayer";
import { useBuddy } from "@/components/BuddyProvider";
import { API_BASE_URL, treeApi } from "@/lib/api";
import { formatSeconds } from "@/lib/evidence";
import { useAuthSession } from "@/lib/session";

interface NodeInfo {
  id: number;
  name: string;
  type: string;
  definition: string;
}

interface Challenge {
  node_a: NodeInfo;
  node_b: NodeInfo;
  options: string[];
  option_labels: Record<string, string>;
  correct_option?: string;
}

interface AnswerResult {
  correct: boolean;
  correct_answer: string;
  correct_answer_label: string;
  explanation: string;
  score: number;
  streak: number;
  remediation_segment?: {
    bvid?: string;
    title?: string;
    start_time?: number;
    time_label?: string;
    text?: string;
  } | null;
}

interface Stats {
  total: number;
  correct: number;
  streak: number;
  best_streak: number;
  score: number;
}

interface RemediationClip {
  bvid: string;
  title: string;
  startTime: number;
  timeLabel: string;
  text: string;
}

export default function QuizPage() {
  const { sessionId, scopeKey } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [stats, setStats] = useState<Stats>({ total: 0, correct: 0, streak: 0, best_streak: 0, score: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remediation, setRemediation] = useState<RemediationClip | null>(null);
  const [remediationLoading, setRemediationLoading] = useState(false);
  const [resolvedNodeId, setResolvedNodeId] = useState<number | null>(null);
  const [showPlayer, setShowPlayer] = useState(false);
  const nextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearNextTimer = useCallback(() => {
    if (nextTimerRef.current) {
      clearTimeout(nextTimerRef.current);
      nextTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearNextTimer();
  }, [clearNextTimer]);

  useEffect(() => {
    let cancelled = false;
    clearNextTimer();
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setChallenge(null);
      setSelected(null);
      setResult(null);
      setRemediation(null);
      setRemediationLoading(false);
      setResolvedNodeId(null);
      setShowPlayer(false);
      setStats({ total: 0, correct: 0, streak: 0, best_streak: 0, score: 0 });
      setError(null);
    });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, clearNextTimer]);

  const fetchChallenge = useCallback(async () => {
    if (!sessionId) return;
    clearNextTimer();
    setLoading(true);
    setSelected(null);
    setResult(null);
    setRemediation(null);
    setRemediationLoading(false);
    setResolvedNodeId(null);
    setShowPlayer(false);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/game/challenge?session_id=${encodeURIComponent(sessionId)}`);
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text.slice(0, 120) || `HTTP ${res.status}`);
      }
      const data = await res.json().catch(() => null);
      if (!data) throw new Error("响应格式错误，请刷新重试");
      setChallenge(data.empty ? null : data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "加载题目失败，请重试");
    } finally {
      setLoading(false);
    }
  }, [sessionId, clearNextTimer]);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void fetchChallenge();
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, fetchChallenge]);

  const loadRemediationClip = useCallback(
    async (nodeId: number, nodeName: string, activeSid: string, fallbackDef?: string) => {
      setRemediationLoading(true);
      try {
        let lookupNodeId = nodeId > 0 ? nodeId : 0;
        let fallbackVideo: { bvid: string; title: string } | null = null;

        if (lookupNodeId <= 0 && nodeName.trim()) {
          const searchRes = await fetch(
            `${API_BASE_URL}/search?q=${encodeURIComponent(nodeName.trim())}&type=all&limit=5&session_id=${encodeURIComponent(activeSid)}`
          )
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          const hitNodes = Array.isArray(searchRes?.nodes)
            ? (searchRes.nodes as Array<{ id: number; name: string }>)
            : [];
          const lower = nodeName.trim().toLowerCase();
          const matchedNode =
            hitNodes.find((n) => n.id > 0 && n.name.trim().toLowerCase() === lower) ||
            hitNodes.find((n) => n.id > 0);
          if (matchedNode) lookupNodeId = matchedNode.id;
          const hitVideos = Array.isArray(searchRes?.videos)
            ? (searchRes.videos as Array<{ bvid: string; title: string }>)
            : [];
          if (hitVideos[0]?.bvid) fallbackVideo = hitVideos[0];
        }

        if (lookupNodeId > 0) {
          setResolvedNodeId(lookupNodeId);
          const detail = await treeApi.getNodeDetail(lookupNodeId, activeSid);
          const video = detail.videos?.find((v) => v.bvid && v.segments?.length > 0) || detail.videos?.[0];
          if (video) {
            const seg = video.segments?.[0];
            const startTime = Number(seg?.start_time) || 0;
            setRemediation({
              bvid: video.bvid,
              title: video.title,
              startTime,
              timeLabel: seg?.time_label || formatSeconds(startTime),
              text: seg?.text || detail.definition || fallbackDef || "",
            });
            return;
          }
          if (!fallbackVideo && nodeName.trim()) {
            const searchRes = await fetch(
              `${API_BASE_URL}/search?q=${encodeURIComponent(nodeName.trim())}&type=videos&limit=3&session_id=${encodeURIComponent(activeSid)}`
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null);
            const hitVideos = Array.isArray(searchRes?.videos)
              ? (searchRes.videos as Array<{ bvid: string; title: string }>)
              : [];
            if (hitVideos[0]?.bvid) fallbackVideo = hitVideos[0];
          }
        }

        if (fallbackVideo) {
          setRemediation({
            bvid: fallbackVideo.bvid,
            title: fallbackVideo.title,
            startTime: 0,
            timeLabel: "00:00",
            text: fallbackDef || "",
          });
        }
      } catch {
        setRemediation(null);
      } finally {
        setRemediationLoading(false);
      }
    },
    []
  );

  const handleAnswer = async (answer: string) => {
    if (!sessionId || !challenge || selected) return;
    clearNextTimer();
    setSelected(answer);
    const localCorrect = answer === challenge.correct_option;
    let finalCorrect = localCorrect;
    setResult({
      correct: localCorrect,
      correct_answer: challenge.correct_option || "",
      correct_answer_label: "",
      explanation: "",
      score: 0,
      streak: 0,
    });

    let backendRemediation: AnswerResult["remediation_segment"] = null;
    try {
      const res = await fetch(`${API_BASE_URL}/game/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          node_a_id: challenge.node_a.id,
          node_b_id: 0,
          answer,
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as AnswerResult | null;
        if (data) {
          finalCorrect = data.correct;
          backendRemediation = data.remediation_segment ?? null;
          setResult(data);
          setStats((prev) => {
            const nextTotal = prev.total + 1;
            const nextCorrect = prev.correct + (data.correct ? 1 : 0);
            const nextStreak = data.correct ? prev.streak + 1 : 0;
            const nextBest = Math.max(prev.best_streak, nextStreak);
            const nextScore = prev.score + (data.correct ? 10 + nextStreak * 2 : 0);
            return {
              total: nextTotal,
              correct: nextCorrect,
              streak: nextStreak,
              best_streak: nextBest,
              score: nextScore,
            };
          });
        }
      }
    } catch {
      // 保留本地即时判定状态
    }

    if (finalCorrect) {
      dispatchBuddyEvent({
        event: "REMEDIATION_PASSED",
        emotion: "celebrate",
        speech_text: `答对「${challenge.node_a.name}」！掌握度继续提升`,
      });
      nextTimerRef.current = setTimeout(() => {
        void fetchChallenge();
      }, 2800);
    } else {
      dispatchBuddyEvent({
        event: "EVIDENCE_INSUFFICIENT",
        emotion: "comfort",
        speech_text: `没关系，看看「${challenge.node_a.name}」的原片讲解吧`,
      });
      if (backendRemediation?.bvid) {
        const st = Number(backendRemediation.start_time) || 0;
        setRemediation({
          bvid: backendRemediation.bvid,
          title: backendRemediation.title || challenge.node_a.name,
          startTime: st,
          timeLabel: backendRemediation.time_label || formatSeconds(st),
          text: backendRemediation.text || challenge.node_a.definition || "",
        });
      } else {
        void loadRemediationClip(challenge.node_a.id, challenge.node_a.name, sessionId, challenge.node_a.definition);
      }
    }
  };

  const accuracy = stats.total > 0 ? `${Math.round((stats.correct / stats.total) * 100)}%` : "0%";
  const correctOpt = result?.correct_answer_label || challenge?.correct_option || result?.correct_answer;
  const targetNodeId = challenge ? (challenge.node_a.id > 0 ? challenge.node_a.id : resolvedNodeId) : null;

  useEffect(() => {
    if (loading || !challenge) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!selected) {
        const keyMap: Record<string, number> = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
        const idx = keyMap[e.key.toLowerCase()];
        if (idx !== undefined && challenge.options[idx]) {
          void handleAnswer(challenge.options[idx]);
        }
      } else if (e.key === "Enter") {
        void fetchChallenge();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <FeatureShell title="知识自测" subtitle="概念辨析挑战，答错即刻原片靶向补学">
      <div className="feature-container" style={{ maxWidth: 720 }}>
        <div className="quiz-score-grid">
          <div className="quiz-score-card">
            <strong>{stats.score}</strong>
            <span>总得分</span>
          </div>
          <div className="quiz-score-card">
            <strong>{stats.streak}</strong>
            <span>当前连胜</span>
          </div>
          <div className="quiz-score-card">
            <strong>{stats.best_streak}</strong>
            <span>最佳连胜</span>
          </div>
          <div className="quiz-score-card">
            <strong>{accuracy}</strong>
            <span>正确率</span>
          </div>
        </div>

        {error && (
          <div className="quiz-panel" style={{ textAlign: "center" }}>
            <p style={{ color: "var(--danger)", marginBottom: 12 }}>{error}</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void fetchChallenge()}>
              重新加载
            </button>
          </div>
        )}

        {loading && (
          <div className="quiz-panel" style={{ textAlign: "center", padding: 48 }}>
            <div className="placeholder-spinner" style={{ margin: "0 auto 10px" }} />
            <span style={{ fontSize: 13, color: "var(--text-tertiary)" }}>正在从知识库抽取题目...</span>
          </div>
        )}

        {!loading && challenge && (
          <div className="quiz-panel">
            <div className="quiz-question-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <span className="node-type-pill pill-concept">概念辨析</span>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => void fetchChallenge()}>
                  换一题
                </button>
              </div>
              <h2>{challenge.node_a.name}</h2>
              <p>以下哪项是对「{challenge.node_a.name}」最准确的定义？</p>
            </div>

            <div className="quiz-options">
              {challenge.options.map((opt) => {
                let stateClass = "";
                if (selected) {
                  if (opt === correctOpt) stateClass = "is-correct";
                  else if (opt === selected) stateClass = "is-wrong";
                  else stateClass = "is-dim";
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    className={`quiz-option ${stateClass}`}
                    disabled={!!selected}
                    onClick={() => void handleAnswer(opt)}
                  >
                    <span className="quiz-opt-key">{opt}</span>
                    <span className="quiz-opt-text">{challenge.option_labels[opt] || opt}</span>
                  </button>
                );
              })}
            </div>

            {result && (
              <div className={`quiz-feedback ${result.correct ? "is-correct" : "is-wrong"}`}>
                <strong>{result.correct ? "回答正确" : "答错了，为你匹配原片靶向补学"}</strong>
                <p>{result.explanation || challenge.node_a.definition}</p>

                {!result.correct && (
                  <div className="quiz-remediation">
                    {remediationLoading ? (
                      <small>正在定位该知识点的原片讲解片段...</small>
                    ) : remediation ? (
                      <>
                        <div className="quiz-remediation-head">
                          <div>
                            <strong>原片定位：{remediation.title}</strong>
                            <span>时间点 {remediation.timeLabel}</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => setShowPlayer((v) => !v)}
                          >
                            {showPlayer ? "收起原片" : "▶ 页内观看原片片段"}
                          </button>
                        </div>
                        {remediation.text && <p className="quiz-remediation-quote">{remediation.text.slice(0, 140)}</p>}
                        {showPlayer && (
                          <div style={{ marginTop: 10 }}>
                            <VideoPlayer
                              key={`${remediation.bvid}_${remediation.startTime}`}
                              bvid={remediation.bvid}
                              title={remediation.title}
                              startTime={remediation.startTime}
                              autoPlay
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <small>
                        {targetNodeId
                          ? "当前知识库暂无匹配原片片段，可前往节点详情补充查看。"
                          : "当前知识库暂无匹配原片片段，可前往知识检索查看更多相关讲解。"}
                      </small>
                    )}
                  </div>
                )}

                <div className="quiz-feedback-actions">
                  {targetNodeId ? (
                    <Link href={`/node/${targetNodeId}`} className="btn btn-sm btn-outline">
                      查看知识点详情
                    </Link>
                  ) : (
                    <Link href={`/qa?q=${encodeURIComponent(challenge.node_a.name)}`} className="btn btn-sm btn-outline">
                      去知识库检索「{challenge.node_a.name}」
                    </Link>
                  )}
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void fetchChallenge()}>
                    下一题 ›
                  </button>
                </div>
              </div>
            )}
            {!result && (
              <p style={{ marginTop: 12, marginBottom: 0, fontSize: 12, color: "var(--text-tertiary)", textAlign: "center" }}>
                支持键盘 A–D / 1–4 快速作答，作答后按 Enter 进入下一题
              </p>
            )}
          </div>
        )}

        {!loading && !challenge && !error && (
          <div className="qa-empty-box">
            <strong>暂无可用自测题目</strong>
            <p style={{ marginBottom: 14 }}>请先在「视频编译」中编译至少包含若干概念的视频，再开始知识自测。</p>
            <Link href="/compile" className="btn btn-primary btn-sm">
              前往视频编译 ›
            </Link>
          </div>
        )}
      </div>
    </FeatureShell>
  );
}
