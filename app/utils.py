"""
BiliMind 共享工具函数
"""
import zlib
from typing import Any, Optional
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models import UserSession, UserCollection


def owner_scope_clause(
    model: Any,
    owner_mid: Optional[int],
    session_id: Optional[str] = None,
    *,
    mid_col: str = "owner_mid",
):
    """构建多租户归属过滤条件：优先匹配 owner_mid，同时兼容历史同会话且 owner_mid 为 NULL 的记录。"""
    col = getattr(model, mid_col)
    if owner_mid is not None:
        if session_id:
            return or_(col == owner_mid, and_(col.is_(None), model.session_id == session_id))
        return col == owner_mid
    if session_id:
        return model.session_id == session_id
    return None


def derive_isolated_owner_mid(identity_key: str) -> int:
    """为非演示、非纯 B 站登录账号派生稳定且与 0 / 正整数 B 站 UID 完全隔离的负整数 owner_mid。"""
    digest = zlib.crc32((identity_key or "anonymous").encode("utf-8")) & 0x3FFFFFFF
    return -(100_000 + digest)


def extract_bili_uid(cookies: Optional[dict], user_info: Optional[dict] = None) -> int:
    """提取真实 B 站正整数 UID（未绑定时返回 0，绝不把负数隔离 ID 当成 B 站 UID）。"""
    if isinstance(cookies, dict):
        raw_dede = str(cookies.get("DedeUserID") or "").strip()
        if raw_dede.isdigit() and int(raw_dede) > 0:
            return int(raw_dede)
    if isinstance(user_info, dict):
        for key in ("bili_uid", "mid"):
            val = user_info.get(key)
            try:
                num = int(val) if val is not None else 0
            except (TypeError, ValueError):
                num = 0
            if num > 0:
                return num
    return 0


async def resolve_owner_mid(db: AsyncSession, session_id: Optional[str]) -> Optional[int]:
    """从 session_id 解析数据隔离归属 ID (owner_mid)

    - demo_session 独占 owner_mid = 0。
    - 真实 B 站用户返回其正整数 mid。
    - 华为 OAuth / 本地独立账号返回稳定的负整数 owner_mid（若历史遗留行仍为 0，自动自愈迁移）。
    """
    if not session_id:
        return None
    if session_id == "demo_session":
        return 0
    result = await db.execute(
        select(UserSession).where(UserSession.session_id == session_id)
    )
    db_sess = result.scalar_one_or_none()
    if not db_sess:
        return None

    if db_sess.bili_mid is None or db_sess.bili_mid == 0:
        dede = (db_sess.dedeuserid or "").strip()
        if dede.startswith("huawei:"):
            key = dede
        elif session_id.startswith("huawei_") and (db_sess.bili_uname or "").strip():
            key = f"huawei:{db_sess.bili_uname.strip()}"
        elif (db_sess.bili_uname or "").strip() and db_sess.bili_uname != "演示用户":
            key = f"user:{db_sess.bili_uname.strip()}"
        else:
            key = f"session:{session_id}"
        derived = derive_isolated_owner_mid(key)
        db_sess.bili_mid = derived
        await db.commit()
        return derived

    return int(db_sess.bili_mid)


async def get_favorite_bvids(db: AsyncSession, owner_mid: Optional[int]) -> list[str]:
    """获取用户收藏视频的 bvid 列表

    用于过滤知识树、游戏、学习路径、复习等只应基于收藏视频的模块。
    """
    if owner_mid is None:
        return []
    result = await db.execute(
        select(UserCollection.bvid).where(UserCollection.owner_mid == owner_mid)
    )
    return [row[0] for row in result.fetchall()]
