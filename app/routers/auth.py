"""
BiliMind 知识树导航系统

认证路由 - 处理 B站登录
"""
from fastapi import APIRouter, HTTPException, Query, Depends
from fastapi.responses import HTMLResponse, RedirectResponse
from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.config import settings
from app.database import get_db, get_db_context
from app.models import LocalAccount, QRCodeResponse, LoginStatusResponse, UserSession as UserSessionModel, VideoCache
from app.services.bilibili import BilibiliService
from datetime import datetime, timedelta, timezone
from pydantic import BaseModel
from urllib.parse import urlencode
import base64
import hashlib
import hmac
import html
import httpx
import io
import json
import qrcode
import secrets
import uuid

router = APIRouter(prefix="/auth", tags=["认证"])

# 临时存储登录会话（生产环境应使用 Redis）
login_sessions = {}
huawei_login_states = {}


@router.get("/qrcode", response_model=QRCodeResponse)
async def generate_qrcode():
    """
    生成登录二维码
    
    返回二维码 key 和 base64 编码的二维码图片
    """
    bili = BilibiliService()
    try:
        result = await bili.generate_qrcode()

        # 存储会话
        login_sessions[result["qrcode_key"]] = {
            "status": "waiting"
        }

        return QRCodeResponse(
            qrcode_key=result["qrcode_key"],
            qrcode_url=result["qrcode_url"],
            qrcode_image_base64=result["qrcode_image_base64"]
        )
    except httpx.TimeoutException as e:
        logger.warning(f"生成 B站二维码超时: {e}")
        raise HTTPException(status_code=504, detail="连接 B站二维码服务超时，请稍后重试")
    except Exception as e:
        logger.error(f"生成二维码失败: {e}")
        raise HTTPException(status_code=502, detail=f"生成二维码失败: {str(e)}")
    finally:
        await bili.close()


@router.get("/qrcode/poll/{qrcode_key}", response_model=LoginStatusResponse)
async def poll_qrcode_status(qrcode_key: str, db: AsyncSession = Depends(get_db)):
    """
    轮询二维码登录状态
    """
    from sqlalchemy import select
    from app.models import UserSession as UserSessionModel
    
    try:
        bili = BilibiliService()
        result = await bili.poll_qrcode_status(qrcode_key)
        await bili.close()
        
        response = LoginStatusResponse(
            status=result["status"],
            message=result["message"]
        )
        
        # 登录成功
        if result["status"] == "confirmed":
            cookies = result.get("cookies", {})
            
            # 创建会话
            session_id = str(uuid.uuid4())
            
            # 获取用户信息
            bili_auth = BilibiliService(
                sessdata=cookies.get("SESSDATA"),
                bili_jct=cookies.get("bili_jct"),
                dedeuserid=cookies.get("DedeUserID")
            )
            
            user_info_dict = {}
            mid = None
            try:
                user_info = await bili_auth.get_user_info()
                await bili_auth.close()

                mid = int(user_info.get("mid") or cookies.get("DedeUserID"))
                
                user_info_dict = {
                    "mid": mid,
                    "uname": user_info.get("uname"),
                    "face": user_info.get("face"),
                    "level": user_info.get("level_info", {}).get("current_level")
                }
                
                # 持久化到数据库
                db_session = UserSessionModel(
                    session_id=session_id,
                    bili_mid=mid,
                    bili_uname=user_info.get("uname"),
                    bili_face=user_info.get("face"),
                    sessdata=cookies.get("SESSDATA"),
                    bili_jct=cookies.get("bili_jct"),
                    dedeuserid=str(cookies.get("DedeUserID")),
                    is_valid=True
                )
                db.add(db_session)
                await db.commit()
                
                response.user_info = user_info_dict
                
            except Exception as e:
                logger.warning(f"获取用户信息失败: {e}")
                response.user_info = {
                    "mid": cookies.get("DedeUserID"),
                    "uname": "未知用户"
                }

            # 内存缓存（为了兼容旧代码）
            login_sessions[session_id] = {
                "cookies": cookies,
                "user_info": user_info_dict,
                "refresh_token": result.get("refresh_token")
            }
            
            response.session_id = session_id

            # ===== 数据迁移：合并同B站账号的历史编译数据 =====
            if mid:
                try:
                    from sqlalchemy import text as sql_text
                    # 查找该B站用户的旧会话
                    old_sessions_result = await db.execute(
                        select(UserSessionModel.session_id).where(
                            UserSessionModel.bili_mid == mid,
                            UserSessionModel.session_id != session_id,
                            UserSessionModel.is_valid == True,
                        )
                    )
                    old_session_ids = [row[0] for row in old_sessions_result.all()]

                    migrated_count = 0
                    for old_sid in old_session_ids:
                        # 迁移所有带 session_id 的数据表
                        tables = [
                            "video_cache", "segments", "knowledge_nodes",
                            "knowledge_edges", "node_segment_links", "game_scores",
                            "srs_records", "concepts", "claims", "concept_relations",
                            "cross_video_alignments", "favorite_folders",
                        ]
                        for table_name in tables:
                            await db.execute(sql_text(
                                f"UPDATE {table_name} SET session_id = :new_sid WHERE session_id = :old_sid"
                            ), {"new_sid": session_id, "old_sid": old_sid})
                        migrated_count += 1

                    if migrated_count > 0:
                        logger.info(
                            f"数据迁移: 从 {migrated_count} 个旧会话合并到 {session_id}"
                        )
                except Exception as e:
                    logger.warning(f"数据迁移失败(非致命): {e}")

            # 清理旧的 qrcode_key
            login_sessions.pop(qrcode_key, None)
        
        return response
        
    except Exception as e:
        logger.error(f"轮询二维码状态失败: {e}")
        raise HTTPException(status_code=500, detail=f"轮询失败: {str(e)}")


@router.get("/session/{session_id}")
async def get_session_info(session_id: str):
    """
    获取会话信息
    """
    session = await get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="会话不存在或已过期")

    return {"valid": True, "user_info": session.get("user_info")}


@router.delete("/session/{session_id}")
async def logout(session_id: str):
    """
    退出登录
    """
    if session_id in login_sessions:
        del login_sessions[session_id]

    async with get_db_context() as db:
        result = await db.execute(
            select(UserSessionModel).where(UserSessionModel.session_id == session_id)
        )
        db_session = result.scalar_one_or_none()
        if db_session:
            db_session.is_valid = False
            await db.commit()
    
    return {"message": "已退出登录"}


@router.get("/restore-state")
async def restore_user_state(
    session_id: str = Query(..., description="会话ID"),
    db: AsyncSession = Depends(get_db),
):
    """
    用户登录后恢复历史状态

    返回该用户所有已编译视频、收藏视频、记忆节点统计等，
    前端调用此接口恢复用户的知识库状态。
    """
    from app.utils import resolve_owner_mid
    from app.models import (
        VideoCache, UserCollection, Concept, Claim,
        KnowledgeNode, KnowledgeEdge, MemoryNode,
        FavoriteFolder, FavoriteVideo,
    )
    from sqlalchemy import func

    owner_mid = await resolve_owner_mid(db, session_id)
    if owner_mid is None and not session_id.startswith("demo_"):
        raise HTTPException(status_code=401, detail="会话无效")

    # 1. 已编译视频列表
    vc_query = select(VideoCache)
    if owner_mid is not None and owner_mid != 0:
        vc_query = vc_query.where(VideoCache.data_owner_mid == owner_mid)
    elif owner_mid == 0:
        vc_query = vc_query.where(VideoCache.data_owner_mid == 0)
    vc_result = await db.execute(vc_query.order_by(VideoCache.updated_at.desc()))
    compiled_videos = []
    for vc in vc_result.scalars().all():
        compiled_videos.append({
            "bvid": vc.bvid,
            "title": vc.title,
            "duration": vc.duration,
            "owner_name": vc.owner_name,
            "pic_url": vc.pic_url,
            "extraction_status": vc.extraction_status,
            "knowledge_node_count": vc.knowledge_node_count,
            "content_category": getattr(vc, "content_category", None),
            "is_processed": vc.is_processed,
            "updated_at": str(vc.updated_at) if vc.updated_at else None,
        })

    # 2. 收藏视频列表
    coll_query = select(UserCollection)
    if owner_mid is not None:
        coll_query = coll_query.where(UserCollection.owner_mid == owner_mid)
    else:
        coll_query = coll_query.where(UserCollection.session_id == session_id)
    coll_result = await db.execute(coll_query)
    collections = [
        {"bvid": r.bvid, "title": r.title, "created_at": str(r.created_at)}
        for r in coll_result.scalars().all()
    ]

    # 3. 知识节点统计
    kn_count = 0
    if owner_mid is not None:
        kn_count = await db.scalar(
            select(func.count()).select_from(KnowledgeNode).where(
                KnowledgeNode.owner_mid == owner_mid
            )
        ) or 0
    else:
        kn_count = await db.scalar(
            select(func.count()).select_from(KnowledgeNode).where(
                KnowledgeNode.session_id == session_id
            )
        ) or 0

    # 4. 概念统计
    concept_count = 0
    if owner_mid is not None:
        concept_count = await db.scalar(
            select(func.count()).select_from(Concept).where(
                Concept.owner_mid == owner_mid
            )
        ) or 0

    # 5. 记忆节点统计
    mem_count = 0
    if owner_mid is not None:
        mem_count = await db.scalar(
            select(func.count()).select_from(MemoryNode).where(
                MemoryNode.owner_mid == owner_mid
            )
        ) or 0

    # 6. 收藏夹列表 (FavoriteFolder 无 owner_mid，按 session_id 隔离)
    ff_query = select(FavoriteFolder).where(
        FavoriteFolder.session_id == session_id
    )
    ff_result = await db.execute(ff_query)
    folders = [
        {"media_id": f.media_id, "title": f.title, "media_count": f.media_count}
        for f in ff_result.scalars().all()
    ]

    return {
        "compiled_videos": compiled_videos,
        "total_compiled": len(compiled_videos),
        "collections": collections,
        "total_collections": len(collections),
        "knowledge_node_count": kn_count,
        "concept_count": concept_count,
        "memory_node_count": mem_count,
        "folders": folders,
        "owner_mid": owner_mid,
    }


@router.post("/demo")
async def login_as_demo(db: AsyncSession = Depends(get_db)):
    """
    演示账号登录 — 无需B站扫码，使用固定演示会话

    返回 session_id 和演示用户信息
    """
    # 使用固定 session_id，确保演示数据（收藏夹/视频）不会丢失
    session_id = "demo_session"

    # 检查是否已存在演示会话
    result = await db.execute(
        select(UserSessionModel).where(UserSessionModel.session_id == session_id)
    )
    existing = result.scalars().first()

    if existing:
        existing.is_valid = True
        existing.last_active_at = datetime.now(timezone.utc).replace(tzinfo=None)
        await db.commit()
    else:
        db_session = UserSessionModel(
            session_id=session_id,
            bili_mid=0,
            bili_uname="演示用户",
            bili_face="",
            sessdata="",
            bili_jct="",
            dedeuserid="0",
            is_valid=True
        )
        db.add(db_session)
        await db.commit()

    # 缓存到内存
    login_sessions[session_id] = {
        "cookies": {},
        "user_info": {
            "mid": 0,
            "uname": "演示用户",
            "face": "",
            "level": 0,
        },
        "is_demo": True,
    }

    return {
        "session_id": session_id,
        "user_info": {
            "mid": 0,
            "uname": "演示用户",
            "face": "",
            "level": 0,
        },
        "is_demo": True,
    }


async def get_session(session_id: str) -> dict:
    """
    获取会话信息（内部使用）
    """
    session = login_sessions.get(session_id)
    if session:
        # 兼容历史缓存中非 demo 会话 mid==0 的旧态
        cached_mid = (session.get("user_info") or {}).get("mid")
        if session_id == "demo_session" or (cached_mid is not None and cached_mid != 0):
            return session

    from app.utils import resolve_owner_mid

    async with get_db_context() as db:
        result = await db.execute(
            select(UserSessionModel).where(UserSessionModel.session_id == session_id)
        )
        db_session = result.scalar_one_or_none()
        if not db_session or not db_session.is_valid:
            return None
        owner_mid = await resolve_owner_mid(db, session_id)
        raw_dede = (db_session.dedeuserid or "").strip()
        bili_uid = int(raw_dede) if raw_dede.isdigit() else (int(owner_mid) if (owner_mid or 0) > 0 else 0)
        session = {
            "cookies": {
                "SESSDATA": db_session.sessdata,
                "bili_jct": db_session.bili_jct,
                "DedeUserID": db_session.dedeuserid,
            },
            "user_info": {
                "mid": owner_mid if owner_mid is not None else db_session.bili_mid,
                "uname": db_session.bili_uname,
                "face": db_session.bili_face,
                "bili_uid": bili_uid,
                **({"provider": "huawei"} if session_id.startswith("huawei_") else {}),
            },
        }

    if session:
        login_sessions[session_id] = session
    return session


# ==================== C12: 华为账号 OAuth 2.0 扫码登录 ====================

# id_token / OIDC userinfo 中可能承载昵称的字段，按优先级排列
_HUAWEI_NICKNAME_KEYS = (
    "nickName",
    "nickname",
    "displayName",
    "userName",
    "preferred_username",
    "name",
)


def _decode_jwt_claims(token: str) -> dict:
    """解析 JWT payload（不校验签名，仅读取 claims）。

    id_token 由 token 端点经 TLS + client_secret 鉴权后直接返回，
    按 OIDC Core 规范客户端可直接信任其 claims，无需再次验签。
    解析失败一律返回空字典，绝不因昵称解析阻断登录。
    """
    try:
        parts = (token or "").split(".")
        if len(parts) != 3:
            return {}
        segment = parts[1]
        segment += "=" * (-len(segment) % 4)
        raw = base64.urlsafe_b64decode(segment.encode("ascii"))
        claims = json.loads(raw.decode("utf-8"))
        return claims if isinstance(claims, dict) else {}
    except Exception as exc:
        logger.debug(f"华为 id_token 解析失败: {exc}")
        return {}


def _pick_huawei_display_name(*sources: dict) -> str:
    """从若干候选来源中挑选显示名，全部缺失时返回兜底「华为用户」。"""
    for source in sources:
        if not isinstance(source, dict):
            continue
        for key in _HUAWEI_NICKNAME_KEYS:
            value = source.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    for source in sources:
        if isinstance(source, dict):
            open_id = source.get("openID") or source.get("openid") or source.get("sub")
            if isinstance(open_id, str) and open_id.strip():
                return open_id.strip()[:10]
    return "华为用户"


def _prune_huawei_states() -> None:
    now = datetime.now(timezone.utc)
    expired = [
        k
        for k, v in huawei_login_states.items()
        if isinstance(v.get("expires_at"), datetime) and now > v["expires_at"]
    ]
    for k in expired:
        huawei_login_states.pop(k, None)


def _render_qr_base64(url: str) -> str:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_L,
        box_size=8,
        border=4,
    )
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


@router.get("/huawei/qrcode")
async def generate_huawei_qrcode():
    """
    生成华为账号 OAuth 2.0 扫码授权二维码。
    未配置 HUAWEI_OAUTH_CLIENT_ID 时返回 HTTP 501，前端自动提示配置引导。
    """
    client_id = settings.huawei_oauth_client_id.strip()
    redirect_uri = settings.huawei_oauth_redirect_uri.strip()
    if not client_id or not redirect_uri:
        raise HTTPException(
            status_code=501,
            detail="华为账号登录暂未开通（需在 .env 配置 HUAWEI_OAUTH_CLIENT_ID 与 HUAWEI_OAUTH_REDIRECT_URI）",
        )

    _prune_huawei_states()
    state = uuid.uuid4().hex
    params = urlencode(
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": "openid profile",
            "access_type": "offline",
            "state": state,
        }
    )
    authorize_url = f"{settings.huawei_oauth_auth_url.rstrip('/')}?{params}"
    is_localhost_redirect = any(
        host in redirect_uri.lower() for host in ("://localhost", "://127.0.0.1")
    )
    qr_target_url = authorize_url
    clean_redir = redirect_uri.rstrip("/")
    if not is_localhost_redirect and clean_redir.endswith("/auth/huawei/callback"):
        qr_target_url = clean_redir[: -len("/auth/huawei/callback")] + f"/auth/huawei/go/{state}"

    huawei_login_states[state] = {
        "status": "waiting",
        "message": "请使用手机扫码或电脑浏览器授权登录",
        "authorize_url": authorize_url,
        "expires_at": datetime.now(timezone.utc) + timedelta(seconds=300),
    }
    return {
        "state": state,
        "authorize_url": authorize_url,
        "qrcode_image_base64": _render_qr_base64(qr_target_url),
        "redirect_uri": redirect_uri,
        "is_localhost_redirect": is_localhost_redirect,
    }


@router.get("/huawei/go/{state}")
async def redirect_huawei_auth_go(state: str):
    """短链接中转至华为 OAuth 2.0 授权页，大幅降低手机扫码二维码密度。"""
    _prune_huawei_states()
    entry = huawei_login_states.get(state)
    auth_url = entry.get("authorize_url") if entry else None
    if not auth_url:
        return HTMLResponse(
            "<html><body style='font-family:sans-serif;text-align:center;padding:48px;background:#0f172a;color:#f8fafc'>"
            "<h2>授权二维码已失效或不存在</h2>"
            "<p style='color:#94a3b8'>请返回知析登录页重新点击「华为账号登录」。</p>"
            "</body></html>",
            status_code=410,
        )
    if entry.get("status") == "waiting":
        entry["status"] = "scanned"
        entry["message"] = "已扫码，请在手机浏览器中确认华为账号授权"
    return RedirectResponse(url=auth_url, status_code=302)


@router.get("/huawei/callback")
async def huawei_oauth_callback(
    code: str | None = Query(None, description="华为账号 OAuth 授权码"),
    state: str = Query(..., description="防 CSRF 状态码"),
    error: str | None = Query(None, description="华为返回的错误码"),
    error_description: str | None = Query(None, description="华为返回的错误描述"),
    sub_error: str | None = Query(None, description="华为返回的子错误码"),
    db: AsyncSession = Depends(get_db),
):
    """处理华为账号 OAuth 2.0 回调并创建知析系统会话。"""
    # 华为在授权失败时会带 error 回跳（如 1201 invalid ticket），
    # 必须显式接住并记录，否则会被 FastAPI 当作缺少 code 直接 422，日志里看不到原因。
    if error:
        logger.warning(
            "华为授权回跳失败: error={} sub_error={} description={} state={}",
            error, sub_error, error_description, state,
        )
        entry = huawei_login_states.get(state)
        if entry is not None:
            entry["status"] = "failed"
            entry["message"] = f"华为授权失败：{error_description or error}"
        raise HTTPException(
            status_code=400,
            detail=f"华为授权失败：{error_description or error}（{error}/{sub_error or '-'}）",
        )

    if not code:
        logger.warning("华为回调缺少 code 参数: state={}", state)
        raise HTTPException(status_code=400, detail="华为回调缺少授权码 code")

    entry = huawei_login_states.get(state)
    if not entry:
        raise HTTPException(status_code=400, detail="登录二维码状态无效或已过期")
    expires_at = entry.get("expires_at")
    if isinstance(expires_at, datetime) and datetime.now(timezone.utc) > expires_at:
        huawei_login_states.pop(state, None)
        raise HTTPException(status_code=400, detail="登录二维码已过期，请重新生成")
    if entry.get("status") not in ("waiting", "scanned"):
        raise HTTPException(status_code=400, detail="登录二维码已被使用，请勿重复提交")

    client_id = settings.huawei_oauth_client_id.strip()
    client_secret = settings.huawei_oauth_client_secret.strip()
    redirect_uri = settings.huawei_oauth_redirect_uri.strip()
    if not client_id or not client_secret:
        raise HTTPException(status_code=501, detail="华为账号 OAuth Client Secret 未配置")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(
                settings.huawei_oauth_token_url,
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                },
            )
            token_resp.raise_for_status()
            token_data = token_resp.json()
            access_token = token_data.get("access_token", "")
            id_token = token_data.get("id_token", "")

            # 昵称来源：id_token 的 claims。
            # 华为未提供可用的 OIDC userinfo 端点（oauth2/v3/userinfo 返回 404，
            # 旧 account.cloud.huawei.com/rest.php 返回 {"error":"appID is not allowed!"}），
            # 因此只依赖 token 端点返回的 id_token，避免引入无效网络调用。
            id_claims = _decode_jwt_claims(id_token)
            display_name = _pick_huawei_display_name(id_claims, token_data)
            if display_name == "华为用户":
                logger.warning(
                    "华为 id_token 未包含昵称字段，使用兜底显示名；claims={}",
                    sorted(list(id_claims.keys())),
                )

        from app.utils import derive_isolated_owner_mid

        raw_identity = ""
        for src in (id_claims, token_data):
            if isinstance(src, dict):
                for key in ("union_id", "unionID", "openID", "openid", "sub"):
                    val = src.get(key)
                    if isinstance(val, str) and val.strip():
                        raw_identity = val.strip()
                        break
            if raw_identity:
                break
        if not raw_identity and display_name != "华为用户":
            raw_identity = f"name:{display_name}"

        if raw_identity:
            digest = hashlib.sha256(raw_identity.encode("utf-8")).hexdigest()[:16]
            session_id = f"huawei_{digest}"
        else:
            session_id = f"huawei_{uuid.uuid4().hex[:16]}"
            raw_identity = session_id

        identity_key = f"huawei:{raw_identity}"
        owner_mid = derive_isolated_owner_mid(identity_key)

        # 若同一华为账号此前已绑定过 B 站，自动继承该账号已绑定的 B 站 Cookie
        prev_res = await db.execute(
            select(UserSessionModel)
            .where(UserSessionModel.bili_mid == owner_mid)
            .order_by(UserSessionModel.last_active_at.desc())
        )
        carried_sessdata = ""
        carried_jct = ""
        carried_dede = ""
        for prev in prev_res.scalars().all():
            if (prev.sessdata or "").strip() and (prev.dedeuserid or "").strip().isdigit():
                carried_sessdata = prev.sessdata or ""
                carried_jct = prev.bili_jct or ""
                carried_dede = prev.dedeuserid or ""
                break

        existing_res = await db.execute(
            select(UserSessionModel).where(UserSessionModel.session_id == session_id)
        )
        db_session = existing_res.scalar_one_or_none()
        if db_session is not None:
            db_session.bili_mid = owner_mid
            db_session.bili_uname = display_name
            db_session.is_valid = True
            db_session.last_active_at = datetime.now(timezone.utc).replace(tzinfo=None)
            if carried_sessdata and not (db_session.sessdata or "").strip():
                db_session.sessdata = carried_sessdata
                db_session.bili_jct = carried_jct
                db_session.dedeuserid = carried_dede
            elif not (db_session.dedeuserid or "").strip():
                db_session.dedeuserid = identity_key[:50]
        else:
            db_session = UserSessionModel(
                session_id=session_id,
                bili_mid=owner_mid,
                bili_uname=display_name,
                bili_face="",
                sessdata=carried_sessdata,
                bili_jct=carried_jct,
                dedeuserid=(carried_dede or identity_key)[:50],
                is_valid=True,
            )
            db.add(db_session)
        await db.commit()

        bili_uid = int(carried_dede) if carried_dede.isdigit() else 0
        user_info = {
            "mid": owner_mid,
            "uname": display_name,
            "face": "",
            "level": 0,
            "provider": "huawei",
            "bili_uid": bili_uid,
        }
        login_sessions[session_id] = {
            "cookies": {
                "SESSDATA": carried_sessdata,
                "bili_jct": carried_jct,
                "DedeUserID": carried_dede,
            }
            if carried_sessdata
            else {},
            "user_info": user_info,
        }
        huawei_login_states[state] = {
            "status": "confirmed",
            "message": "华为账号登录成功",
            "session_id": session_id,
            "user_info": user_info,
            "expires_at": datetime.now(timezone.utc) + timedelta(seconds=120),
        }
        safe_name = html.escape(display_name)
        return HTMLResponse(
            "<html><body style='font-family:sans-serif;text-align:center;padding:48px;background:#0f172a;color:#f8fafc'>"
            f"<h2>✓ 华为账号「{safe_name}」授权成功</h2>"
            "<p style='color:#94a3b8'>正在同步登录状态并自动关闭此窗口，请返回知析 ZhiXi 页面…</p>"
            "<script>setTimeout(function(){try{window.close();}catch(e){}},1500);</script>"
            "</body></html>"
        )
    except Exception as exc:
        logger.error(f"华为账号 OAuth 回调失败: {exc}")
        raise HTTPException(status_code=502, detail=f"华为账号认证失败: {exc}")


@router.get("/huawei/poll/{state}", response_model=LoginStatusResponse)
async def poll_huawei_qrcode(state: str):
    """轮询华为账号扫码登录结果。"""
    entry = huawei_login_states.get(state)
    if not entry:
        return LoginStatusResponse(status="expired", message="二维码已过期，请重新获取")
    expires_at = entry.get("expires_at")
    if isinstance(expires_at, datetime) and datetime.now(timezone.utc) > expires_at:
        huawei_login_states.pop(state, None)
        return LoginStatusResponse(status="expired", message="二维码已过期，请重新获取")
    return LoginStatusResponse(
        status=entry["status"],
        message=entry["message"],
        session_id=entry.get("session_id"),
        user_info=entry.get("user_info"),
    )


@router.get("/platforms/status")
async def get_platforms_status(
    session_id: str = Query(..., description="当前已登录知析会话 ID"),
    db: AsyncSession = Depends(get_db),
):
    """查询当前知析账号已绑定的外部学习平台状态及各平台已导入内容统计。"""
    from sqlalchemy import func

    from app.utils import resolve_owner_mid

    res = await db.execute(select(UserSessionModel).where(UserSessionModel.session_id == session_id))
    db_sess = res.scalar_one_or_none()
    if not db_sess or not db_sess.is_valid:
        raise HTTPException(status_code=401, detail="当前会话无效，请重新登录知析")

    bili_bound = bool((db_sess.sessdata or "").strip())
    owner_mid = await resolve_owner_mid(db, session_id)
    raw_dede = (db_sess.dedeuserid or "").strip()
    bili_uid = raw_dede if raw_dede.isdigit() else (str(owner_mid) if (owner_mid or 0) > 0 else "")

    counts: dict[str, int] = {}
    q = select(VideoCache.source_type, func.count(VideoCache.id)).group_by(VideoCache.source_type)
    if session_id == "demo_session":
        q = q.where((VideoCache.session_id == session_id) | (VideoCache.data_owner_mid == 0) | (VideoCache.session_id.is_(None)))
    elif owner_mid is not None:
        q = q.where((VideoCache.session_id == session_id) | (VideoCache.data_owner_mid == owner_mid))
    else:
        q = q.where(VideoCache.session_id == session_id)

    rows = (await db.execute(q)).all()
    for src, cnt in rows:
        counts[(src or "bilibili").lower()] = int(cnt or 0)

    cached_info = (login_sessions.get(session_id) or {}).get("user_info") or {}
    bound_name = ""
    if bili_bound:
        bound_name = (
            str(cached_info.get("bili_uname") or "").strip()
            or (db_sess.bili_uname if (db_sess.bili_mid or 0) > 0 else "")
            or (f"UID {bili_uid}" if bili_uid else "已连接 B 站")
        )

    return {
        "session_id": session_id,
        "platforms": [
            {
                "id": "bilibili",
                "name": "哔哩哔哩 Bilibili",
                "mode": "qrcode_bind",
                "connected": bili_bound,
                "account_name": bound_name,
                "account_uid": bili_uid if bili_bound else "",
                "imported_count": counts.get("bilibili", 0),
                "desc": "扫码按需绑定，同步个人收藏夹与分 P 视频进入统一知识库",
            },
            {
                "id": "xiaohongshu",
                "name": "小红书",
                "mode": "url_import",
                "connected": True,
                "account_name": "",
                "account_uid": "",
                "imported_count": counts.get("xiaohongshu", 0),
                "desc": "粘贴分享链接或短链，抽取学习笔记与图谱要点（免扫码）",
            },
            {
                "id": "douyin",
                "name": "抖音",
                "mode": "url_import",
                "connected": True,
                "account_name": "",
                "account_uid": "",
                "imported_count": counts.get("douyin", 0),
                "desc": "直接粘贴抖音分享口令或短链，自动提取学习课程入库",
            },
            {
                "id": "mooc",
                "name": "中国大学 MOOC",
                "mode": "url_ocr",
                "connected": True,
                "account_name": "",
                "account_uid": "",
                "imported_count": counts.get("mooc", 0),
                "desc": "粘贴慕课课程链接并搭配讲义精读 / 华为云 OCR 板书识别",
            },
            {
                "id": "zhihu",
                "name": "知乎专栏 / 问答",
                "mode": "url_import",
                "connected": True,
                "account_name": "",
                "account_uid": "",
                "imported_count": counts.get("zhihu", 0),
                "desc": "粘贴知乎专栏文章或精选问答链接，一键沉淀深度知识",
            },
        ],
    }


@router.get("/bind/bilibili/qrcode", response_model=QRCodeResponse)
async def generate_bilibili_bind_qrcode():
    """在站内「学习应用中心」按需生成 B 站扫码绑定二维码。"""
    return await generate_qrcode()


@router.get("/bind/bilibili/poll/{qrcode_key}")
async def poll_bilibili_bind_qrcode(
    qrcode_key: str,
    session_id: str = Query(..., description="要绑定的当前知析主会话 ID"),
    db: AsyncSession = Depends(get_db),
):
    """轮询 B 站扫码绑定状态：成功后把凭据绑定到当前知析会话，不重建或切换主登录态。"""
    res = await db.execute(select(UserSessionModel).where(UserSessionModel.session_id == session_id))
    db_sess = res.scalar_one_or_none()
    if not db_sess or not db_sess.is_valid:
        raise HTTPException(status_code=401, detail="当前知析会话无效，请重新登录")

    bili = BilibiliService()
    try:
        result = await bili.poll_qrcode_status(qrcode_key)
    finally:
        await bili.close()

    status = result.get("status", "waiting")
    message = result.get("message", "")
    if status != "confirmed":
        return {"status": status, "message": message, "bound": False}

    cookies = result.get("cookies", {})
    bili_auth = BilibiliService(
        sessdata=cookies.get("SESSDATA"),
        bili_jct=cookies.get("bili_jct"),
        dedeuserid=cookies.get("DedeUserID"),
    )
    mid = None
    uname = "B站用户"
    face = ""
    try:
        user_info = await bili_auth.get_user_info()
        mid = int(user_info.get("mid") or cookies.get("DedeUserID") or 0) or None
        uname = str(user_info.get("uname") or uname)
        face = str(user_info.get("face") or "")
    except Exception as exc:
        logger.warning(f"获取绑定 B 站用户信息失败: {exc}")
        if cookies.get("DedeUserID"):
            try:
                mid = int(cookies["DedeUserID"])
            except ValueError:
                mid = None
    finally:
        await bili_auth.close()

    from app.utils import resolve_owner_mid

    stable_owner_mid = await resolve_owner_mid(db, session_id)
    db_sess.sessdata = cookies.get("SESSDATA") or ""
    db_sess.bili_jct = cookies.get("bili_jct") or ""
    db_sess.dedeuserid = str(mid or cookies.get("DedeUserID") or "")[:50]
    # 保留华为/独立账号既有的隔离 owner_mid，避免绑定 B 站后丢失绑定前创建的知识库数据；
    # 仅在纯未知非 demo 会话仍为 None/0 时才赋为正整数 mid。
    if session_id != "demo_session" and mid and (stable_owner_mid is None or stable_owner_mid == 0):
        db_sess.bili_mid = mid
    db_sess.last_active_at = datetime.now(timezone.utc).replace(tzinfo=None)
    await db.commit()

    cached = login_sessions.get(session_id) or {"cookies": {}, "user_info": {}}
    cached["cookies"] = {
        "SESSDATA": db_sess.sessdata,
        "bili_jct": db_sess.bili_jct,
        "DedeUserID": db_sess.dedeuserid,
    }
    cached_user_info = cached.setdefault("user_info", {})
    cached_user_info["bili_uname"] = uname
    if mid:
        cached_user_info["bili_uid"] = mid
    if "mid" not in cached_user_info or cached_user_info.get("mid") is None:
        cached_user_info["mid"] = db_sess.bili_mid
    login_sessions[session_id] = cached

    return {
        "status": "confirmed",
        "message": f"已成功绑定 B 站账号：{uname}",
        "bound": True,
        "account_name": uname,
        "account_uid": str(mid or ""),
        "face": face,
    }


@router.delete("/bind/bilibili")
async def unbind_bilibili(
    session_id: str = Query(..., description="当前知析会话 ID"),
    db: AsyncSession = Depends(get_db),
):
    """解除当前知析账号的 B 站凭据绑定（保留已沉淀的知识库）。"""
    res = await db.execute(select(UserSessionModel).where(UserSessionModel.session_id == session_id))
    db_sess = res.scalar_one_or_none()
    if not db_sess or not db_sess.is_valid:
        raise HTTPException(status_code=401, detail="当前知析会话无效")

    db_sess.sessdata = ""
    db_sess.bili_jct = ""
    db_sess.dedeuserid = ""
    await db.commit()

    if session_id in login_sessions:
        login_sessions[session_id]["cookies"] = {}

    return {"ok": True, "message": "已解除 B 站扫码绑定"}


class LocalAuthRequest(BaseModel):
    """本地账号注册/登录请求"""
    username: str
    password: str


def _hash_local_password(password: str) -> str:
    salt = secrets.token_hex(16)
    iterations = 120_000
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), iterations)
    return f"pbkdf2_sha256${iterations}${salt}${dk.hex()}"


def _verify_local_password(password: str, encoded: str) -> bool:
    try:
        algo, iters_str, salt_hex, expected_hex = (encoded or "").split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_hex),
            int(iters_str),
        )
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def _build_local_auth_payload(session_id: str, owner_mid: int, username: str) -> dict:
    user_info = {
        "mid": owner_mid,
        "uname": username,
        "face": "",
        "level": 0,
        "provider": "local",
    }
    login_sessions[session_id] = {
        "status": "confirmed",
        "cookies": {},
        "user_info": user_info,
    }
    return {"session_id": session_id, "user_info": user_info}


@router.post("/register")
async def register_local_account(
    req: LocalAuthRequest,
    db: AsyncSession = Depends(get_db),
):
    """本地用户名密码注册，分配独立负数 owner_mid 与全新会话"""
    from app.utils import derive_isolated_owner_mid

    username = (req.username or "").strip()
    password = req.password or ""
    if len(username) < 2 or len(username) > 64:
        raise HTTPException(status_code=400, detail="用户名长度需在 2-64 个字符之间")
    if len(password) < 4 or len(password) > 128:
        raise HTTPException(status_code=400, detail="密码长度需在 4-128 个字符之间")

    existing = (
        await db.execute(select(LocalAccount).where(LocalAccount.username == username))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="用户名已存在，请直接登录或更换用户名")

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    owner_mid = derive_isolated_owner_mid(f"local:{username}")
    # 极端情况下避免 owner_mid 碰撞
    collision = (
        await db.execute(select(LocalAccount).where(LocalAccount.owner_mid == owner_mid))
    ).scalar_one_or_none()
    if collision is not None:
        owner_mid = derive_isolated_owner_mid(f"local:{username}:{secrets.token_hex(4)}")

    account = LocalAccount(
        username=username,
        password_hash=_hash_local_password(password),
        owner_mid=owner_mid,
        created_at=now,
    )
    session_id = str(uuid.uuid4())
    db_sess = UserSessionModel(
        session_id=session_id,
        bili_mid=owner_mid,
        bili_uname=username[:100],
        bili_face="",
        sessdata="",
        bili_jct="",
        dedeuserid=f"local:{username}"[:50],
        is_valid=True,
        last_active_at=now,
        created_at=now,
    )
    db.add(account)
    db.add(db_sess)
    await db.commit()
    return _build_local_auth_payload(session_id, owner_mid, username)


@router.post("/login")
async def login_local_account(
    req: LocalAuthRequest,
    db: AsyncSession = Depends(get_db),
):
    """本地用户名密码登录，延续同一账号 owner_mid 下的知识库与学习记录"""
    username = (req.username or "").strip()
    password = req.password or ""
    if not username or not password:
        raise HTTPException(status_code=401, detail="用户名或密码不能为空")

    account = (
        await db.execute(select(LocalAccount).where(LocalAccount.username == username))
    ).scalar_one_or_none()
    if account is None or not _verify_local_password(password, account.password_hash):
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    session_id = str(uuid.uuid4())
    db_sess = UserSessionModel(
        session_id=session_id,
        bili_mid=account.owner_mid,
        bili_uname=account.username[:100],
        bili_face="",
        sessdata="",
        bili_jct="",
        dedeuserid=f"local:{account.username}"[:50],
        is_valid=True,
        last_active_at=now,
        created_at=now,
    )
    db.add(db_sess)
    await db.commit()
    return _build_local_auth_payload(session_id, account.owner_mid, account.username)
