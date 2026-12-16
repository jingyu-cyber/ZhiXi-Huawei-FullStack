"""
知析 ZhiXi — 底层 SQLite 与 ChromaDB 幂等同步修复脚本

功能：
1. 备份 SQLite 数据库（bilimind.db.bak_sync）。
2. 合并同一华为账号（如 hid72764299）跨历史 OAuth 会话的孤立记录，统一归属到同一个稳定负整数 owner_mid。
3. 回填全表遗留的 NULL owner_mid / data_owner_mid（demo_session -> 0，其余按 session_id -> bili_mid 映射）。
4. 对 srs_records 按 (owner_mid, node_id) 去重，保留最近更新进度。
5. 将全零占位课程目录（00000000-...）从 extraction_status='done' 修正为 'catalog'，避免污染已编译计数与检索。
6. 将所有真实已编译视频/多平台笔记/文献精读幂等同步写入 ChromaDB，解决 SQLite 与向量库脱节。
"""
from __future__ import annotations

import argparse
import gc
import shutil
import sqlite3
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.config import settings
from app.services.rag import RAGService
from app.utils import derive_isolated_owner_mid

PLACEHOLDER_SID = "00000000-0000-0000-0000-000000000000"

OWNER_TABLES = [
    ("segments", "owner_mid"),
    ("knowledge_nodes", "owner_mid"),
    ("knowledge_edges", "owner_mid"),
    ("node_segment_links", "owner_mid"),
    ("concepts", "owner_mid"),
    ("claims", "owner_mid"),
    ("favorite_folders", "owner_mid"),
    ("favorite_videos", "owner_mid"),
    ("srs_records", "owner_mid"),
    ("game_scores", "owner_mid"),
    ("literature_documents", "owner_mid"),
]


def _print_null_audit(cur: sqlite3.Cursor, label: str) -> None:
    print(f"=== SQLite NULL 归属体检 ({label}) ===")
    checks = [("video_cache", "data_owner_mid"), *OWNER_TABLES]
    for tbl, col in checks:
        try:
            cnt = cur.execute(
                f'SELECT COUNT(*) FROM "{tbl}" WHERE "{col}" IS NULL'
            ).fetchone()[0]
            if cnt:
                rows = cur.execute(
                    f'SELECT session_id, COUNT(*) FROM "{tbl}" WHERE "{col}" IS NULL GROUP BY session_id'
                ).fetchall()
                print(f"  {tbl}.{col} NULL={cnt} -> {rows}")
        except sqlite3.OperationalError:
            pass


def consolidate_and_backfill(conn: sqlite3.Connection, dry_run: bool = False) -> dict:
    cur = conn.cursor()
    stats: dict[str, int] = {}

    # 1. 合并 hid72764299 等华为 OAuth 碎片会话到稳定负数 owner_mid
    uname_rows = cur.execute(
        "SELECT DISTINCT bili_uname FROM user_sessions WHERE session_id LIKE 'huawei_%' AND bili_uname IS NOT NULL AND bili_uname != '' AND bili_uname != '华为用户'"
    ).fetchall()
    for (uname,) in uname_rows:
        mids = [
            r[0]
            for r in cur.execute(
                "SELECT bili_mid FROM user_sessions WHERE bili_uname = ? AND bili_mid IS NOT NULL AND bili_mid != 0",
                (uname,),
            ).fetchall()
        ]
        canonical_mid = min(mids) if mids else derive_isolated_owner_mid(f"huawei:{uname}")
        if not dry_run:
            cur.execute(
                "UPDATE user_sessions SET bili_mid = ? WHERE bili_uname = ? AND (bili_mid IS NULL OR bili_mid = 0)",
                (canonical_mid, uname),
            )
            stats[f"user_sessions_unified:{uname}"] = cur.rowcount

    # 2. 构建 session_id -> owner_mid 映射
    sess_to_mid: dict[str, int] = {"demo_session": 0}
    for sid, mid in cur.execute(
        "SELECT session_id, bili_mid FROM user_sessions WHERE bili_mid IS NOT NULL"
    ).fetchall():
        if sid == "demo_session":
            sess_to_mid[sid] = 0
        elif mid != 0:
            sess_to_mid[sid] = int(mid)

    # 3. 回填 video_cache.data_owner_mid 及所有业务表的 owner_mid
    for sid, mid in sess_to_mid.items():
        if dry_run:
            continue
        cur.execute(
            "UPDATE video_cache SET data_owner_mid = ? WHERE session_id = ? AND data_owner_mid IS NULL",
            (mid, sid),
        )
        stats["video_cache_backfilled"] = stats.get("video_cache_backfilled", 0) + cur.rowcount

        for tbl, col in OWNER_TABLES:
            try:
                cur.execute(
                    f'UPDATE "{tbl}" SET "{col}" = ? WHERE session_id = ? AND "{col}" IS NULL',
                    (mid, sid),
                )
                stats[f"{tbl}_backfilled"] = stats.get(f"{tbl}_backfilled", 0) + cur.rowcount
            except sqlite3.OperationalError:
                pass

    # 4. 对 srs_records 按 (owner_mid, node_id) 去重，保留最新进度
    if not dry_run:
        dup_groups = cur.execute(
            "SELECT owner_mid, node_id FROM srs_records WHERE owner_mid IS NOT NULL GROUP BY owner_mid, node_id HAVING COUNT(*) > 1"
        ).fetchall()
        deduped = 0
        for omid, nid in dup_groups:
            ids = [
                r[0]
                for r in cur.execute(
                    "SELECT id FROM srs_records WHERE owner_mid = ? AND node_id = ? ORDER BY repetitions DESC, updated_at DESC, id DESC",
                    (omid, nid),
                ).fetchall()
            ]
            if len(ids) > 1:
                placeholders = ",".join("?" for _ in ids[1:])
                cur.execute(f"DELETE FROM srs_records WHERE id IN ({placeholders})", ids[1:])
                deduped += len(ids) - 1
        stats["srs_records_deduped"] = deduped

    # 5. 将全零占位目录从 extraction_status='done' 改为 'catalog'
    if not dry_run:
        cur.execute(
            """
            UPDATE video_cache
            SET extraction_status = 'catalog'
            WHERE session_id = ?
              AND extraction_status = 'done'
              AND (content IS NULL OR trim(content) = '')
              AND NOT EXISTS (SELECT 1 FROM segments s WHERE s.video_bvid = video_cache.bvid)
              AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.video_bvid = video_cache.bvid)
              AND NOT EXISTS (SELECT 1 FROM node_segment_links l WHERE l.video_bvid = video_cache.bvid)
            """,
            (PLACEHOLDER_SID,),
        )
        stats["placeholder_demoted_to_catalog"] = cur.rowcount
        conn.commit()

    return stats


def sync_chroma_vectors(
    conn: sqlite3.Connection,
    chroma_dir: Path,
    dry_run: bool = False,
) -> dict:
    cur = conn.cursor()
    cur_videos = cur.execute(
        """
        SELECT bvid, title, content, description, source_type, session_id, data_owner_mid
        FROM video_cache
        WHERE extraction_status = 'done'
          AND (session_id IS NULL OR session_id != ?)
        ORDER BY id ASC
        """,
        (PLACEHOLDER_SID,),
    ).fetchall()

    lit_docs = cur.execute(
        "SELECT id, title, summary, content, session_id, owner_mid FROM literature_documents ORDER BY id ASC"
    ).fetchall()

    print(f"=== ChromaDB 同步准备: {len(cur_videos)} 份已编译内容 + {len(lit_docs)} 篇文献 ===")
    if dry_run:
        return {"videos_candidates": len(cur_videos), "lit_candidates": len(lit_docs), "indexed_chunks": 0}

    settings.chroma_persist_directory = str(chroma_dir)
    rag = RAGService()

    indexed_videos = 0
    indexed_chunks = 0

    for idx, (bvid, title, content, desc, src_type, sid, d_mid) in enumerate(cur_videos, 1):
        texts: list[str] = []
        seg_rows = cur.execute(
            "SELECT cleaned_text, raw_text FROM segments WHERE video_bvid = ? ORDER BY segment_index ASC",
            (bvid,),
        ).fetchall()
        for c_txt, r_txt in seg_rows:
            t = (c_txt or r_txt or "").strip()
            if t:
                texts.append(t)

        claim_rows = cur.execute(
            "SELECT statement FROM claims WHERE video_bvid = ? LIMIT 60",
            (bvid,),
        ).fetchall()
        for (stmt,) in claim_rows:
            if stmt and stmt.strip():
                texts.append(stmt.strip())

        if content and content.strip():
            texts.append(content.strip())
        elif desc and desc.strip():
            texts.append(desc.strip())

        eff_sid = sid or ("demo_session" if d_mid == 0 else "shared")
        if texts:
            n = rag.index_compiled_video_texts(
                bvid=bvid,
                title=title or bvid,
                texts=texts,
                session_id=eff_sid,
                owner_mid=d_mid,
                source_type=src_type or "bilibili",
            )
            if n > 0:
                indexed_videos += 1
                indexed_chunks += n
        if idx % 5 == 0:
            gc.collect()

    for doc_id, title, summary, content, sid, owner_mid in lit_docs:
        texts = [t.strip() for t in (summary, content) if t and t.strip()]
        if texts:
            n = rag.index_compiled_video_texts(
                bvid=f"lit_{doc_id}",
                title=f"文献精读 · {title or doc_id}",
                texts=texts,
                session_id=sid or ("demo_session" if owner_mid == 0 else "shared"),
                owner_mid=owner_mid,
                source_type="literature",
            )
            indexed_chunks += n

    total_count = 0
    unique_bvids = 0
    try:
        col = getattr(rag.vectorstore, "_collection", None)
        if col is not None:
            total_count = int(col.count())
            all_meta = col.get(include=["metadatas"], limit=max(total_count, 500)).get("metadatas") or []
            unique_bvids = len({(m or {}).get("bvid") for m in all_meta if (m or {}).get("bvid")})
    except Exception:
        pass

    return {
        "videos_indexed": indexed_videos,
        "chunks_written": indexed_chunks,
        "chroma_total_chunks": total_count,
        "chroma_unique_bvids": unique_bvids,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="知析底层 SQLite 与 ChromaDB 幂等同步")
    parser.add_argument("--db-path", default=str(PROJECT_ROOT / "data" / "bilimind.db"))
    parser.add_argument("--chroma-dir", default=str(PROJECT_ROOT / "data" / "chroma_db"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    db_path = Path(args.db_path)
    chroma_dir = Path(args.chroma_dir)
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite DB 不存在: {db_path}")

    if not args.dry_run:
        backup_path = db_path.with_suffix(".db.bak_sync")
        shutil.copy2(db_path, backup_path)
        print(f"已备份数据库至: {backup_path}")

    conn = sqlite3.connect(str(db_path))
    try:
        cur = conn.cursor()
        _print_null_audit(cur, "同步前")
        sql_stats = consolidate_and_backfill(conn, dry_run=args.dry_run)
        print("SQLite 归属与清洗统计:", sql_stats)
        _print_null_audit(cur, "同步后")
        vec_stats = sync_chroma_vectors(conn, chroma_dir, dry_run=args.dry_run)
        print("ChromaDB 同步结果:", vec_stats)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
