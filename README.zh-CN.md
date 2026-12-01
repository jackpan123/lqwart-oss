# LQW Art

**开源、可自托管的 AI 创作工作室：图片、视频、音频与多镜头故事。**

[English](./README.md) · [自托管指南](./docs/self-hosting.md) · [架构说明](./docs/architecture.md) · [参与贡献](./CONTRIBUTING.md)

LQW Art 把众多生成模型放进同一个工作台。你提供模型服务商的密钥，应用负责路由、以积分计价、任务追踪、共享媒体库和团队工作区。导演（Director）智能体可以把一句话的创意变成经过策划、拍摄与剪辑的短片。

> 本代码库来自一个线上运行的服务，按现状开源。部分地方仍有粗糙之处，注释以中文为主；欢迎提交 issue 和 PR。

## 功能

- **图片**：多模型文生图、编辑、扩图、放大、换背景与替换背景、换脸、多视角与机位控制。
- **视频**：文生视频、图生视频、动起来、延长、换风格、重新打光、替换角色、对口型、动作同步、放大。
- **音频**：音乐、配音、音色设计与克隆、音效、变声。
- **角色与 3D 世界**：一次定义角色或高斯泼溅世界，在各个工具中复用。
- **导演**：多智能体协作完成剧本、提出锚点（角色、风格、关键画面）、拍摄保持同一张脸的多角度镜头、在时间轴上排布并导出成片（ffmpeg）。
- **Ori**：以对话方式进入所有工具，自动模式下可由智能体代为下单生成。
- **积分账本**：按模型计价，任务运行期间冻结，失败自动解冻，积分可设有效期，支持工作区积分池。
- **工作区、角色权限与管理后台**：用户、角色与权限、积分发放、模型供应商路由、模板与站点设置。
- **中英双语** 界面（next-intl），MDX 博客、更新日志与使用指南（fumadocs）。

本项目不包含支付功能：运营者通过管理后台或命令行为用户发放积分。

## 模型服务商

适配器位于 `src/extensions/ai/`：fal、OpenRouter、OpenAI、Google Gemini、xAI、Reve、BytePlus ModelArk（Seedream、Seedance、Seed Speech）、可灵、MiniMax，以及部署在 Modal 上的自托管 ComfyUI 工作流（`workflows/`）。未配置密钥的服务商会被跳过，路由到它的任务会失败并退回积分。

## 技术栈

Next.js 16（App Router）与 React 19 · Tailwind CSS 4 与 shadcn/ui · PostgreSQL + Drizzle ORM · better-auth（含组织）· 基于 Hono 的任务受理、执行与渲染服务 · Cloudflare R2 或任意 S3 兼容存储 · 可选 Upstash Redis · 可部署到 Cloudflare Workers（OpenNext）或任意 Node 环境。

## 快速开始

环境要求：Node.js 22+、pnpm 10、PostgreSQL 15+。

```bash
git clone https://github.com/jackpan123/lqwart-oss.git
cd lqwart-oss
pnpm install
cp .env.example .env    # 至少填写 DATABASE_URL 和 AUTH_SECRET
pnpm db:migrate
pnpm dev
```

打开 http://localhost:3000 注册账号，然后把自己设为管理员并发放一些积分：

```bash
pnpm rbac:init --admin-email=you@example.com
pnpm credits:grant --email=you@example.com --credits=1000 --confirm
```

管理后台位于 `/admin`。要真正生成媒体，还需要启动后端服务、配置媒体存储桶和至少一个服务商密钥，详见 [docs/self-hosting.md](./docs/self-hosting.md)。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 启动 Web 应用（热更新） |
| `pnpm services:dev:api` / `pnpm services:dev:executor` | 启动后端服务（热更新） |
| `pnpm typecheck` | TypeScript、迁移登记与定义产物校验 |
| `pnpm test` | 单元与集成测试（Vitest、PGlite） |
| `pnpm db:migrate` | 执行数据库迁移 |
| `pnpm rbac:init` / `pnpm rbac:assign` | 初始化角色与权限 / 为用户分配角色 |
| `pnpm credits:grant` | 为用户发放积分（不带 `--confirm` 时只预览） |
| `pnpm cf:deploy` | 构建并部署 Web 应用到 Cloudflare Workers |

## 许可证

[Apache License 2.0](./LICENSE)。第三方组件沿用各自的许可证，见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

生成内容受你所接入的模型服务商条款约束。服务条款、隐私政策与内容审核由运营者自行负责，模板位于 `content/pages/`。
