#!/usr/bin/env bash
# Deploy the publish service at one exact commit of this repository, on the gethologram.ai VPS (HK-57).
#
#   deploy/publish/deploy.sh <commit or ref>        run on the VPS, from /root/hub-publish
#
# The image is built from that commit's deploy/publish/Dockerfile and tagged with the commit, so the running service
# names the source it came from. The new container must answer what it publishes before the old one is forgotten;
# otherwise the previous image is put back. Routing is deploy/caddy/gethologram.ai.caddy.
set -euo pipefail
REF=${1:?usage: deploy.sh <commit or ref>}
DIR=${PUBLISH_DIR:-/root/hub-publish}
REPO=https://github.com/Hologram-Technologies/hub.git
CADDY=${CADDY_CONTAINER:-twenty-caddy-1}

cd "$DIR"
mkdir -p state
# The service runs as the image's unprivileged user, which owns only what it writes.
chown 1000:1000 state
[ -d src/.git ] || git clone -q --depth 1 "$REPO" src
git -C src fetch -q --depth 1 origin "$REF"
git -C src checkout -q FETCH_HEAD
rev=$(git -C src rev-parse --short=12 HEAD)
image=hub-publish:$rev
docker build -q -f src/deploy/publish/Dockerfile -t "$image" src >/dev/null

previous=$(sed -n 's/^PUBLISH_IMAGE=//p' .env 2>/dev/null || true)
echo "PUBLISH_IMAGE=$image" > .env
cp src/deploy/publish/docker-compose.yml docker-compose.yml
docker compose up -d >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$CADDY" wget -q -O - http://hub-publish:8790/_hologram/publish >/dev/null 2>&1; then
    echo "publish: $image serving"
    exit 0
  fi
  sleep 1
done
echo "publish: $image did not answer; putting $previous back"
if [ -n "$previous" ]; then echo "PUBLISH_IMAGE=$previous" > .env; docker compose up -d >/dev/null; fi
exit 1
