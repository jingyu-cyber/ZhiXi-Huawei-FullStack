# 知析 ZhiXi — 华为云全栈 & HarmonyOS NEXT 智能学习导航系统

> **汇天下之知，燃求知之志 · 全网皆课堂，让求知有回响**  
> 基于 **华为云 ModelArts MaaS（盘古大模型）· 华为云 SIS · 华为云 OCR · 华为云 OBS · 华为云 DCS Redis · 华为云 CodeArts · 华为账号 Account Kit · HarmonyOS NEXT 小艺 A2A** 全栈底座打造的 AI 个人学习与知识导航智能体系统。

[![Huawei Cloud](https://img.shields.io/badge/Huawei_Cloud-ModelArts_MaaS_%E7%9B%98%E5%8F%A4-E60012?style=flat-square&logo=huawei&logoColor=white)](https://www.huaweicloud.com/product/modelarts.html)
[![HarmonyOS NEXT](https://img.shields.io/badge/HarmonyOS_NEXT-Celia_A2A_%E5%B0%8F%E8%89%BA%E6%B5%81%E8%BD%AC-0A59F7?style=flat-square)](https://developer.harmonyos.com/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI_%2B_SQLAlchemy_Async-009688?style=flat-square)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js_16_%2B_Three.js-111827?style=flat-square)](https://nextjs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](./LICENSE)

<p align="center">
  <img src="./docs/images/zhixi_official_poster.jpg" alt="知析 ZhiXi 华为全栈项目主海报" width="100%" />
</p>
<details>
<summary>点击展开 · 项目宣传海报（zhixi_promo_poster）</summary>
<p align="center">
  <img src="./docs/images/zhixi_promo_poster.png" alt="知析 ZhiXi 项目宣传海报" width="100%" />
</p>
</details>

---

## 一、项目背景与核心亮点

大学生与终身学习者长期面临多平台学习内容碎片化（B 站课程、中国大学 MOOC、知乎专栏、小红书/抖音学习笔记）、学完即忘、检索难回看、多终端割裂等痛点。**知析 ZhiXi** 以华为云全栈为基座、以 **「小析」学习智能体** 为交互核心，打通「多源知识采集 → 盘古知识编译 → 3D 知识宇宙 → 证据级原片溯源问答 → 智创工坊创作 → 鸿蒙多端流转」完整闭环：

- **🌐 全网多源知识编译**：支持 B 站按需扫码收藏同步、中国大学 MOOC、知乎、小红书、抖音一键链接/小窗剪藏及 **华为云 OCR** 截图识别，自动提炼 `Concept → Claim → Segment` 三级可追溯知识结构，支持全库 6 层联动检索与 ChromaDB 向量自动同步。
- **🔬 证据级精准问答与教学公式排版**：提问即联动检索个人视频片段、知识图谱邻接边、文献精读库与向量库，支持点击 `[1][2]` 角标秒级跳播原视频对应时间戳；当库内资料不足时自动切换盘古教学精讲模式并内置可读数学公式排版，杜绝机械拒答。
- **🎙 全站本地智能体级语音中控（`Alt + X` / 语音唤醒）**：支持「你好小析 / 你好知析 / 小析小析」实时唤醒、浏览器语音输入与 **华为云 SIS** 语音转写识别，可跨越 13 个核心功能页面自动填参并执行操作（如语音生成 PPT、绘制 2D/3D 图表、切换城市天气、知识花园浇水、进入 3D 图谱）。
- **🎨 智创工坊 V2 四大创作引擎**：
  - **PPT 工坊**：生成结构化逻辑分镜 + 矢量架构图，支持一键导出可编辑 `.pptx`；
  - **文献精读**：支持 PDF / Word (`.docx`) / TXT 上传解析与 4 模式（精准答疑/苏格拉底引导/通俗拆解/出题检验）持久化 AI 导师对话；
  - **图表画室**：支持全属性自定义图表、2D 数学函数坐标图与基于 WebGL Three.js 的交互式 3D 曲面图表；
  - **配图工坊**：接入 AI 视觉创意生图与矢量插画双引擎。
- **📱 鸿蒙全场景多端流转与小艺 A2A**：实现 `/.well-known/agent.json` 标准 Agent Card 与小艺 A2A 调度接口，支持手机 / 平板 / 手表 / 耳机 / 智慧屏五端实机配对二维码、SSE 伴随端实时同步与 HarmonyOS NEXT 原生 ArkTS 工程。

---

## 二、华为云全栈技术架构与研发闭环

<p align="center">
  <img src="./docs/images/zhixi_huaweicloud_arch.png" alt="知析 ZhiXi 华为云全栈系统架构图" width="100%" />
</p>

| 华为云 / 鸿蒙能力 | 在知析 ZhiXi 中的工程落地 | 核心代码模块 |
|---|---|---|
| **华为云 ModelArts MaaS（盘古大模型）** | 知识图谱概念/论断抽取、证据级多轮问答、智创工坊 PPT/文献精读、小艺 A2A 推理与多模型故障自动转移 | [`app/services/llm_provider.py`](./app/services/llm_provider.py)、[`app/services/evidence_qa.py`](./app/services/evidence_qa.py) |
| **华为云 SIS 语音交互** | 全站「小析」语音识别（ASR）与多场景伴学语音播报（TTS）双引擎驱动 | [`app/services/huawei_cloud.py`](./app/services/huawei_cloud.py)、[`app/routers/tts.py`](./app/routers/tts.py) |
| **华为云 OCR 通用文字识别** | 课程板书、PPT 截图与多平台图文笔记的图像文字抽取并直接写入知识库 | [`app/services/huawei_cloud.py`](./app/services/huawei_cloud.py)、[`app/routers/knowledge.py`](./app/routers/knowledge.py) |
| **华为云 OBS 对象存储** | 课程附件、导出报告、生成海报等静态资产与媒资云端托管 | [`app/services/huawei_cloud.py`](./app/services/huawei_cloud.py) |
| **华为云 DCS Redis** | 编译任务状态、多端配对通道与热数据缓存加速（无配置时平滑降级） | [`app/routers/huawei.py`](./app/routers/huawei.py) |
| **华为云 RDS 数据库（生产可选）** | 依托 SQLAlchemy Async 兼容华为云 RDS（PostgreSQL/MySQL）与本地 SQLite WAL | [`app/database.py`](./app/database.py) |
| **华为账号 Account Kit OAuth 2.0** | 安全扫码登录、稳定 `owner_mid` 跨会话数据隔离与 B 站按需扫码解耦 | [`app/routers/auth.py`](./app/routers/auth.py)、[`app/utils.py`](./app/utils.py) |
| **HarmonyOS NEXT & 小艺 A2A** | 标准 Agent Card 暴露、ArkTS 原生卡片/流转封装及 SSE 实机伴随页同步 | [`harmonyos/`](./harmonyos)、[`frontend/app/harmony/`](./frontend/app/harmony) |
| **华为云码道 CodeArts 代码智能体** | 需求拆解、全栈代码生成、单测门禁验证与 ECS 自动化部署流水线 | [`mcp_server/`](./mcp_server)、[`skills/`](./skills) |

<p align="center">
  <img src="./docs/images/ict_fig_tech_ring.png" alt="华为云全栈技术能力环" width="48%" />
  <img src="./docs/images/ict_fig1_pipeline.png" alt="知识编译与多端流转流水线" width="48%" />
</p>

---

## 三、系统实机界面全景展示

<p align="center">
  <img src="./docs/images/ict_fig10_web_grid.png" alt="知析 ZhiXi 全站核心功能界面全景" width="100%" />
</p>

<details open>
<summary><b>点击展开 / 收起各核心页面实拍高清截图</b></summary>

| 3D 水晶球全栈登录门户 | 小析实时语音伴学空间 |
|---|---|
| <img src="./docs/images/web_01_landing.jpg" alt="3D 登录门户" width="100%" /> | <img src="./docs/images/web_02_buddy.jpg" alt="小析伴学" width="100%" /> |
| **3D 功能宇宙与星座航道地图** | **学习总览控制台 & 待复习追踪** |
| <img src="./docs/images/web_03_galaxy.jpg" alt="3D 功能宇宙" width="100%" /> | <img src="./docs/images/web_04_dashboard.jpg" alt="学习总览" width="100%" /> |
| **证据级原片溯源问答 & 公式精讲** | **智创工坊 V2 · 3D 曲面与图表画室** |
| <img src="./docs/images/web_05_qa_good.jpg" alt="证据级问答" width="100%" /> | <img src="./docs/images/web_06_studio_3d.jpg" alt="智创工坊 3D 图表" width="100%" /> |
| **跨源知识库问答 · 傅里叶变换原理解析** | **鸿蒙全场景多端流转与小艺 A2A 控制台** |
| <img src="./docs/images/web_05_qa.jpg" alt="跨源知识库问答与傅里叶变换原理解析" width="100%" /> | <img src="./docs/images/web_07_harmony.jpg" alt="鸿蒙全场景多端流转与小艺 A2A 控制台" width="100%" /> |

</details>

---

## 四、量化评测与教学成效数据

<p align="center">
  <img src="./docs/images/ict_fig5_accuracy.png" alt="检索准确率与知识覆盖度对比" width="48%" />
  <img src="./docs/images/ict_fig6_performance.png" alt="并发延迟与系统响应性能对比" width="48%" />
</p>
<p align="center">
  <img src="./docs/images/ict_fig7_efficiency.png" alt="学习效率与知识沉淀提升" width="48%" />
  <img src="./docs/images/ict_fig8_education.png" alt="间隔重复留存率与教学成效评估" width="48%" />
</p>

---

## 五、端云协同硬件形态概念 · 知析 Buddy 2.0

面向宿舍、自习室与校园伴学场景，同步设计了「**知析 Buddy 2.0**」桌面情感伴学硬件概念系列（耳罩狗 / 学院猫头鹰 / 书包仓鼠），与华为云盘古大模型及鸿蒙全场景生态互联：

<p align="center">
  <img src="./docs/images/zhixi_buddy_2_0_lineup.png" alt="知析 Buddy 2.0 硬件家族矩阵" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/zhixi_buddy_bear_2_0.jpg" alt="Buddy 耳罩狗 2.0" width="32%" />
  <img src="./docs/images/zhixi_buddy_hamster_2_0.jpg" alt="Buddy 书包仓鼠 2.0" width="32%" />
  <img src="./docs/images/zhixi_buddy_campus_scene.jpg" alt="大学生校园伴学场景" width="32%" />
</p>
<p align="center">
  <img src="./docs/images/ict_fig_buddy_projection.png" alt="知析 Buddy 全息投影与桌面协同" width="49%" />
  <img src="./docs/images/buddy_bear_hero.jpg" alt="Buddy 耳罩狗桌面形象" width="49%" />
</p>
<p align="center">
  <img src="./docs/images/buddy_study_scene.jpg" alt="宿舍自习专注陪学场景" width="49%" />
  <img src="./docs/images/buddy_comfort_scene.jpg" alt="情绪减压与夜间舒缓陪伴场景" width="49%" />
</p>

### 研发团队风采

<p align="center">
  <img src="./docs/images/team_photo.jpg" alt="知析 ZhiXi 研发团队合影" width="76%" />
</p>

---

## 六、项目工程目录

```text
ZhiXi-Huawei-FullStack/
├── app/                     # FastAPI 异步后端（路由器、ORM 模型、华为云服务、RAG/图谱/SRS 引擎）
│   ├── routers/             # auth / compile / evidence / huawei / studio / srs / search / tree ...
│   ├── services/            # llm_provider / huawei_cloud / evidence_qa / knowledge_compiler / agent ...
│   └── utils.py             # owner_scope_clause 多租户严格隔离工具
├── frontend/                # Next.js 16 + React 19 + TypeScript + Three.js 前端应用（25 路由）
│   ├── app/                 # landing / buddy / galaxy / qa / compile / studio / harmony / companion ...
│   ├── components/          # GlobalVoiceAgent / PlanetDockOrb / XiaoyiDesktopPet / StudioChartWorkbench ...
│   └── lib/                 # agentCommandBus / voiceIntent / mathRender / studioApi / api ...
├── harmonyos/               # HarmonyOS NEXT 原生 ArkTS 工程（卡片、小艺 Intent 与流转客户端）
├── mcp_server/              # 知析运维与质量门禁 MCP 服务
├── scripts/                 # sync_db_and_vectors.py 等数据库与 ChromaDB 幂等同步脚本
├── skills/                  # 华为全栈工程规范与自动化检查 Skills
├── test/                    # 后端异步隔离、持久化、证据问答与工坊单元测试套件
├── docs/images/             # 项目架构图、实机截图、量化评测与硬件概念配图
├── .env.example             # 纯华为全栈脱敏配置模板
├── requirements.txt         # Python 依赖清单
└── LICENSE                  # MIT 开源许可证
```

---

## 七、快速启动与本地验证

### 1. 环境配置
```bash
cp .env.example .env
# 在 .env 中填入你的华为云 ModelArts MaaS Key、IAM AK/SK/ProjectID 等配置
```

### 2. 启动后端（FastAPI）
```bash
python -m venv .venv
# Windows: .venv\Scriptsctivate   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### 3. 启动前端（Next.js 16）
```bash
cd frontend
npm install
npm run dev
# 访问 http://localhost:3000
```

### 4. 运行质量门禁测试
```bash
# 后端语法与核心单元测试
python -m compileall -q app scripts
python -m unittest test/test_evidence_qa_db_sharing.py test/test_t02_t29_persistence.py test/test_auth_local_and_srs.py test/test_studio_and_platforms.py

# 前端类型、Lint 与单测
cd frontend
npx tsc --noEmit
npx eslint lib/mathRender.ts lib/voiceIntent.ts
npm test
```

---

## 八、开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎交流与二次开发。
