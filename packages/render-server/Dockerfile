# syntax=docker/dockerfile:1
#
# CanvasForge render server (plan section 2.12, CF-404): `node dist/server.js` on port 8080, with
# FFmpeg, the Chromium runtime libraries, the HyperFrames 0.9.107 headless shell and the Inter font
# (SIL OFL 1.1) as the image's only system font. linux/amd64 only.
#
# Build from the repository root (the package needs its workspace siblings):
#   docker build --platform linux/amd64 -f packages/render-server/Dockerfile -t canvasforge-render .
# Run:
#   docker run --rm -p 8080:8080 -e TOKEN=<secret> canvasforge-render

# ---------------------------------------------------------------------------------------------------
# Manifests only, so the dependency install below stays cached while sources change.
FROM --platform=linux/amd64 oven/bun:1.4.2 AS manifests
WORKDIR /src
COPY . .
RUN find . -name package.json -not -path '*/node_modules/*' -print0 | xargs -0 -I{} sh -c 'mkdir -p "/manifests/$(dirname "{}")" && cp "{}" "/manifests/{}"' \
	&& cp bun.lock /manifests/bun.lock

# ---------------------------------------------------------------------------------------------------
# Build: the packages' dist/ (tsc -b) and the HyperFrames runtime bundles, then a production-only
# install of @canvasforge/render-server and its workspace dependencies in /deploy.
FROM --platform=linux/amd64 oven/bun:1.4.2 AS build
WORKDIR /repo
COPY --from=manifests /manifests/ ./
# --ignore-scripts: no install script needs to run (puppeteer's Chrome download in particular).
RUN bun install --frozen-lockfile --ignore-scripts
COPY --from=manifests /manifests/ /deploy/
RUN cd /deploy && bun install --frozen-lockfile --production --ignore-scripts --filter @canvasforge/render-server
COPY . .
RUN bunx tsc -b && bun run build:runtime
RUN for pkg in core exporter-svg exporter-pdf exporter-hyperframes render-server; do \
		cp -r "packages/$pkg/dist" "/deploy/packages/$pkg/dist"; \
	done \
	&& cp LICENSE THIRD_PARTY_NOTICES.md /deploy/ \
	&& mkdir -p /fonts/inter \
	&& INTER_DIR="$(bun -e "import { dirname } from 'node:path'; console.log(dirname(Bun.resolveSync('@fontsource/inter/package.json', '/repo/packages/exporter-hyperframes')))")" \
	&& cp "$INTER_DIR"/files/inter-latin-*-normal.woff /fonts/inter/ \
	&& cp "$INTER_DIR"/LICENSE /fonts/inter/OFL.txt

# ---------------------------------------------------------------------------------------------------
FROM --platform=linux/amd64 node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
# FFmpeg (transcode, encode, audio mix), fontconfig, and the libraries chrome-headless-shell loads
# (the Debian list of `hyperframes browser` 0.9.107).
RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		ca-certificates ffmpeg fontconfig tini \
		libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libatspi2.0-0 \
		libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 \
	&& rm -rf /var/lib/apt/lists/*
# Inter (OFL) is the only system font: documents bring their own fonts in the bundle (the exporter
# requires a face for every family it draws), so this only backs CSS generic families.
COPY --from=build /fonts/inter /usr/share/fonts/truetype/inter
RUN fc-cache -f
RUN groupadd --system canvasforge && useradd --system --gid canvasforge --create-home --home-dir /home/canvasforge canvasforge
USER canvasforge
# The pinned HyperFrames CLI downloads its chrome-headless-shell into ~/.cache/hyperframes, where the
# producer looks for it. This comes before the application COPY, which changes with every commit, so
# the download stays a cached layer.
RUN npx --yes hyperframes@0.9.107 browser ensure && rm -rf /home/canvasforge/.npm
COPY --from=build --chown=root:root /deploy /app
WORKDIR /app/packages/render-server
ENV NODE_ENV=production PORT=8080 WORK_DIR=/tmp/canvasforge-render
EXPOSE 8080
# tini as PID 1 reaps the Chrome helper processes a killed browser leaves behind (node does not reap
# orphans) and forwards SIGTERM to node.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
