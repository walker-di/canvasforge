# syntax=docker/dockerfile:1
#
# Client side of the parity suite (CF-407): Node 22, Bun 1.4.2 and Playwright's Chromium 1.62.1 (the version the
# repository pins) with its system libraries, linux/amd64. The repository, with its node_modules installed by
# `bun install --frozen-lockfile` on the (Linux x64) runner, is bind-mounted at /repo when the container runs:
#
#   docker build --platform linux/amd64 -f tests/parity/client.Dockerfile -t canvasforge-parity-client tests/parity
#   docker run --rm --shm-size=1g --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/repo" -w /repo \
#     canvasforge-parity-client bun tests/parity/run.ts --only client
#
# The goldens are drawn with SwiftShader WebGL (tests/parity/vitest.config.ts), so they depend on this image, not on
# the host's GPU: baselines are made here only (plan section 2.14).
FROM --platform=linux/amd64 oven/bun:1.4.2 AS bun

FROM --platform=linux/amd64 node:22-bookworm
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx --yes playwright@1.62.1 install --with-deps chromium \
	&& chmod -R a+rX /ms-playwright \
	&& rm -rf /root/.npm /var/lib/apt/lists/*
