"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import FeatureShell from "@/components/FeatureShell";
import BuddyCharacter from "@/components/BuddyCharacter";
import VideoPlayer from "@/components/VideoPlayer";
import { useBuddy } from "@/components/BuddyProvider";
import { API_BASE_URL, agentApi, evidenceApi, EvidenceItem, GroundingStatus } from "@/lib/api";
import { formatSeconds, GROUNDING_META, linkifyCitations, resolveGroundingStatus } from "@/lib/evidence";
import { formatReadableMath } from "@/lib/mathRender";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

type QaTab = "search" | "ask";
type SearchTypeTab = "all" | "nodes" | "videos" | "segments";

interface SearchNodeHit {
  id: number;
  name: string;
  node_type?: string;
  definition?: string;
}

interface SearchVideoHit {
  bvid: string;
  title: string;
  owner_name?: string;
  knowledge_node_count?: number;
  source_type?: string;
  source_url?: string;
  url?: string;
}

interface SearchSegmentHit {
  bvid: string;
  title?: string;
  content_preview: string;
  chunk_index?: number;
  source_type?: string;
  url?: string;
}

interface QaMessage {
  role: "user" | "assistant";
  content: string;
  evidence?: EvidenceItem[];
  grounding?: GroundingStatus;
  supplementNote?: string;
}

interface ActiveSeekState {
  bvid: string;
  title: string;
  startTime: number;
  timeLabel: string;
  text: string;
  ref?: number;
}

const NODE_TYPE_LABELS: Record<string, string> = {
  topic: "主题",
  concept: "概念",
  method: "方法",
  tool: "工具",
  task: "任务",
};

const FALLBACK_HOT_CONCEPTS = ["深度学习", "卷积神经网络", "二部图", "凯撒密码", "Ook密码"];

const INTERNAL_ORCHESTRATION_RE = /(执行\s*Sense\s*→\s*Decide\s*→\s*Act|Agent\s*编排引擎)/;
const PIPELINE_INSTRUCTION_RE = /用户指令[:：]\s*([^\n]+)/;
const DECISION_WRAPPER_RE = /用户想做的决策问题是[:：]\s*「([^」]+)」/;

/**
 * 旧版「Agent 管线 / 智慧决策」把整段编排提示词当作问题发给了 /agent/ask，
 * 于是这些提示词被存进对话历史。展示前还原为用户真正问的那句话，避免把
 * 内部 Prompt 暴露在「知识库问答」里。
 */
function sanitizeStoredUserMessage(content: string): string {
  const text = (content || "").trim();
  if (!text) return "";
  if (INTERNAL_ORCHESTRATION_RE.test(text)) {
    const hit = text.match(PIPELINE_INSTRUCTION_RE);
    return hit?.[1]?.trim() ?? "";
  }
  const wrapped = text.match(DECISION_WRAPPER_RE);
  if (wrapped?.[1] && text.includes("当前情景")) return wrapped[1].trim();
  return text;
}

export default function QaPage() {
  return (
    <Suspense>
      <QaContent />
    </Suspense>
  );
}

function QaContent() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") || "";
  const initialMode = searchParams.get("mode") === "ask" || searchParams.get("tab") === "ask" ? "ask" : "search";
  const { sessionId, userName, scopeKey } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [tab, setTab] = useState<QaTab>(initialMode);

  // 搜索状态
  const [query, setQuery] = useState(initialQuery);
  const [searchTab, setSearchTab] = useState<SearchTypeTab>("all");
  const [results, setResults] = useState<{
    nodes: SearchNodeHit[];
    videos: SearchVideoHit[];
    segments: SearchSegmentHit[];
  } | null>(null);
  const [searching, setSearching] = useState(false);

  // 问答与跳播状态
  const [messages, setMessages] = useState<QaMessage[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [hotConcepts, setHotConcepts] = useState<string[]>([]);
  const [hasKnowledge, setHasKnowledge] = useState(false);
  const [activeSeek, setActiveSeek] = useState<ActiveSeekState | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const doSearch = useCallback(
    async (rawQ: string, sidOverride?: string | null) => {
      const q = rawQ.trim();
      if (!q) return;
      const sid = sidOverride ?? sessionId ?? "";
      setSearching(true);
      try {
        const resp = await fetch(
          `${API_BASE_URL}/search?q=${encodeURIComponent(q)}&type=all&limit=20&session_id=${encodeURIComponent(sid)}`
        );
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        setResults({
          nodes: Array.isArray(data.nodes) ? data.nodes : [],
          videos: Array.isArray(data.videos) ? data.videos : [],
          segments: Array.isArray(data.segments) ? data.segments : [],
        });
      } catch {
        setResults({ nodes: [], videos: [], segments: [] });
      } finally {
        setSearching(false);
      }
    },
    [sessionId]
  );

  // ?q= 直达检索（兼容语音指令「搜索 XXX」）
  useEffect(() => {
    const q = searchParams.get("q");
    if (!q) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setTab("search");
      setQuery(q);
      if (sessionId) void doSearch(q, sessionId);
    });
    return () => {
      cancelled = true;
    };
  }, [searchParams, sessionId, doSearch]);

  // 加载问答建议与历史对话（与共享知识库联动）
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setMessages([]);
      setConversationId(null);
      setSuggestions([]);
      setHasKnowledge(false);
      setActiveSeek(null);
    });
    if (!sessionId) {
      return () => {
        cancelled = true;
      };
    }

    fetch(`${API_BASE_URL}/tree/graph?session_id=${encodeURIComponent(sessionId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const nodes = Array.isArray(data.nodes) ? data.nodes : [];
        if (nodes.length > 0) {
          setHasKnowledge(true);
          const conceptNodes = nodes.filter((n: { node_type?: string }) => n.node_type === "concept");
          const concepts = (conceptNodes.length > 0 ? conceptNodes : nodes).slice(0, 8);
          setHotConcepts(Array.from(new Set(concepts.map((c: { name: string }) => c.name))).slice(0, 8) as string[]);
          const dynamic = concepts.slice(0, 5).map((c: { name: string }) => `请详细解释「${c.name}」这个概念`);
          if (dynamic.length >= 2) {
            dynamic.push(`总结${userName || "我"}的知识库中有哪些核心知识点`);
          }
          setSuggestions(
            dynamic.length > 0
              ? dynamic
              : ["我的知识库中有哪些核心概念", "根据我的收藏视频推荐学习路径", "列出置信度最高的知识点"]
          );
        }
      })
      .catch(() => {});

    fetch(`${API_BASE_URL}/agent/conversations?session_id=${encodeURIComponent(sessionId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const convs = data.conversations || data || [];
        if (Array.isArray(convs) && convs.length > 0 && Array.isArray(convs[0].messages)) {
          if (typeof convs[0].id === "number") {
            setConversationId(convs[0].id);
          }
          setMessages(
            convs[0].messages
              .map((m: { role: "user" | "assistant"; content: string }) => ({
                role: m.role,
                content: m.role === "user" ? sanitizeStoredUserMessage(m.content) : m.content,
              }))
              .filter((m: QaMessage) => m.content.trim().length > 0)
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, scopeKey, userName]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const jumpToEvidence = (ev: EvidenceItem) => {
    if (!ev.bvid) return;
    setActiveSeek({
      bvid: ev.bvid,
      title: ev.video_title || ev.bvid,
      startTime: Number(ev.start_time) || 0,
      timeLabel: ev.time || formatSeconds(ev.start_time),
      text: ev.text || "",
      ref: ev.ref,
    });
  };

  const sendQuestion = async (overrideText?: string) => {
    const q = (overrideText ?? askInput).trim();
    if (!q || asking) return;
    if (!overrideText) setAskInput("");
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setAsking(true);
    try {
      const res = await evidenceApi.ask(q, sessionId, conversationId);
      if (typeof res.conversation_id === "number" && res.conversation_id > 0) {
        setConversationId(res.conversation_id);
      }
      const evList = Array.isArray(res.evidence) ? res.evidence : [];
      const grounding = resolveGroundingStatus(res);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.answer || "抱歉，暂未在知识库中找到相关回答。",
          evidence: evList,
          grounding,
          supplementNote: res.supplement_note,
        },
      ]);
      if (evList.length > 0 && grounding !== "insufficient") {
        dispatchBuddyEvent({
          event: "EVIDENCE_LOCATED",
          emotion: "located",
          speech_text: `命中 ${evList.length} 条视频证据，点击 [1] 可原片跳播`,
        });
      } else {
        dispatchBuddyEvent({
          event: "EVIDENCE_INSUFFICIENT",
          emotion: "insufficient",
          speech_text: "知识库命中片段较少，建议补充编译相关视频",
        });
      }
    } catch {
      try {
        const fallback = await agentApi.ask(q, sessionId);
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: fallback.answer || "抱歉，暂未在知识库中找到相关回答。",
            evidence: [],
            grounding: "insufficient",
          },
        ]);
        dispatchBuddyEvent({
          event: "EVIDENCE_INSUFFICIENT",
          emotion: "insufficient",
          speech_text: "已为你切到常规问答回复",
        });
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: "请求失败，请检查模型服务或稍后重试。",
            evidence: [],
            grounding: "insufficient",
          },
        ]);
      }
    } finally {
      setAsking(false);
    }
  };

  useAgentCommand("/qa", (cmd) => {
    const q = (cmd.payload?.question || cmd.payload?.q || "").trim();
    if (cmd.action === "qa_search" || cmd.payload?.tab === "search") {
      setTab("search");
      if (q) {
        setQuery(q);
        void doSearch(q);
      }
      return;
    }
    if (cmd.action === "qa_ask" || cmd.action === "auto" || cmd.payload?.tab === "ask") {
      setTab("ask");
      if (q) {
        setAskInput(q);
        void sendQuestion(q);
      }
    }
  });

  const askAboutConcept = (conceptName: string) => {
    setTab("ask");
    void sendQuestion(`请结合我的知识库详细解释「${conceptName}」及其视频证据`);
  };

  const nodes = results?.nodes || [];
  const videos = results?.videos || [];
  const segments = results?.segments || [];
  const totalCount = nodes.length + videos.length + segments.length;

  const actions = (
    <div className="feature-seg-tabs" role="tablist" aria-label="检索与问答模式">
      <button
        type="button"
        role="tab"
        aria-selected={tab === "search"}
        className={`feature-seg-tab ${tab === "search" ? "is-active" : ""}`}
        onClick={() => setTab("search")}
      >
        跨视频检索
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === "ask"}
        className={`feature-seg-tab ${tab === "ask" ? "is-active" : ""}`}
        onClick={() => setTab("ask")}
      >
        知识库问答
      </button>
    </div>
  );

  return (
    <FeatureShell title="知识检索与问答" subtitle="跨视频语义检索与带原片跳播的证据答疑" actions={actions}>
      <div className="feature-container">
        {tab === "search" ? (
          <div className="qa-search-wrap">
            <div className="qa-search-bar">
              <input
                type="text"
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void doSearch(query)}
                placeholder="输入关键词搜索知识节点、概念或收藏视频..."
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={searching || !query.trim()}
                onClick={() => void doSearch(query)}
              >
                {searching ? "检索中..." : "搜索"}
              </button>
            </div>

            {results && (
              <div className="qa-filter-row">
                {(
                  [
                    ["all", `全部 (${totalCount})`],
                    ["nodes", `知识节点 (${nodes.length})`],
                    ["videos", `课程 / 笔记 (${videos.length})`],
                    ["segments", `命中片段 (${segments.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`qa-filter-chip ${searchTab === key ? "is-active" : ""}`}
                    onClick={() => setSearchTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {results && !searching && (
              <div className="qa-results">
                {(searchTab === "all" || searchTab === "nodes") && nodes.length > 0 && (
                  <section className="qa-result-section">
                    <h3>知识节点 ({nodes.length})</h3>
                    <div className="qa-card-list">
                      {nodes.map((n) => (
                        <article key={n.id} className="qa-hit-card">
                          <div className="qa-hit-head">
                            <span className={`node-type-pill pill-${n.node_type || "concept"}`}>
                              {NODE_TYPE_LABELS[n.node_type || "concept"] || n.node_type || "概念"}
                            </span>
                            <Link href={`/node/${n.id}`} className="qa-hit-title">
                              {n.name}
                            </Link>
                          </div>
                          {n.definition && <p className="qa-hit-desc">{n.definition.slice(0, 140)}</p>}
                          <div className="qa-hit-links">
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => askAboutConcept(n.name)}>
                              向小析追问
                            </button>
                            <Link href={`/node/${n.id}`} className="btn btn-sm btn-outline">
                              节点详情
                            </Link>
                            <Link href={`/plan?target=${encodeURIComponent(n.name)}`} className="btn btn-sm btn-outline">
                              生成学习路径
                            </Link>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {(searchTab === "all" || searchTab === "videos") && videos.length > 0 && (
                  <section className="qa-result-section">
                    <h3>关联课程 / 笔记 ({videos.length})</h3>
                    <div className="qa-card-list">
                      {videos.map((v) => {
                        const externalHref = v.source_url || v.url;
                        const isBili = (v.source_type || "bilibili") === "bilibili";
                        return (
                          <article key={v.bvid} className="qa-hit-card">
                            <div className="qa-hit-head">
                              <Link href={`/video/${v.bvid}`} className="qa-hit-title">
                                {v.title}
                              </Link>
                            </div>
                            <div className="qa-hit-meta">
                              {v.owner_name && <span>UP: {v.owner_name}</span>}
                              {!isBili && v.source_type && <span>来源: {v.source_type}</span>}
                              {(v.knowledge_node_count ?? 0) > 0 && <span>{v.knowledge_node_count} 个知识点</span>}
                            </div>
                            <div className="qa-hit-links">
                              <Link href={`/video/${v.bvid}`} className="btn btn-sm btn-outline">
                                查看知识拆解
                              </Link>
                              {externalHref && (
                                <a
                                  href={externalHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn btn-sm btn-outline"
                                >
                                  {isBili ? "前往 B 站观看" : "打开原网页 ↗"}
                                </a>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {(searchTab === "all" || searchTab === "segments") && segments.length > 0 && (
                  <section className="qa-result-section">
                    <h3>命中片段 ({segments.length})</h3>
                    <div className="qa-card-list">
                      {segments.map((seg, idx) => (
                        <article key={`${seg.bvid}-${idx}`} className="qa-hit-card">
                          <div className="qa-hit-head">
                            <span className="node-type-pill pill-concept">
                              {seg.source_type || "片段"}
                            </span>
                            <Link href={`/video/${seg.bvid}`} className="qa-hit-title">
                              {seg.title || seg.bvid}
                            </Link>
                          </div>
                          <p className="qa-hit-desc">{seg.content_preview}</p>
                          <div className="qa-hit-links">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setTab("ask");
                                void sendQuestion(`请结合「${seg.title || seg.bvid}」中的以下内容解答核心要点：${seg.content_preview.slice(0, 140)}`);
                              }}
                            >
                              基于片段向小析提问
                            </button>
                            <Link href={`/video/${seg.bvid}`} className="btn btn-sm btn-outline">
                              查看全文与图谱
                            </Link>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {totalCount === 0 && (
                  <div className="qa-empty-box">
                    <strong>未找到匹配内容</strong>
                    <p>试试其他关键词，或先去「视频编译」添加视频进入共享知识库。</p>
                  </div>
                )}
              </div>
            )}

            {!results && !searching && (
              <div className="qa-empty-box">
                <strong>跨视频知识检索</strong>
                <p>输入概念、术语或课程标题，一键定位对应知识节点、学习路径与原视频片段。</p>
                <div className="lx-prompt-chips" style={{ justifyContent: "center", marginTop: 14 }}>
                  {(hotConcepts.length > 0 || (sessionId && sessionId.startsWith("demo_"))) ? (
                    <>
                      <span className="lx-muted-note" style={{ alignSelf: "center" }}>热门知识点：</span>
                      {(hotConcepts.length > 0 ? hotConcepts : FALLBACK_HOT_CONCEPTS).map((name) => (
                        <button
                          key={name}
                          type="button"
                          className="lx-chip"
                          onClick={() => {
                            setQuery(name);
                            void doSearch(name);
                          }}
                        >
                          {name}
                        </button>
                      ))}
                    </>
                  ) : (
                    <span className="lx-muted-note">
                      导入或编译你的个人课程后，这里会自动显示你的高频概念检索标签。
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className={`qa-ask-layout ${activeSeek ? "has-player" : ""}`}>
            <div className="qa-ask-shell">
              <div className="qa-ask-messages">
                {messages.length === 0 && (
                  <div className="qa-ask-welcome">
                    <div className="qa-ask-mascot">
                      <BuddyCharacter size={120} />
                    </div>
                    <h3>你好！我是小析</h3>
                    <p>
                      {hasKnowledge
                        ? `已连接 ${userName || "你"} 的共享知识库，回答将标注依据等级并支持点击 [1][2] 秒级跳播原片。`
                        : "已准备就绪，随时向我提问（编译视频后回答会附带可跳播的原片证据）。"}
                    </p>
                    {suggestions.length > 0 && (
                      <div className="qa-suggestions">
                        {suggestions.map((s, i) => (
                          <button key={i} type="button" className="qa-suggest-btn" onClick={() => void sendQuestion(s)}>
                            {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {messages.map((m, i) => {
                  const groundingMeta = m.grounding ? GROUNDING_META[m.grounding] : null;
                  const evList = m.evidence || [];
                  return (
                    <div key={i} className={`qa-msg qa-msg--${m.role}`}>
                      <div className="qa-msg-bubble">
                        {m.role === "assistant" ? (
                          <>
                            {groundingMeta && (
                              <div className="qa-msg-top-meta">
                                <span
                                  className={`qa-grounding-pill is-${groundingMeta.tone}`}
                                  title={groundingMeta.hint}
                                >
                                  {groundingMeta.label}
                                </span>
                                <span className="qa-grounding-hint">{groundingMeta.hint}</span>
                              </div>
                            )}

                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a: ({ href, children, ...props }) => {
                                  if (href?.startsWith("#zhixi-cite-")) {
                                    const refNum = Number(href.replace("#zhixi-cite-", ""));
                                    const ev = evList.find((item) => item.ref === refNum) ?? evList[refNum - 1];
                                    return (
                                      <button
                                        type="button"
                                        className="qa-cite-pill"
                                        disabled={!ev}
                                        title={ev ? `跳播：${ev.video_title} · ${ev.time}` : "暂无关联视频片段"}
                                        onClick={() => ev && jumpToEvidence(ev)}
                                      >
                                        [{refNum}]
                                      </button>
                                    );
                                  }
                                  return (
                                    <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
                                      {children}
                                    </a>
                                  );
                                },
                              }}
                            >
                              {linkifyCitations(formatReadableMath(m.content))}
                            </ReactMarkdown>

                            {m.supplementNote && (
                              <div className="qa-supplement-box">
                                <strong>补充说明</strong>
                                <span>{m.supplementNote}</span>
                              </div>
                            )}

                            {evList.length > 0 && (
                              <div className="qa-ev-strip">
                                {evList.map((ev, idx) => (
                                  <button
                                    key={`${ev.bvid}_${ev.start_time}_${idx}`}
                                    type="button"
                                    className="qa-ev-card"
                                    onClick={() => jumpToEvidence(ev)}
                                  >
                                    <div className="qa-ev-card-head">
                                      <span className="qa-cite-pill">[{ev.ref || idx + 1}]</span>
                                      <span className="qa-ev-time">▶ {ev.time || formatSeconds(ev.start_time)}</span>
                                    </div>
                                    <strong className="qa-ev-title">{ev.video_title}</strong>
                                    {ev.text && <p className="qa-ev-text">{ev.text.slice(0, 90)}</p>}
                                  </button>
                                ))}
                              </div>
                            )}
                          </>
                        ) : (
                          m.content
                        )}
                      </div>
                    </div>
                  );
                })}
                {asking && <div className="qa-thinking">小析正在检索原片证据并组织回答...</div>}
                <div ref={chatEndRef} />
              </div>

              {messages.length > 0 && (
                <div className="qa-ask-quick-row">
                  {suggestions.slice(0, 2).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="lx-chip"
                      disabled={asking}
                      onClick={() => void sendQuestion(s)}
                    >
                      {s}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="lx-chip"
                    style={{ marginLeft: "auto" }}
                    disabled={asking}
                    onClick={() => {
                      setMessages([]);
                      setConversationId(null);
                      setActiveSeek(null);
                    }}
                  >
                    清空当前视图
                  </button>
                </div>
              )}

              <div className="qa-ask-input-bar">
                <input
                  type="text"
                  className="input"
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void sendQuestion()}
                  placeholder="输入你想追问的知识点或概念..."
                  disabled={asking}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={asking || !askInput.trim()}
                  onClick={() => void sendQuestion()}
                >
                  发送
                </button>
              </div>
            </div>

            {activeSeek && (
              <aside className="qa-player-panel" aria-label="原片证据跳播">
                <div className="qa-player-head">
                  <div>
                    <strong>
                      {activeSeek.ref ? `[${activeSeek.ref}] ` : ""}
                      {activeSeek.title}
                    </strong>
                    <span>定位至 {activeSeek.timeLabel}</span>
                  </div>
                  <button
                    type="button"
                    className="dock-close"
                    aria-label="关闭播放器"
                    onClick={() => setActiveSeek(null)}
                  >
                    ✕
                  </button>
                </div>
                <VideoPlayer
                  key={`${activeSeek.bvid}_${activeSeek.startTime}`}
                  bvid={activeSeek.bvid}
                  title={activeSeek.title}
                  startTime={activeSeek.startTime}
                  autoPlay
                />
                {activeSeek.text && (
                  <div className="qa-player-quote">
                    <small>对应字幕/原话片段</small>
                    <p>{activeSeek.text}</p>
                  </div>
                )}
              </aside>
            )}
          </div>
        )}
      </div>
    </FeatureShell>
  );
}
