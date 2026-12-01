# platform-executor —— Cloud Run 镜像(W1-B 骨架,ADR 0005 §2.1)。
#
# 构建上下文 = 仓库根(见 .github/workflows/deploy-cloud-run.yml):
#   docker build -f services/platform-executor/Dockerfile .
#
# 基镜 node:24-slim(glibc):W0 复盘明确 alpine/musl 与预编译二进制不兼容
# 的教训(fcntl64,.github/workflows/docker-build.yaml 头注),禁用 alpine。
# 结构与 services/platform-api/Dockerfile 严格同款,只换服务名。
#
# Cloud Run 公网 404 踩坑终审:字面路径 /healthz 被 *.run.app 公网前端
# 保留拦截,服务本身可达 —— 公网探活用 /livez。见 platform-api/Dockerfile
# 头注(2026-07-29 W1-B 对照实验结论)。

FROM node:24-slim AS builder
WORKDIR /app

# corepack 固定 pnpm 10(对齐 pnpm-lock.yaml lockfileVersion 9.0 与本地
# pnpm 10.14.0;package.json 暂无 packageManager 字段,故显式 prepare)。
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@10.14.0 --activate

COPY package.json pnpm-lock.yaml ./
# --ignore-scripts:跳过项目 postinstall(fumadocs-mdx 需要 Next 内容源,
# 服务打包用不到)。esbuild 等依赖的二进制经 optionalDependencies 分发,
# 不依赖 install 脚本(pnpm 10 默认也不执行依赖脚本)。
RUN pnpm install --frozen-lockfile --ignore-scripts

# 打包所需最小集:构建脚本 + 服务源码 + tsconfig(@/* 别名定义)+ src
# (别名指向的内核地盘 —— W1-E 起 executor 引用 src/platform,镜像无需再改)。
COPY tsconfig.json ./
COPY scripts/platform ./scripts/platform
COPY services ./services
COPY src ./src
RUN pnpm services:build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# 只带 bundle 产物,不带 node_modules(esbuild 已全量打包;pg-native 为
# external 的可选原生加速器,运行时缺席时 pg 自动走纯 JS 路径)。
COPY --from=builder /app/dist/services/platform-executor ./dist/services/platform-executor

# node:24-slim 自带非 root 用户 node(uid 1000)
USER node

# Cloud Run 注入 PORT(默认 8080),服务读 process.env.PORT
EXPOSE 8080
CMD ["node", "dist/services/platform-executor/index.mjs"]
