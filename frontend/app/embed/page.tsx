"use client";

import { Suspense, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import VideoPlayer from "@/components/VideoPlayer";
import {
  agentApi,
  authApi,
  evidenceApi,
  EvidenceItem,
  GroundingStatus,
  ImportUrlResponse,
  knowledgeApi,
} from "@/lib/api";
import { formatSeconds, GROUNDING_META, linkifyCitations, resolveGroundingStatus } from "@/lib/evidence";
import { setAuthSession, useAuthSession } from "@/lib/session";

type EmbedTab = "qa" | "import";

interface EmbedMsg {
  role: "user" | "assistant";
  content: string;
  evidence?: EvidenceItem[];
  grounding?: GroundingStatus;
}

export default function EmbedPage() {
  return (
    <Suspense>
      <EmbedContent />
    </Suspense>
  );
}

function EmbedContent() {
  const searchParams = useSearchParams();
  const bvidParam = searchParams.get("bvid") || "";
  const titleParam = searchParams.get("title") || "";
  const sessionParam = searchParams.get("session_id") || "";
  const { sessionId } = useAuthSession();
  const activeSid = sessionParam || sessionId || "";

  const [tab, setTab] = useState<EmbedTab>("qa");
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState("");

  // 问答状态
  const [messages, setMessages] = useState<EmbedMsg[]>([]);
  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [seekClip, setSeekClip] = useState<{ bvid: string; title: string; startTime: number } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // 导入状态
  const [urlInput, setUrlInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResult, setImportResult] = useState<ImportUrlResponse | null>(null);

  const handleDemoConnect = async () => {
    setDemoLoading(true);
    setDemoError("");
    try {
      const res = await authApi.loginAsDemo();
      setAuthSession(res.session_id, res.user_info.uname);
    } catch {
      setDemoError("演示会话连接失败，请确认知析后端服务已启动后重试。");
    } finally {
      setDemoLoading(false);
    }
  };

  const ask = async (preset?: string) => {
    const q = (preset ?? askInput).trim();
    if (!q || asking || !activeSid) return;
    if (!preset) setAskInput("");
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setAsking(true);
    try {
      const res = await evidenceApi.ask(q, activeSid);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.answer || "暂未检索到对应内容。",
          evidence: Array.isArray(res.evidence) ? res.evidence : [],
          grounding: resolveGroundingStatus(res),
        },
      ]);
    } catch {
      try {
        const fb = await agentApi.ask(q, activeSid);
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: fb.answer || "暂未找到相关回答。", evidence: [], grounding: "insufficient" },
        ]);
      } catch {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: "请求失败，请检查网络或模型配置。", evidence: [], grounding: "insufficient" },
        ]);
      }
    } finally {
      setAsking(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  };

  const handleImport = async () => {
    const u = urlInput.trim();
    if (!u || !activeSid || importing) return;
    setImporting(true);
    setImportError("");
    setImportResult(null);
    try {
      const res = await knowledgeApi.importUrl(u, activeSid);
      setImportResult(res);
      setUrlInput("");
    } catch (e: unknown) {
      setImportError(e instanceof Error ? e.message : "导入失败，请确认链接格式（支持 B站 / 知乎 / 小红书）");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="embed-shell">
      <header className="embed-header">
        <div className="embed-brand">
          <span className="embed-logo" role="img" aria-label="知析 ZhiXi" />
          <div className="embed-brand-text">
            <strong>知析伴学</strong>
            <span>{titleParam || bvidParam || "轻量嵌入式知识助手"}</span>
          </div>
        </div>
        <Link href="/graph" target="_blank" rel="noopener noreferrer" className="embed-open-full">
          打开完整版 ›
        </Link>
      </header>

      {!activeSid ? (
        <div className="embed-auth-box">
          <strong>未连接知识库会话</strong>
          <p>请传入 `?session_id=`，或直接点击下方体验共享演示知识库。</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleDemoConnect()} disabled={demoLoading}>
            {demoLoading ? "连接中..." : "一键演示体验"}
          </button>
          {demoError && (
            <p role="alert" style={{ marginTop: 10, color: "var(--danger)", fontSize: 13 }}>
              {demoError}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="embed-tabs" role="tablist" aria-label="伴学模式切换">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "qa"}
              className={`embed-tab ${tab === "qa" ? "is-active" : ""}`}
              onClick={() => setTab("qa")}
            >
              证据问答
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "import"}
              className={`embed-tab ${tab === "import" ? "is-active" : ""}`}
              onClick={() => setTab("import")}
            >
              快捷导入
            </button>
          </div>

          {tab === "qa" ? (
            <div className="embed-qa-body">
              {seekClip && (
                <div className="embed-player-box">
                  <div className="embed-player-head">
                    <span>
                      ▶ {seekClip.title} · {formatSeconds(seekClip.startTime)}
                    </span>
                    <button type="button" onClick={() => setSeekClip(null)}>
                      收起
                    </button>
                  </div>
                  <VideoPlayer
                    key={`${seekClip.bvid}_${seekClip.startTime}`}
                    bvid={seekClip.bvid}
                    title={seekClip.title}
                    startTime={seekClip.startTime}
                    autoPlay
                  />
                </div>
              )}

              <div className="embed-messages">
                {messages.length === 0 && (
                  <div className="embed-welcome">
                    <p>基于共享知识库为你解答，点击引用角标即可定位原片。</p>
                    <div className="embed-chips">
                      {[
                        titleParam ? `总结「${titleParam}」的核心要点` : "总结知识库核心概念",
                        "有哪些容易混淆的关键知识点？",
                      ].map((q) => (
                        <button key={q} type="button" onClick={() => void ask(q)}>
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m, idx) => {
                  const meta = m.grounding ? GROUNDING_META[m.grounding] : null;
                  const evList = m.evidence || [];
                  return (
                    <div key={idx} className={`embed-msg is-${m.role}`}>
                      {m.role === "assistant" ? (
                        <>
                          {meta && <span className={`qa-grounding-pill is-${meta.tone}`}>{meta.label}</span>}
                          <div className="embed-md">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a: ({ href, children, ...props }) => {
                                  if (href?.startsWith("#zhixi-cite-")) {
                                    const num = Number(href.replace("#zhixi-cite-", ""));
                                    const ev = evList.find((x) => x.ref === num) ?? evList[num - 1];
                                    return (
                                      <button
                                        type="button"
                                        className="qa-cite-pill"
                                        disabled={!ev}
                                        onClick={() =>
                                          ev &&
                                          setSeekClip({
                                            bvid: ev.bvid,
                                            title: ev.video_title || ev.bvid,
                                            startTime: Number(ev.start_time) || 0,
                                          })
                                        }
                                      >
                                        [{num}]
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
                              {linkifyCitations(m.content)}
                            </ReactMarkdown>
                          </div>
                          {evList.length > 0 && (
                            <div className="embed-ev-list">
                              {evList.slice(0, 4).map((ev, eIdx) => (
                                <button
                                  key={`${ev.bvid}_${eIdx}`}
                                  type="button"
                                  className="embed-ev-chip"
                                  onClick={() =>
                                    setSeekClip({
                                      bvid: ev.bvid,
                                      title: ev.video_title || ev.bvid,
                                      startTime: Number(ev.start_time) || 0,
                                    })
                                  }
                                >
                                  [{ev.ref || eIdx + 1}] {ev.video_title} · {ev.time || formatSeconds(ev.start_time)}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        m.content
                      )}
                    </div>
                  );
                })}
                {asking && <div className="qa-thinking">正在检索证据...</div>}
                <div ref={endRef} />
              </div>

              <div className="embed-input-bar">
                <input
                  type="text"
                  className="input"
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void ask()}
                  placeholder="围绕当前课程提问..."
                  disabled={asking}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void ask()} disabled={asking || !askInput.trim()}>
                  发送
                </button>
              </div>
            </div>
          ) : (
            <div className="embed-import-body">
              <p className="embed-import-hint">粘贴 B站 / 知乎 / 小红书链接，自动抽取结构化知识点写入当前知识库。</p>
              <div className="embed-input-bar" style={{ padding: 0, borderTop: "none" }}>
                <input
                  type="text"
                  className="input"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void handleImport()}
                  placeholder="https://www.bilibili.com/video/..."
                  disabled={importing}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleImport()}
                  disabled={importing || !urlInput.trim()}
                >
                  {importing ? "导入中..." : "导入"}
                </button>
              </div>

              {importError && <div className="import-error" style={{ marginTop: 10 }}>{importError}</div>}

              {importResult && (
                <div className="import-result" style={{ marginTop: 12 }}>
                  <div className="import-result-icon">✓</div>
                  <div className="import-result-info">
                    <strong>{importResult.title}</strong>
                    <div className="import-result-meta">
                      <span>{importResult.segment_count} 段落</span>
                      <span>{importResult.node_count} 知识点</span>
                    </div>
                    <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
                      <Link href="/graph" target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline">
                        查看知识图谱
                      </Link>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab("qa")}>
                        直接提问
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
