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
#
# The browser is the producer's own: the same `hyperframes browser ensure` as packages/render-server/Dockerfile
# installs the same chrome-headless-shell build here, and CF_PARITY_CHROME points the client's Playwright launch at it
# (tests/parity/browser-args.ts). Playwright's Chromium stays installed for its system libraries and as the fallback
# when CF_PARITY_CHROME is unset.
FROM --platform=linux/amd64 oven/bun:1.4.2 AS bun

FROM --platform=linux/amd64 node:22-bookworm
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx --yes playwright@1.62.1 install --with-deps chromium \
	&& chmod -R a+rX /ms-playwright \
	&& rm -rf /root/.npm /var/lib/apt/lists/*
# The producer's chrome-headless-shell, downloaded as a non-root user (as in the render-server image) into a fixed
# cache under /opt/hf; the container runs as the runner's uid with HOME=/tmp, so the tree is made world-readable and
# a stable link names the version folder. The build fails unless exactly one shell is found and it starts.
RUN mkdir -p /opt/hf && chown node:node /opt/hf
USER node
RUN HOME=/opt/hf npx --yes hyperframes@0.9.107 browser ensure && rm -rf /opt/hf/.npm
USER root
RUN set -eu; \
	shells="$(find /opt/hf -type f -name chrome-headless-shell -path '*linux64*')"; \
	test "$(printf '%s\n' "$shells" | grep -c .)" -eq 1 || { echo "expected one chrome-headless-shell under /opt/hf, found: $shells" >&2; exit 1; }; \
	ln -s "$(dirname "$shells")" /opt/hf/shell; \
	chmod -R a+rX /opt/hf; \
	/opt/hf/shell/chrome-headless-shell --version
ENV CF_PARITY_CHROME=/opt/hf/shell/chrome-headless-shell
