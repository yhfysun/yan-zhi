ARG NODE_IMAGE=docker.m.daocloud.io/library/node:22-bookworm-slim
ARG NPM_REGISTRY=https://registry.npmmirror.com
FROM ${NODE_IMAGE}
ARG NPM_REGISTRY

ENV CI=1
ENV npm_config_registry=${NPM_REGISTRY}
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY}
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tar xz-utils \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@11.20.0 --activate
WORKDIR /work
COPY . .
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    --mount=type=cache,target=/root/.cache/node/corepack \
    pnpm install --frozen-lockfile --ignore-scripts --filter @yan-zhi/desktop --prod \
  && pnpm install --frozen-lockfile --ignore-scripts \
    --filter @yan-zhi/server... \
    --filter @yan-zhi/web...

CMD ["bash"]
