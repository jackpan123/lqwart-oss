# platform-api —— Cloud Run 镜像(W1 B 轨,ADR 0003 §2.1/§2.6)。
#
# 构建上下文 = 仓库根(见 .github/workflows/deploy-cloud-run.yml):
#   docker build -f services/platform-api/Dockerfile .
#
# 基镜 node:24-slim(glibc):W0 复盘明确 alpine/musl 与预编译二进制不兼容
# 的教训(fcntl64,.github/workflows/docker-build.yaml 头注),禁用 alpine。
# 旧根目录 Dockerfile / Dockerfile.worker 是上一代捐赠者,保留不动。
#
# 2026-07-29 W1-B 部署踩坑终审(推翻本文件历史注释里的两版中间结论):
# 公网 curl 服务 URL 的 /healthz 恒 Google HTML 404 的真相是 —— 字面路径
# /healthz 被 Cloud Run *.run.app 公网前端保留拦截,请求不达容器也无请求
# 日志;服务与其他一切路径自始至终可达(GCLB/GKE Ingress 同款已知行为)。
# 与镜像内容、基镜版本、大小、参数、区域、服务名、部署时机全部无关。
# 公网探活一律用 /livez(app.ts);/healthz 留给平台探针(平台侧直打容器,
# 不过公网前端)。基镜升 node:24-slim(当前 LTS)是排查中顺手升级,保留。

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
# (别名指向的内核地盘 —— W1-D 起服务代码引用 src/platform,镜像无需再改)。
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
COPY --from=builder /app/dist/services/platform-api ./dist/services/platform-api

# node:24-slim 自带非 root 用户 node(uid 1000)
USER node

# Cloud Run 注入 PORT(默认 8080),服务读 process.env.PORT
EXPOSE 8080
CMD ["node", "dist/services/platform-api/index.mjs"]
