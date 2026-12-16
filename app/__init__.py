"""
BiliMind 知识树导航系统

App 模块初始化
"""
import os as _os
import sys as _sys

# 启动提速：langchain_core 在导入时会尝试 `from transformers import GPT2TokenizerFast`
# （仅用于可选的 token 计数，本项目不使用）。在 Windows + 大量用户级 site-packages 下，
# transformers 导入会全量扫描包元数据，导致后端冷启动长达 ~2.5 分钟。
# 默认屏蔽该可选依赖；如确需本地 transformers，设置 ZHIXI_ENABLE_TRANSFORMERS=1。
if (
    _os.getenv("ZHIXI_ENABLE_TRANSFORMERS", "").strip().lower() not in ("1", "true", "yes")
    and "transformers" not in _sys.modules
):
    _sys.modules["transformers"] = None  # type: ignore[assignment]
