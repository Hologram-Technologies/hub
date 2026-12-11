# The publish service as holohub.io runs it (HK-57), beside the server's IPFS node.
# Built from an exact commit of this repository by deploy/publish/deploy.sh. It holds the service, the
# Sigstore verifier the hub's pages use, and the signing policy generated from the hub's model.
FROM docker.io/library/node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
WORKDIR /app
COPY web/sigstore.mjs web/sigstore.mjs
COPY web/release.mjs web/pieces.mjs web/piece-hash.mjs web/piece-hash.wasm web/
COPY frame/panels.mjs frame/panels.mjs
COPY tools/blake3.mjs tools/blake3.mjs
# The containers rounds (HK-85, HK-86) check each block against its CID with the hub's own block code.
COPY web/containers.mjs web/containers.mjs
COPY web/kappa/ web/kappa/
COPY deploy/publish/publish.mjs deploy/publish/ledger.mjs deploy/publish/containers.mjs deploy/publish/policy.json deploy/publish/
USER node
ENV PORT=8790
CMD ["node", "deploy/publish/publish.mjs"]
