"""
BiliMind 知识树学习导航系统

数据库管理模块 — SQLite WAL 模式 + 并发安全
"""
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy import event, text
from contextlib import asynccontextmanager
from app.config import settings
from app.models import Base
import os


# 确保数据目录存在
os.makedirs("data", exist_ok=True)

IS_SQLITE = settings.database_url.strip().lower().startswith("sqlite")

if IS_SQLITE:
    # 创建异步引擎 — 针对 SQLite 并发优化
    engine = create_async_engine(
        settings.database_url,
        echo=settings.debug,
        future=True,
        connect_args={
            "timeout": 30,         # busy_timeout: 写冲突时等待30秒
            "check_same_thread": False,
        },
        pool_pre_ping=True,
    )

    # SQLite 连接初始化：启用 WAL + 外键约束
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.close()
else:
    # 华为云 RDS (PostgreSQL / GaussDB / openGauss / MySQL) 异步连接池
    engine = create_async_engine(
        settings.database_url,
        echo=settings.debug,
        future=True,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=20,
    )


# 创建异步会话工厂
async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False
)


async def init_db():
    """初始化数据库（创建表并按需补齐增量列）"""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if IS_SQLITE:
            for tbl in ("srs_records", "game_scores"):
                rows = (await conn.execute(text(f'PRAGMA table_info("{tbl}")'))).fetchall()
                cols = {r[1] for r in rows}
                if rows and "owner_mid" not in cols:
                    await conn.execute(text(f'ALTER TABLE "{tbl}" ADD COLUMN owner_mid INTEGER'))
                    await conn.execute(text(f'CREATE INDEX IF NOT EXISTS ix_{tbl}_owner_mid ON "{tbl}" (owner_mid)'))
        else:
            for tbl in ("srs_records", "game_scores"):
                await conn.execute(text(f'ALTER TABLE IF EXISTS "{tbl}" ADD COLUMN IF NOT EXISTS owner_mid INTEGER'))


async def get_db() -> AsyncSession:
    """获取数据库会话（用于 FastAPI 依赖注入）"""
    async with async_session_factory() as session:
        try:
            yield session
        finally:
            await session.close()


@asynccontextmanager
async def get_db_context():
    """获取数据库会话（用于上下文管理器）"""
    async with async_session_factory() as session:
        try:
            yield session
        finally:
            await session.close()
