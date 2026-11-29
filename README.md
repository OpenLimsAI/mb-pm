# CMC-PMS · 迈博药业应用门户与项目管理

## 项目简介

面向制药企业管理者与研发团队，提供员工应用门户和 CMC 研发项目管理。
工作台从上到下分为 AI 智能、知识信息、业务管理、数据管理和功能设置五个版块，连接 AI 助手、研究报告、我的笔记、知识库与项目管理；身份及角色由 mb-casd（Casdoor）IAM 统一管理。
各应用采用极光青高效工作台：浅色顶栏、紧凑导航与统一返回入口；项目默认卡片直达，研究报告保留富文本、引用、版本与导出。
我的笔记采用来源分类、笔记列表与正文三栏，支持面板内阅读和文档式可视编辑，跨应用摘录按已验证账号隔离；报告入口默认进入主页。笔记行为见[我的笔记](docs/personal-notes.md)，设计规范与验收边界见[高效工作台](docs/efficient-workspace.md)。
旧行业信息保持下线；「知识源」管理共享论文与文件夹，支持来源收录、全文检索、页内阅读、智能集合、规则归档和按需研究；[20 项增强](docs/knowledge-source-v3.md)列明权限与范围。
本仓库包含门户、项目管理前后端、AI 助手、研究报告、独立笔记及知识源应用；企业知识库是独立服务。

## 快速启动

需要 Node.js 20.19+。在项目根目录执行，先预览界面：

```sh
npm ci
VITE_USE_API=false npm run dev
```

打开 `http://localhost:1234/login`，点击「界面预览」；项目管理演示入口为 `/dashboard`。
此模式不验证登录、不连接客户数据库。真实运行需 Python 3.11、后端及可访问的 IAM，
配置和启动步骤见 [本地开发与测试](docs/development.md)，当前本地整合来源见[统一工作副本](docs/local-unified-workbench.md)。
本地工作台的知识库入口在当前标签页进入`localhost:4322`，需另行启动知识库前端。

## 架构

React 19 / TypeScript / Vite 前端 + FastAPI / SQLAlchemy 后端。
生产构建为同一个 Docker 镜像，同源提供页面及 API；生产使用 PostgreSQL，本地可用 SQLite。
门户与 PM 按域名分流，IAM 与知识库独立运行。

```text
src/       页面、组件、状态与 API 客户端
backend/   接口、权限、数据模型及测试
docs/      功能、配置、开发与部署说明
deploy/    部署配置及历史发布记录
```

系统拓扑、身份流程及关键实现见 [架构说明](docs/architecture.md)。

## 功能概览

| 功能 | 作用 |
|---|---|
| 员工门户 | 顶部导航直达五个版块，主数据和账号管理收于功能设置 |
| 数据备份 | 分类检索文件、查看健康提醒、调整每日计划并选择删除历史副本 |
| 回音壁 | 按应用提交问题、附图回复并直接标记已修复 |
| AI 助手 | 后台问答与停止恢复、项目/知识库来源、长期任务摘要和运行诊断 |
| 知识源 | [文件整理与批量操作](docs/knowledge-source-simple-ui.md)、[定时导入电脑文件夹，按名称或路径选择服务器文件夹](docs/knowledge-folder-imports.md)、来源收录、全文阅读及证据研究 |
| 研究报告 | 连续写作、AI 修改对比、证据引用、协作批注、笔记联动、质量检查与成稿导出 |
| 我的笔记 | 三栏阅读、分类数量、文档式可视编辑、跨应用摘录、回收站恢复与彻底删除 |
| 账号管理 | 平台身份与 PM、知识库负责人 / 用户分区维护，管理员可改、项目负责人只读 |
| 项目总览 | 统一到期口径、风险直达、个人看板与站内通知 |
| 项目与模板 | 卡片直达、项目 Excel 往返、模板选择性升级及可解释加权进度 |
| 任务与甘特 | [任务编辑与排期](docs/pm-execution-improvements.md)支持冲突检查、里程碑联动和默认单项目甘特 |
| 人员负荷 | 按工作日历、协作者分摊和每周容量计算剩余负荷，支持请假及任务改派 |
| 财务 | 项目及任务预算、实际花费与费用明细对账及完工预测 |
| 项目 AI | [项目助手](docs/pm-ai-assistant.md)支持按条件查任务、长资料分步处理和分批核对修改 |
| [硬件资源分配](docs/hardware-allocation.md) | 配置双 GPU 的归属、vCPU、内存和业务网络，并在 KVM 宿主预检及应用方案 |
| 模型与参考价 | 支持 Kimi，选择时展示已核实的单价、币种、计费档位和官方来源 |
| 版本更新 | 在工作台查看功能说明与历史更新记录 |

自动问答与搜索配置见[使用说明](docs/assistant-auto-search.md)；DeepSeek 官方搜索可复用当前模型密钥，须由管理员启用。
项目协同、交付验收、联动排期、全任务基线及台账见[项目执行与协同](docs/pm-execution-improvements.md)。
Excel 回导、模板升级、进度权重及 AI 行动见[项目计划工具](docs/pm-planning-tools.md)，六类 AI 场景见[项目 AI 助手](docs/pm-ai-assistant.md)；外部接入见 [Agent 命令行与 MCP](docs/agent-cli.md)。
入口与边界见 [功能说明](docs/features.md)、[AI 助手](docs/ai-assistant.md)、[知识源](docs/knowledge-sources.md)、[研究报告工作台](docs/research-report-workbench.md) 和 [研究报告体验升级](docs/research-report-experience.md)。
工作台 `/model-settings` 是组织共享模型统一入口，供知识库问答、翻译、摘要和标签复用；统一接口兼容供应商工具调用的附加元数据。配置与授权边界见[知识库统一模型接口](docs/knowledge-ai-integration.md)，环境发布状态见[发布契约](deploy/parallel-test/releases/20261104-knowledge-unified-ai.md)。

## 配置与权限

前端参考 [`.env.local.example`](.env.local.example)，后端参考 [`backend/.env.example`](backend/.env.example)。
真实登录须填写 IAM 客户端配置及随机会话密钥，生产 HTTPS 启用 Secure Cookie。

账号和角色在 IAM 管理，日常通过门户「账号管理」维护（仅系统管理员 / 项目负责人可见）；个人用户名、密码在门户「我的设置」，项目管理 AI 功能统一进入「项目 AI 助手」，旧 AI 设置链接跳转助手并保留分析提示词，模型读取同一组织共享目录。共享模型及默认选择供组织成员共用；旧个人配置保留，不自动公开。当前变更与上线边界见[组织共享 AI 设置](docs/shared-ai-settings.md)。项目管理默认对组织内所有人开放，知识库需对应 KB 角色。
门户、PM 与 KB 各自检查权限并维护会话。门户与 PM 支持活跃续期，研究报告可在重登后恢复工作现场；时限、旧会话过渡与诊断见[会话配置](docs/configuration.md#独立门户与会话)。跨应用 SSO 须单独验收。
数据管理中的备份应用仅限系统管理员；范围、计划来源、历史清单及删除保护见[备份管理](docs/data-backup.md)。
变量、回调、开通方式及退出范围见 [配置与权限](docs/configuration.md)；原件、模型设置及密钥备份见[容器持久化](docs/configuration.md#容器业务数据持久化)；Kimi 与定价范围见[模型价格参考](docs/model-pricing.md)。
MDM 登记项目与 PM 执行项目的一对一关联见 [MDM 整合](docs/mdm-integration.md)；委托创建、统一退出及本阶段验收边界见 [第二阶段](docs/mdm-phase2.md)。

## 测试

安装开发依赖后，在项目根目录执行：

```sh
npm run build
npm run test:coverage
node scripts/test-portal-routing.mjs
npm run test:project-layout
(cd backend && .venv/bin/python -m pytest -q)
```

依赖安装、测试库要求及 CI 范围见 [本地开发与测试](docs/development.md#构建与测试)。
自动测试通过不代表真实用户登录或跨应用 SSO 已通过验收。
账号权限模块的覆盖率范围和 90% 门槛见上述测试说明。

## 部署

员工门户：<https://www.openlims.ai>；项目管理：<https://pm.openlims.ai>。
旧行业信息入口：<https://www.openlims.ai/information>，显示下线说明；实际环境状态见发布记录。
知识库：<https://kb.openlims.ai>；IAM：<https://iam.openlims.ai/login>。
主数据管理：<https://www.openlims.ai/mdm/>；路径路由、独立鉴权及迁移验收见[发布记录](deploy/parallel-test/releases/20261102-mdm-www-path.md)。

环境状态、备份、发版、验收与回滚以 [部署交接简明](docs/部署交接简明.md) 为准，
历史发布材料见 [部署记录](deploy/parallel-test/README.md)。运行手册包括[脱敏发布清单](deploy/security/README.md#脱敏发布清单)与[后台任务独立运行](docs/background-worker-runtime.md)。
知识库工具调用兼容修复已部署，真实模型工具轮与公网验证范围见[本次发布记录](deploy/parallel-test/releases/20261105-knowledge-ai-tool-response.md)。
安全控制、备份调度、最终镜像及剩余边界见 [2026-11 安全发布记录](deploy/parallel-test/releases/20261103-security-hardening.md)。
生产前端使用 `SOURCE_REVISION=<固定完整提交> npm run build:production`；发布前校验最终产物及匿名登录表单，见[生产构建检查](docs/production-build.md)。

## 更新记录链接

- [CHANGELOG](CHANGELOG.md)：历次代码变更。
- [版本更新维护说明](docs/releases/README.md)：维护内容源及生成 HTML。
- [独立版本更新页](public/release-notes.html)：生成的产品说明与历史记录。
- [文档维护约定](AGENTS.md)：本 README 的结构及后续更新规则。
