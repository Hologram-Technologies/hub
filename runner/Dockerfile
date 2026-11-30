# The local runner as a container (HK-58): one command builds it from main and
# starts it, and every Hugging Face tool pointed at it gets only bytes it has
# checked against the hub's signed index.
#
#   docker run -d --restart unless-stopped --name hologram -p 127.0.0.1:8788:8788 -v hologram:/cache $(docker build -q -f runner/Dockerfile https://github.com/Hologram-Technologies/hub.git#main)
#   export HF_ENDPOINT=http://127.0.0.1:8788 HF_HUB_DOWNLOAD_TIMEOUT=3600
#
# It is built from this repository's source rather than pulled from a
# registry, so what runs is what main holds. `--restart unless-stopped` brings
# it back after a reboot, and the `hologram` volume keeps the verified bytes, so
# a file checked once is not fetched again.
#
# Settings are runner/serve.mjs's, from the environment.
FROM docker.io/library/node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
WORKDIR /hub
COPY try/vendor/prism-code/src try/vendor/prism-code/src
COPY try/vendor/prism-code/package.json try/vendor/prism-code/package.json
COPY edge edge
COPY runner runner
COPY web/sigstore.mjs web/pieces.mjs web/piece-hash.mjs web/piece-hash.wasm web/piece-worker.mjs web/
RUN mkdir /cache && chown node:node /cache
USER node
ENV PORT=8788 CACHE_DIR=/cache
VOLUME /cache
EXPOSE 8788
CMD ["node", "runner/serve.mjs"]
