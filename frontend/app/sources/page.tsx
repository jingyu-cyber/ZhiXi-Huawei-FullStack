"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import { useBuddy } from "@/components/BuddyProvider";
import {
  huaweiApi,
  platformApi,
  type LearningPlatformInfo,
  type QRCodeResponse,
  type UrlImportResult,
} from "@/lib/api";
import { useAuthSession, useRequireSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

const PLATFORM_HOME_URLS: Record<string, string> = {
  xiaohongshu: "https://www.xiaohongshu.com/explore",
  douyin: "https://www.douyin.com/",
  mooc: "https://www.icourse163.org/",
  zhihu: "https://www.zhihu.com/",
};

function extractFirstUrl(raw: string): string | null {
  const m = raw.match(/https?:\/\/[^\s"'<>]+/i);
  return m ? m[0] : null;
}

const CLIP_BOOKMARKLET =
  "javascript:(()=>{const t=document.title||'';const c=(document.body&&document.body.innerText||'').trim().slice(0,12000);const payload={type:'ZHIXI_CLIP',title:t,content:c,source_url:location.href};if(window.opener){window.opener.postMessage(payload,'*');alert('已回传至知析剪藏窗！请切回知析标签页点击写入知识库。');}else{navigator.clipboard?.writeText(t+'\\n\\n'+c);alert('已复制页面正文与标题到剪贴板，请切回知析粘贴。');}})();";

const PLATFORM_EXAMPLES: Record<string, string> = {
  xiaohongshu: "粘贴小红书 App「分享 → 复制链接」整段文案（含标题更准确）",
  douyin: "粘贴抖音分享口令或 https://v.douyin.com/... 链接",
  mooc: "https://www.icourse163.org/course/...",
  zhihu: "粘贴知乎文章/回答链接，或连同标题一起的分享文案",
};

const PLATFORM_META: Record<
  LearningPlatformInfo["id"],
  { badge: string; accent: string; icon: string; actionLabel: string }
> = {
  bilibili: {
    badge: "按需扫码连接",
    accent: "#fb7299",
    icon: "📺",
    actionLabel: "扫码连接 B 站",
  },
  xiaohongshu: {
    badge: "图文笔记导入",
    accent: "#ef4444",
    icon: "📕",
    actionLabel: "导入小红书笔记",
  },
  douyin: {
    badge: "口令 / 短链解析",
    accent: "#06b6d4",
    icon: "🎵",
    actionLabel: "导入抖音课程",
  },
  mooc: {
    badge: "高校慕课 + OCR",
    accent: "#10b981",
    icon: "🎓",
    actionLabel: "导入 MOOC 课程",
  },
  zhihu: {
    badge: "专栏与问答精炼",
    accent: "#3b82f6",
    icon: "💡",
    actionLabel: "导入知乎内容",
  },
};

// 状态接口不可用时用于兜底渲染，避免整页只剩一行报错；连接状态一律按未连接展示。
const PLATFORM_FALLBACK: LearningPlatformInfo[] = [
  { id: "bilibili", name: "哔哩哔哩 Bilibili", mode: "qrcode_bind", connected: false, account_name: "", account_uid: "", imported_count: 0, desc: "扫码按需绑定，同步个人收藏夹与分 P 视频进入统一知识库" },
  { id: "xiaohongshu", name: "小红书", mode: "url_import", connected: false, account_name: "", account_uid: "", imported_count: 0, desc: "粘贴分享链接或短链，抽取学习笔记与图谱要点（免扫码）" },
  { id: "douyin", name: "抖音", mode: "url_import", connected: false, account_name: "", account_uid: "", imported_count: 0, desc: "直接粘贴抖音分享口令或短链，自动提取学习课程入库" },
  { id: "mooc", name: "中国大学 MOOC", mode: "url_ocr", connected: false, account_name: "", account_uid: "", imported_count: 0, desc: "粘贴慕课课程链接并搭配讲义精读 / 华为云 OCR 板书识别" },
  { id: "zhihu", name: "知乎专栏 / 问答", mode: "url_import", connected: false, account_name: "", account_uid: "", imported_count: 0, desc: "粘贴知乎专栏文章或精选问答链接，一键沉淀深度知识" },
];

export default function SourcesHubPage() {
  const authed = useRequireSession();
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [platforms, setPlatforms] = useState<LearningPlatformInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // B站站内扫码绑定弹窗态
  const [biliModalOpen, setBiliModalOpen] = useState(false);
  const [biliQr, setBiliQr] = useState<QRCodeResponse | null>(null);
  const [biliStatus, setBiliStatus] = useState<"idle" | "loading" | "waiting" | "scanned" | "confirmed" | "expired" | "error">("idle");
  const [biliMsg, setBiliMsg] = useState("");
  const [biliUnbinding, setBiliUnbinding] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoBindTriggeredRef = useRef(false);

  // 各 URL 导入平台的输入、可选 Cookie 与小窗剪藏状态
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [cookiesMap, setCookiesMap] = useState<Record<string, string>>({});
  const [showCookieBox, setShowCookieBox] = useState<Record<string, boolean>>({});
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<
    Record<string, { ok: boolean; text: string; data?: UrlImportResult }>
  >({});

  // 小窗阅读 / 一键剪藏 / 截图 OCR 入库弹窗态
  const [clipModalOpen, setClipModalOpen] = useState(false);
  const [clipPlatform, setClipPlatform] = useState("xiaohongshu");
  const [clipTitle, setClipTitle] = useState("");
  const [clipUrl, setClipUrl] = useState("");
  const [clipContent, setClipContent] = useState("");
  const [clipSubmitting, setClipSubmitting] = useState(false);
  const [clipOcrLoading, setClipOcrLoading] = useState(false);
  const [clipMsg, setClipMsg] = useState<{ ok: boolean; text: string; data?: UrlImportResult } | null>(null);
  const [bookmarkletCopied, setBookmarkletCopied] = useState(false);

  const stopPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setLoadError("");
    try {
      const res = await platformApi.getStatus(sessionId);
      setPlatforms(res.platforms || []);
    } catch (e) {
      setLoadError(
        e instanceof Error && e.message
          ? e.message
          : "学习平台状态暂时无法获取，请稍后重试"
      );
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!authed || !sessionId) return;
    void refreshStatus();
  }, [authed, sessionId, refreshStatus]);

  useEffect(() => {
    return () => stopPoll();
  }, [stopPoll]);

  useEffect(() => {
    try {
      const next: Record<string, string> = {};
      for (const pid of ["xiaohongshu", "douyin", "mooc", "zhihu"]) {
        const v = localStorage.getItem(`zhixi_platform_cookie_${pid}`);
        if (v) next[pid] = v;
      }
      setCookiesMap(next);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; title?: string; content?: string; source_url?: string } | null;
      if (!data || data.type !== "ZHIXI_CLIP") return;
      if (data.title) setClipTitle(String(data.title));
      if (data.content) setClipContent(String(data.content));
      if (data.source_url) setClipUrl(String(data.source_url));
      setClipModalOpen(true);
      setClipMsg({ ok: true, text: "已从小窗页面接收到标题与正文，确认后点击「立即抽取写入知识库」。" });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const startBiliBind = useCallback(async () => {
    if (!sessionId) return;
    stopPoll();
    setBiliModalOpen(true);
    setBiliStatus("loading");
    setBiliMsg("正在生成 B 站绑定二维码…");
    try {
      const qr = await platformApi.getBiliBindQRCode();
      setBiliQr(qr);
      setBiliStatus("waiting");
      setBiliMsg("请使用手机 B 站 App 扫码（仅绑定到当前知析账号，不切换登录态）");
      pollRef.current = setInterval(async () => {
        try {
          const st = await platformApi.pollBiliBindQRCode(qr.qrcode_key, sessionId);
          if (st.status === "waiting") {
            setBiliStatus("waiting");
          } else if (st.status === "scanned") {
            setBiliStatus("scanned");
            setBiliMsg("已扫码，请在手机上确认绑定…");
          } else if (st.status === "confirmed" && st.bound) {
            stopPoll();
            setBiliStatus("confirmed");
            setBiliMsg(st.message || "B 站绑定成功！");
            dispatchBuddyEvent({
              event: "EVIDENCE_LOCATED",
              speech_text: `已连接 B 站账号${st.account_name ? `「${st.account_name}」` : ""}，现在可以直接同步收藏夹编译啦。`,
            });
            await refreshStatus();
          } else if (st.status === "expired") {
            stopPoll();
            setBiliStatus("expired");
            setBiliMsg("二维码已过期，请刷新重扫");
          }
        } catch {
          // 网络抖动时继续等待下轮轮询
        }
      }, 2200);
    } catch (e) {
      setBiliStatus("error");
      setBiliMsg(e instanceof Error ? e.message : "获取 B 站二维码失败");
    }
  }, [sessionId, stopPoll, dispatchBuddyEvent, refreshStatus]);

  useEffect(() => {
    if (loading || !authed || !sessionId || autoBindTriggeredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("bind") !== "bilibili") return;
    const bili = platforms.find((p) => p.id === "bilibili");
    if (bili && bili.connected) return;
    autoBindTriggeredRef.current = true;
    void startBiliBind();
  }, [loading, authed, sessionId, platforms, startBiliBind]);

  const handleUnbindBili = async () => {
    if (!sessionId || biliUnbinding) return;
    setBiliUnbinding(true);
    try {
      await platformApi.unbindBili(sessionId);
      await refreshStatus();
      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        speech_text: "已解除 B 站扫码绑定，原有知识库内容已完整保留。",
      });
    } finally {
      setBiliUnbinding(false);
    }
  };

  const handleImportUrl = async (platformId: string) => {
    const raw = (inputs[platformId] || "").trim();
    if (!raw || importingId) return;
    const cookieVal = (cookiesMap[platformId] || "").trim();
    setImportingId(platformId);
    setImportFeedback((prev) => ({
      ...prev,
      [platformId]: { ok: true, text: "正在抓取内容并抽取知识点写入图谱（最多等待 120s）…" },
    }));
    try {
      const res = await platformApi.importUrl(raw, sessionId, cookieVal || undefined);
      setImportFeedback((prev) => ({
        ...prev,
        [platformId]: {
          ok: true,
          text: `导入成功：《${res.title}》共抽取 ${res.node_count} 个知识节点 / ${res.segment_count} 段内容`,
          data: res,
        },
      }));
      setInputs((prev) => ({ ...prev, [platformId]: "" }));
      dispatchBuddyEvent({
        event: "REMEDIATION_PASSED",
        speech_text: `已成功导入《${res.title}》，新增 ${res.node_count} 个知识节点。`,
      });
      await refreshStatus();
    } catch (e) {
      setImportFeedback((prev) => ({
        ...prev,
        [platformId]: {
          ok: false,
          text: e instanceof Error ? e.message : "导入失败，可尝试「小窗打开原站 / 正文剪藏」直接写入",
        },
      }));
    } finally {
      setImportingId(null);
    }
  };

  const openSmallWindow = (platformId: string) => {
    const pastedUrl = extractFirstUrl(inputs[platformId] || "");
    const target = pastedUrl || PLATFORM_HOME_URLS[platformId] || "https://www.xiaohongshu.com/";
    window.open(target, "zhixi_clip_win", "width=460,height=780,noopener=no");
  };

  const openClipModal = (platformId: string) => {
    const raw = (inputs[platformId] || "").trim();
    const extracted = extractFirstUrl(raw) || "";
    setClipPlatform(platformId);
    setClipUrl(extracted);
    setClipTitle("");
    setClipContent(raw && !raw.startsWith("http") ? raw : "");
    setClipMsg(null);
    setClipModalOpen(true);
  };

  useAgentCommand("/sources", (cmd) => {
    if (cmd.action === "open_clip" || cmd.action === "auto") {
      openClipModal(cmd.payload?.platform || "xiaohongshu");
    }
  });

  const handleClipOcrFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setClipOcrLoading(true);
    setClipMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const b64 = raw.replace(/^data:[^;]+;base64,/, "");
      if (!b64) {
        setClipOcrLoading(false);
        setClipMsg({ ok: false, text: "图片读取失败，请更换截图重试" });
        return;
      }
      void huaweiApi
        .ocrExtract({ image_base64: b64 })
        .then((res) => {
          const text = (res.text || "").trim();
          if (!text) {
            setClipMsg({ ok: false, text: "截图未识别出文字内容，可手动补充正文。" });
            return;
          }
          setClipContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${text}` : text));
          if (!clipTitle.trim()) {
            setClipTitle(text.split(/\r?\n/)[0].slice(0, 48));
          }
          setClipMsg({ ok: true, text: `华为云 OCR 已识别 ${res.count} 行文字并填入正文框。` });
        })
        .catch((err) => {
          setClipMsg({
            ok: false,
            text: err instanceof Error ? err.message : "华为云 OCR 识别失败，请直接粘贴文字。",
          });
        })
        .finally(() => {
          setClipOcrLoading(false);
        });
    };
    reader.readAsDataURL(file);
  };

  const submitClipImport = async () => {
    if (!clipTitle.trim() || !clipContent.trim() || clipSubmitting) return;
    setClipSubmitting(true);
    setClipMsg({ ok: true, text: "正在写入知识库并抽取概念节点…" });
    try {
      const res = await platformApi.importClip({
        platform: clipPlatform,
        title: clipTitle.trim(),
        content: clipContent.trim(),
        source_url: clipUrl.trim(),
        session_id: sessionId,
      });
      setClipMsg({
        ok: true,
        text: `入库成功：《${res.title}》共生成 ${res.segment_count} 段文本 / ${res.node_count} 个知识点`,
        data: res,
      });
      dispatchBuddyEvent({
        event: "REMEDIATION_PASSED",
        speech_text: `已剪藏入库《${res.title}》，可在检索问答中直接提问。`,
      });
      await refreshStatus();
    } catch (e) {
      setClipMsg({
        ok: false,
        text: e instanceof Error ? e.message : "剪藏写入失败，请稍后重试",
      });
    } finally {
      setClipSubmitting(false);
    }
  };

  const totalImported = platforms.reduce((sum, p) => sum + (p.imported_count || 0), 0);
  const viewPlatforms = platforms.length > 0 ? platforms : loadError ? PLATFORM_FALLBACK : [];
  const statusUnavailable = Boolean(loadError) && platforms.length === 0;

  return (
    <FeatureShell
      title="学习应用中心"
      subtitle="B站扫码与多平台学习源接入"
      actions={
        <div className="lx-dash-top-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void refreshStatus()} disabled={loading}>
            {loading ? "同步中…" : "↻ 刷新状态"}
          </button>
          <Link href="/graph" className="btn btn-primary btn-sm">
            查看知识图谱 ›
          </Link>
        </div>
      }
    >
      <div className="lx-page">
        <section className="lx-card lx-sources-banner">
          <div>
            <span className="lx-card-tag" style={{ background: "rgba(16, 185, 129, 0.14)", color: "#10b981" }}>
              统一多源知识底座
            </span>
            <h2>一个知析账号，连接全网多平台学习资源</h2>
            <p>
              主登录态与外部内容源解耦：你可以在需要同步收藏夹时再按需扫码连接 B 站，也可以直接粘贴小红书、抖音、中国大学 MOOC 或知乎链接，所有知识自动沉淀进同一张 3D 知识图谱与复习队列。
            </p>
          </div>
          <div className="lx-sources-kpis">
            <div className="lx-sources-kpi">
              <strong>{statusUnavailable ? "—" : platforms.length || 5}</strong>
              <span>已上架学习应用</span>
            </div>
            <div className="lx-sources-kpi">
              <strong>{statusUnavailable ? "—" : totalImported}</strong>
              <span>累计接入课程/笔记</span>
            </div>
          </div>
        </section>

        {loadError && (
          <div className="lx-error" role="alert">
            <span>⚠️ {loadError}</span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void refreshStatus()}
              disabled={loading}
            >
              {loading ? "重试中…" : "重试"}
            </button>
          </div>
        )}

        <section className="lx-sources-grid">
          {viewPlatforms.map((plat) => {
            const meta = PLATFORM_META[plat.id] || PLATFORM_META.zhihu;
            const fb = importFeedback[plat.id];
            const isImporting = importingId === plat.id;

            return (
              <article key={plat.id} className="lx-card lx-source-card" data-platform-id={plat.id}>
                <div className="lx-source-head">
                  <div className="lx-source-title">
                    <span className="lx-source-icon" style={{ background: `${meta.accent}1f`, borderColor: `${meta.accent}44` }}>
                      {meta.icon}
                    </span>
                    <div>
                      <h3>{plat.name}</h3>
                      <span className="lx-card-tag" style={{ background: `${meta.accent}18`, color: meta.accent }}>
                        {meta.badge}
                      </span>
                    </div>
                  </div>
                  <span className={`lx-source-status ${plat.connected ? "is-on" : "is-off"}`}>
                    {plat.id === "bilibili"
                      ? plat.connected
                        ? `已绑定 · ${plat.account_name || "B站账号"}`
                        : "未扫码绑定"
                      : `已就绪 · 已入库 ${plat.imported_count} 项`}
                  </span>
                </div>

                <p>{plat.desc}</p>

                {plat.id === "bilibili" ? (
                  <div className="lx-source-actions">
                    <div className="lx-btn-row">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void startBiliBind()}>
                        {plat.connected ? "重新扫码更换 B 站号" : "📱 扫码连接 B 站"}
                      </button>
                      <Link href="/compile" className="btn btn-outline btn-sm">
                        前往视频编译 ›
                      </Link>
                      {plat.connected && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => void handleUnbindBili()}
                          disabled={biliUnbinding}
                        >
                          {biliUnbinding ? "解绑中…" : "解除绑定"}
                        </button>
                      )}
                    </div>
                    <span className="lx-muted-note">
                      当前已累计编译 {plat.imported_count} 个 B 站视频；未扫码时仍可直接粘贴单个 BV 链接编译。
                    </span>
                  </div>
                ) : (
                  <div className="lx-source-actions">
                    <div className="lx-pipe-input-row">
                      <input
                        type="text"
                        className="tree-search"
                        value={inputs[plat.id] || ""}
                        onChange={(e) => setInputs((prev) => ({ ...prev, [plat.id]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && void handleImportUrl(plat.id)}
                        placeholder={PLATFORM_EXAMPLES[plat.id] || "粘贴分享链接"}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isImporting || !(inputs[plat.id] || "").trim()}
                        onClick={() => void handleImportUrl(plat.id)}
                      >
                        {isImporting ? "导入中…" : meta.actionLabel}
                      </button>
                    </div>
                    <div className="lx-btn-row">
                      <button
                        type="button"
                        className="lx-chip"
                        onClick={() => openSmallWindow(plat.id)}
                      >
                        🪟 小窗打开原站 ↗
                      </button>
                      <button
                        type="button"
                        data-testid={`sources-clip-open-${plat.id}`}
                        className="lx-chip"
                        onClick={() => openClipModal(plat.id)}
                      >
                        ✂️ 正文剪藏 / 截图 OCR 入库
                      </button>
                      <button
                        type="button"
                        className="lx-chip"
                        onClick={() =>
                          setShowCookieBox((prev) => ({ ...prev, [plat.id]: !prev[plat.id] }))
                        }
                      >
                        {cookiesMap[plat.id] ? "✓ 已填 Cookie" : "可选 Cookie"}
                      </button>
                    </div>
                    {showCookieBox[plat.id] && (
                      <input
                        type="text"
                        className="tree-search"
                        value={cookiesMap[plat.id] || ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setCookiesMap((prev) => ({ ...prev, [plat.id]: v }));
                          try {
                            localStorage.setItem(`zhixi_platform_cookie_${plat.id}`, v);
                          } catch {
                            // ignore
                          }
                        }}
                        placeholder={`粘贴 ${plat.name} 浏览器 Cookie（仅保存在本地浏览器，用于绕过反爬直抓）`}
                      />
                    )}
                    {plat.id === "mooc" && (
                      <div className="lx-btn-row">
                        <Link href="/studio?tab=literature" className="lx-chip" style={{ textDecoration: "none" }}>
                          📄 慕课讲义 / 论文精读
                        </Link>
                        <Link href="/harmony" className="lx-chip" style={{ textDecoration: "none" }}>
                          🔍 华为云 OCR 板书识别
                        </Link>
                      </div>
                    )}
                    {fb && (
                      <div className={`lx-source-feedback ${fb.ok ? "is-ok" : "is-err"}`}>
                        <span>{fb.text}</span>
                        {fb.data && (
                          <div style={{ display: "flex", gap: 10 }}>
                            <Link href={`/qa?q=${encodeURIComponent(fb.data.title)}`} className="lx-card-cta">
                              去问答检索 →
                            </Link>
                            <Link href="/graph" className="lx-card-cta">
                              去图谱查看 →
                            </Link>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      </div>

      {/* 站内按需扫码绑定 B 站弹窗 */}
      {biliModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            stopPoll();
            setBiliModalOpen(false);
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="扫码连接 B 站账号"
            style={{ width: "min(400px, 92vw)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>扫码连接 B 站账号</h3>
              <button
                type="button"
                className="modal-close"
                aria-label="关闭"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "transparent",
                  color: "var(--text-secondary)",
                  fontSize: 18,
                  lineHeight: 1,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                onClick={() => {
                  stopPoll();
                  setBiliModalOpen(false);
                }}
              >
                ×
              </button>
            </div>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
              {biliStatus === "loading" && <p>正在获取 B 站二维码…</p>}
              {(biliStatus === "waiting" || biliStatus === "scanned") && biliQr?.qrcode_image_base64 && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={biliQr.qrcode_image_base64}
                  alt="B站绑定二维码"
                  width={184}
                  height={184}
                  style={{ borderRadius: 12, border: "1px solid var(--border)", padding: 6, background: "#fff" }}
                />
              )}
              <p className="lx-muted-note" style={{ textAlign: "center", margin: 0 }}>
                {biliMsg}
              </p>
              {(biliStatus === "expired" || biliStatus === "error") && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void startBiliBind()}>
                  重新生成二维码
                </button>
              )}
              {biliStatus === "confirmed" && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    stopPoll();
                    setBiliModalOpen(false);
                  }}
                >
                  完成并同步收藏夹
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 小窗剪藏 / 截图 OCR 直接入库弹窗 */}
      {clipModalOpen && (
        <div className="modal-backdrop" onClick={() => setClipModalOpen(false)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="多平台网页剪藏与 OCR 导入"
            data-testid="sources-clip-modal"
            style={{ width: "min(540px, 94vw)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>小窗剪藏 / 截图 OCR 写入知识库</h3>
              <button
                type="button"
                className="modal-close"
                aria-label="关闭"
                onClick={() => setClipModalOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body" style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => openSmallWindow(clipPlatform)}
                >
                  🪟 小窗打开原网站 ↗
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(CLIP_BOOKMARKLET).then(() => {
                      setBookmarkletCopied(true);
                      setTimeout(() => setBookmarkletCopied(false), 2000);
                    });
                  }}
                >
                  {bookmarkletCopied ? "✓ 已复制小窗剪藏脚本" : "📋 复制一键剪藏书签脚本"}
                </button>
                <label className="btn btn-outline btn-sm" style={{ margin: 0, cursor: "pointer" }}>
                  {clipOcrLoading ? "OCR 识别中…" : "🖼 上传截图 OCR"}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    disabled={clipOcrLoading}
                    onChange={handleClipOcrFile}
                  />
                </label>
              </div>
              <input
                type="text"
                className="input"
                placeholder="笔记 / 课程标题（例如：小红书深度学习笔记）"
                value={clipTitle}
                onChange={(e) => setClipTitle(e.target.value)}
              />
              <input
                type="text"
                className="input"
                placeholder="原链接（可选）"
                value={clipUrl}
                onChange={(e) => setClipUrl(e.target.value)}
              />
              <textarea
                className="input"
                rows={7}
                placeholder="粘贴笔记正文、评论区精华或通过上方「上传截图 OCR / 一键剪藏脚本」自动填入…"
                value={clipContent}
                onChange={(e) => setClipContent(e.target.value)}
              />
              {clipMsg && (
                <div className={`lx-source-feedback ${clipMsg.ok ? "is-ok" : "is-err"}`}>
                  <span>{clipMsg.text}</span>
                  {clipMsg.data && (
                    <div style={{ display: "flex", gap: 10 }}>
                      <Link href={`/qa?q=${encodeURIComponent(clipMsg.data.title)}`} className="lx-card-cta">
                        去问答检索 →
                      </Link>
                      <Link href="/graph" className="lx-card-cta">
                        去图谱查看 →
                      </Link>
                    </div>
                  )}
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingBottom: 76 }}>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setClipModalOpen(false)}>
                  关闭
                </button>
                <button
                  type="button"
                  data-testid="sources-clip-submit-btn"
                  className="btn btn-primary btn-sm"
                  disabled={clipSubmitting || !clipTitle.trim() || !clipContent.trim()}
                  onClick={() => void submitClipImport()}
                >
                  {clipSubmitting ? "写入中…" : "立即抽取写入知识库"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </FeatureShell>
  );
}
