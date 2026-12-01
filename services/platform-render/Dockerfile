# platform-render —— Director 导出渲染服务(P6)。
#
# 结构照 services/platform-executor/Dockerfile(两阶段、node:24-slim、
# runner 只带 bundle),唯一实质差异:runner 层 apt 安装 ffmpeg/ffprobe。
# ffmpeg 装在**独立服务**而不是 executor:镜像层直接决定 min=0 冷启,
# executor 每天被 Scheduler 唤醒数百次,不给它背这几百 MB(摸底结论)。
#
# 禁用 alpine(musl 与预编译二进制不兼容,W0 教训)。
# 探活用 /livez(/healthz 被 *.run.app 前端保留拦截)。

FROM node:24-slim AS builder
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@10.14.0 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY tsconfig.json ./
COPY scripts/platform ./scripts/platform
COPY services ./services
COPY src ./src
RUN pnpm services:build

FROM node:24-slim AS runner
WORKDIR /app

# ffmpeg + ffprobe(渲染的全部系统依赖;--no-install-recommends 控层重)。
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

# 中文字幕字体:ffmpeg 拖进的 fontconfig-config 只带 DejaVu,无 CJK 字形,
# 中文 drawtext 必豆腐块 —— vendor Noto Sans CJK SC(SIL OFL,许可同目录)。
COPY services/platform-render/fonts ./fonts

COPY --from=builder /repo/dist/services/platform-render ./dist/services/platform-render

USER node

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "dist/services/platform-render/index.mjs"]
