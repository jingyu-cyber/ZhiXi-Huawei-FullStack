"""
BiliMind 知识树学习导航系统

核心配置模块
"""
from pydantic_settings import BaseSettings
from pydantic import Field, AliasChoices
from typing import Optional
import os


class Settings(BaseSettings):
    """应用配置"""

    # LLM Provider 选择 (huawei_maas | spark | dashscope)
    llm_provider: str = Field(default="dashscope", env="LLM_PROVIDER")

    # 华为云 ModelArts MaaS (盘古 / 昇腾云部署 DeepSeek / Qwen OpenAI 兼容端点)
    huawei_maas_api_key: str = Field(
        default="",
        validation_alias=AliasChoices("HUAWEI_MAAS_API_KEY", "PANGU_API_KEY"),
    )
    huawei_maas_base_url: str = Field(
        default="https://api.modelarts-maas.com/v1",
        env="HUAWEI_MAAS_BASE_URL",
    )
    huawei_maas_model: str = Field(default="DeepSeek-V3", env="HUAWEI_MAAS_MODEL")
    huawei_maas_embedding_model: str = Field(default="", env="HUAWEI_MAAS_EMBEDDING_MODEL")

    # 华为云统一认证 IAM (AK / SK / Project ID / Region)
    huawei_cloud_ak: str = Field(default="", env="HUAWEI_CLOUD_AK")
    huawei_cloud_sk: str = Field(default="", env="HUAWEI_CLOUD_SK")
    huawei_cloud_project_id: str = Field(default="", env="HUAWEI_CLOUD_PROJECT_ID")
    huawei_cloud_region: str = Field(default="cn-north-4", env="HUAWEI_CLOUD_REGION")
    huawei_cloud_iam_token: str = Field(default="", env="HUAWEI_CLOUD_IAM_TOKEN")

    # 华为云 OBS 对象存储
    huawei_obs_endpoint: str = Field(
        default="https://obs.cn-north-4.myhuaweicloud.com",
        env="HUAWEI_OBS_ENDPOINT",
    )
    huawei_obs_bucket: str = Field(default="", env="HUAWEI_OBS_BUCKET")
    huawei_obs_prefix: str = Field(default="zhixi/", env="HUAWEI_OBS_PREFIX")

    # 华为云 SIS 语音交互 (TTS 合成 + ASR 识别)
    huawei_sis_endpoint: str = Field(
        default="https://sis-ext.cn-north-4.myhuaweicloud.com",
        env="HUAWEI_SIS_ENDPOINT",
    )
    huawei_sis_tts_property: str = Field(default="chinese_xiaoyan_common", env="HUAWEI_SIS_TTS_PROPERTY")

    # 华为云 OCR 文字识别 (板书 / 课件 / 公式帧解析)
    huawei_ocr_endpoint: str = Field(
        default="https://ocr.cn-north-4.myhuaweicloud.com",
        env="HUAWEI_OCR_ENDPOINT",
    )

    # 华为云 DCS Redis 分布式缓存
    huawei_redis_url: str = Field(default="", env="HUAWEI_REDIS_URL")

    # 华为账号 Account Kit OAuth 2.0
    huawei_oauth_client_id: str = Field(default="", env="HUAWEI_OAUTH_CLIENT_ID")
    huawei_oauth_client_secret: str = Field(default="", env="HUAWEI_OAUTH_CLIENT_SECRET")
    huawei_oauth_redirect_uri: str = Field(
        default="http://localhost:8000/auth/huawei/callback",
        env="HUAWEI_OAUTH_REDIRECT_URI",
    )
    huawei_oauth_auth_url: str = Field(
        default="https://oauth-login.cloud.huawei.com/oauth2/v3/authorize",
        env="HUAWEI_OAUTH_AUTH_URL",
    )
    huawei_oauth_token_url: str = Field(
        default="https://oauth-login.cloud.huawei.com/oauth2/v3/token",
        env="HUAWEI_OAUTH_TOKEN_URL",
    )
    huawei_oauth_userinfo_url: str = Field(
        default="https://account.cloud.huawei.com/rest.php",
        env="HUAWEI_OAUTH_USERINFO_URL",
    )

    # 小艺开放平台 Celia Agent / A2A 协同接口
    celia_a2a_enabled: bool = Field(default=True, env="CELIA_A2A_ENABLED")
    celia_agent_base_url: str = Field(default="http://localhost:8000", env="CELIA_AGENT_BASE_URL")
    celia_api_token: str = Field(default="", env="CELIA_API_TOKEN")

    # DashScope / OpenAI 兼容 LLM 配置
    openai_api_key: str = Field(
        default="",
        validation_alias=AliasChoices("DASHSCOPE_API_KEY", "OPENAI_API_KEY"),
    )
    openai_base_url: str = Field(default="https://api.openai.com/v1", env="OPENAI_BASE_URL")
    llm_model: str = Field(default="gpt-4-turbo", env="LLM_MODEL")
    embedding_model: str = Field(default="text-embedding-3-small", env="EMBEDDING_MODEL")

    # 讯飞星火 Spark 配置
    spark_api_key: str = Field(default="", env="SPARK_API_KEY")          # APIpassword 或 ak:sk
    spark_base_url: str = Field(                                         # HTTP OpenAI兼容端点
        default="https://spark-api-open.xf-yun.com/v2",
        env="SPARK_BASE_URL"
    )
    spark_model: str = Field(default="spark-x", env="SPARK_MODEL")      # spark-x / 4.0Ultra

    # AI 文生图兼容配置（可选：硅基流动 Kolors/FLUX、智谱 CogView、通义万相、OpenAI Images）
    image_api_key: str = Field(default="", env="IMAGE_API_KEY")
    image_api_base_url: str = Field(default="", env="IMAGE_API_BASE_URL")
    image_model: str = Field(default="", env="IMAGE_MODEL")

    # DashScope ASR
    dashscope_base_url: str = Field(
        default="https://dashscope.aliyuncs.com/api/v1",
        env="DASHSCOPE_BASE_URL"
    )
    asr_model: str = Field(default="paraformer-v2", env="ASR_MODEL")
    asr_timeout: int = Field(default=600, env="ASR_TIMEOUT")
    asr_model_local: str = Field(default="paraformer-realtime-v2", env="ASR_MODEL_LOCAL")
    asr_input_format: str = Field(default="pcm", env="ASR_INPUT_FORMAT")

    # 应用配置
    app_host: str = Field(default="0.0.0.0", env="APP_HOST")
    app_port: int = Field(default=8000, env="APP_PORT")
    debug: bool = Field(default=True, env="DEBUG")

    # 数据库
    database_url: str = Field(
        default="sqlite+aiosqlite:///./data/bilimind.db",
        env="DATABASE_URL"
    )

    # ChromaDB
    chroma_persist_directory: str = Field(
        default="./data/chroma_db",
        env="CHROMA_PERSIST_DIRECTORY"
    )

    # 知识图谱
    graph_persist_path: str = Field(
        default="./data/graph.json",
        env="GRAPH_PERSIST_PATH"
    )

    # 知识抽取
    extraction_min_confidence: float = Field(default=0.3, env="EXTRACTION_MIN_CONFIDENCE")
    tree_min_confidence: float = Field(default=0.4, env="TREE_MIN_CONFIDENCE")
    extraction_segment_merge_seconds: float = Field(default=30.0, env="EXTRACTION_SEGMENT_MERGE_SECONDS")
    max_compile_duration: int = Field(default=36000, env="MAX_COMPILE_DURATION")  # 编译时长上限(秒), 默认10h

    # 轻量模型
    ml_artifact_dir: str = Field(default="./data/models", env="MODEL_ARTIFACT_DIR")
    evidence_ranker_model_path: str = Field(default="./data/models/evidence_ranker.json", env="EVIDENCE_RANKER_MODEL_PATH")
    organizer_classifier_model_path: str = Field(default="./data/models/organizer_classifier.json", env="ORGANIZER_CLASSIFIER_MODEL_PATH")
    evidence_ranker_enabled: bool = Field(default=True, env="EVIDENCE_RANKER_ENABLED")
    organizer_classifier_enabled: bool = Field(default=True, env="ORGANIZER_CLASSIFIER_ENABLED")

    # 记忆系统 (Memory System)
    memory_short_term_hours: float = Field(default=24.0, env="MEMORY_SHORT_TERM_HOURS")
    memory_consolidation_threshold: int = Field(default=3, env="MEMORY_CONSOLIDATION_THRESHOLD")
    memory_working_capacity: int = Field(default=7, env="MEMORY_WORKING_CAPACITY")
    memory_decay_base_rate: float = Field(default=0.15, env="MEMORY_DECAY_BASE_RATE")
    memory_semantic_merge_threshold: float = Field(default=0.82, env="MEMORY_SEMANTIC_MERGE_THRESHOLD")
    memory_conflict_threshold: float = Field(default=0.65, env="MEMORY_CONFLICT_THRESHOLD")
    memory_ebbinghaus_enabled: bool = Field(default=True, env="MEMORY_EBBINGHAUS_ENABLED")

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        extra = "ignore"


# 全局配置实例
settings = Settings()


def ensure_directories():
    """确保必要的目录存在"""
    dirs = [
        "data",
        settings.chroma_persist_directory,
        settings.ml_artifact_dir,
        "logs"
    ]
    for d in dirs:
        os.makedirs(d, exist_ok=True)
