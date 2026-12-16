# 知析 ZhiXi · HarmonyOS NEXT + 华为云全栈部署指南（路线一）

本目录为 **知析 ZhiXi** 的 HarmonyOS NEXT（API 12 / 5.0.0）Stage 模型原生工程，采用 **「ArkUI 原生核心壳 + ArkWeb 3D 图谱混排 + FormKit 服务卡片 + Account Kit + 小艺 A2A + 分布式流转」** 架构。

## 1. 目录结构

- `AppScope/`：应用全局配置（Bundle: `com.zhixi.ai.app`）。
- `entry/src/main/module.json5`：配置 `EntryAbility`（启用 `continuable: true` 与 `zhixi://open` 深链）与 `EntryFormAbility` 桌面服务卡片，以及网络、麦克风、分布式数据协同权限。
- `entry/src/main/ets/common/AppConfig.ets`：华为云后端与 Web 端地址配置。
- `entry/src/main/ets/common/ZhiXiApi.ets`：基于 `@kit.NetworkKit` 直连 FastAPI 华为云适配接口（`/system/capabilities`、`/srs/due`、`/srs/review`、`/celia/a2a/invoke`、`/harmony/continuation/state`）。
- `entry/src/main/ets/common/HuaweiAccountHelper.ets`：基于 `@kit.AccountKit` 实现华为账号一键授权与演示会话无缝兜底。
- `entry/src/main/ets/entryability/EntryAbility.ets`：实现 `onContinue` / `onNewWant` 真机分布式流转状态恢复与 `zhixi://open/*` 协议拉起。
- `entry/src/main/ets/entryformability/EntryFormAbility.ets` & `widget/pages/ReviewCard.ets`：2x2 / 2x4 桌面复习服务卡片。
- `entry/src/main/ets/pages/Index.ets`：四标签原生工作台（总览·小艺 / 今日复习 / 3D 星图 ArkWeb 桥接 / 多端·我的）。

## 2. 华为云 `.env` 关键配置说明（填好即全绿运行）

在仓库根目录 `ZhiXi-AI/.env` 中配置以下华为云参数（完整示例见 `.env.example`）：

| 华为云服务 | 对应环境变量 | 说明 |
| :--- | :--- | :--- |
| **ModelArts MaaS（盘古/DeepSeek）** | `LLM_PROVIDER=huawei_maas`、`HUAWEI_MAAS_API_KEY`、`HUAWEI_MAAS_BASE_URL`、`HUAWEI_MAAS_MODEL` | 统一驱动问答、编译抽取、智创工坊与小艺 A2A |
| **IAM 统一认证（OBS/SIS/OCR 共用）** | `HUAWEI_CLOUD_AK`、`HUAWEI_CLOUD_SK`、`HUAWEI_CLOUD_PROJECT_ID`、`HUAWEI_CLOUD_REGION=cn-north-4` | 后端纯 Python 使用 `SDK-HMAC-SHA256` 自动签名 |
| **OBS 对象存储** | `HUAWEI_OBS_ENDPOINT`、`HUAWEI_OBS_BUCKET`、`HUAWEI_OBS_PREFIX=zhixi/` | 多媒体封面与导出文件存储，暴露 `/huawei/obs/upload` |
| **SIS 语音交互** | `HUAWEI_SIS_ENDPOINT`、`HUAWEI_SIS_TTS_PROPERTY=chinese_xiaoyan_common` | 自动接管 `/tts/speak`，未配置时降级本地 TTS |
| **OCR 文字识别** | `HUAWEI_OCR_ENDPOINT` | 板书/PPT/错题截图文字识别，暴露 `/huawei/ocr/extract` |
| **RDS (GaussDB/PostgreSQL)** | `DATABASE_URL=postgresql+asyncpg://user:pass@host:5432/zhixi` | `app/database.py` 自动识别非 SQLite 连接池 |
| **DCS Redis** | `HUAWEI_REDIS_URL=redis://:pass@host:6379/0` | 用于分布式跨端流转（`Continuation`）状态同步 |
| **华为账号 OAuth 2.0** | `HUAWEI_OAUTH_CLIENT_ID`、`HUAWEI_OAUTH_CLIENT_SECRET`、`HUAWEI_OAUTH_REDIRECT_URI` | 开通 `/auth/huawei/qrcode` 与 `/auth/huawei/callback` |

## 3. DevEco Studio 5.0+ 运行步骤

1. 使用 **DevEco Studio 5.0.0+** 打开 `ZhiXi-AI/harmonyos/` 目录。
2. 等待 `hvigor` 同步依赖完成，若使用真机请配置自动签名（`File -> Project Structure -> Signing Configs`）。
3. 启动华为云或本地知析后端（8000 端口）与前端（3000 端口），若在真机运行请将 `Index -> 多端·我的` 中的服务地址改为服务器域名或局域网 IP。
4. 点击 `Run 'entry'` 即可体验原生桌面卡片、小艺 A2A、SM-2 复习打卡与 3D 星图混排页面。
