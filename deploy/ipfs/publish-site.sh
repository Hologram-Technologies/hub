#!/bin/bash
# Publishes gethologram.ai from this repository (HK-57). Runs on the server as
# /root/hub/publish-site.sh, every 15 minutes from root's crontab:
#
#   */15 * * * * /root/hub/publish-site.sh >> /root/hub/publish-site.log 2>&1
#
# The site's bytes come only from the Pages site main deploys, and only as the
# files its site-manifest.json lists: each one must be the size and SHA-256
# listed, and the published directory holds those files and no others. The
# folder is built inside IPFS one file at a time, because the server's disk
# cannot hold a second copy of the site, and a file whose hash the previous
# publish already holds is not fetched again.
set -euo pipefail

PAGES=https://hologram-technologies.github.io/hub
KEY=gethologram
STATE=/root/hub/publish-site.json

# Only an add reads standard input; every other call must leave it to the loop.
ipfs() { docker exec hub-ipfs ipfs "$@"; }
ipfs_add() { docker exec -i hub-ipfs ipfs add "$@"; }
say() { printf '%s publish-site: %s\n' "$(date -u +%FT%TZ)" "$*"; }
refuse() { say "refused: $*"; exit 1; }

exec 9>/root/hub/publish-site.lock
flock -n 9 || exit 0
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

curl -fsS --retry 3 "$PAGES/site-manifest.json" -o "$tmp/manifest.json" || refuse "no site-manifest.json at $PAGES"
jq -e '.format == "hologram.hub.site/1" and (.revision | test("^[0-9a-f]{40}$")) and (.files | length > 0)' \
  "$tmp/manifest.json" >/dev/null || refuse "site-manifest.json is not a hologram.hub.site/1 list"
manifest=$(sha256sum < "$tmp/manifest.json" | cut -c1-64)
revision=$(jq -r .revision "$tmp/manifest.json")
[ -f "$STATE" ] || echo '{"manifest":"","root":"","files":{}}' > "$STATE"
# A scheduled build of the same commit can still change the site's data, so a
# build is told apart by its list, not by its revision.
[ "$(jq -r .manifest "$STATE")" = "$manifest" ] && exit 0
say "building $revision ($manifest)"

# A path is a name inside the site: no empty, dot or absolute segment.
jq -e 'all(.files[].path; split("/") | all(. != "" and . != "." and . != ".."))' "$tmp/manifest.json" >/dev/null   || refuse "site-manifest.json names a path outside the site"

dir="/publish-site/$manifest"
if ipfs files stat "$dir" >/dev/null 2>&1; then ipfs files rm -r "$dir"; fi
ipfs files mkdir -p --cid-version 1 "$dir"
: > "$tmp/held.jsonl"
fetched=0
while IFS=$'\t' read -r path size sha url; do
  cid=$(jq -r --arg p "$path" --arg s "$sha" '.files[$p] | select(. != null and .sha256 == $s) | .cid' "$STATE")
  if [ -z "$cid" ]; then
    curl -fsS --retry 3 "$PAGES/$url" -o "$tmp/file" || refuse "$path could not be fetched"
    [ "$(stat -c %s "$tmp/file")" = "$size" ] || refuse "$path is not the $size bytes the list names"
    [ "$(sha256sum < "$tmp/file" | cut -c1-64)" = "$sha" ] || refuse "$path is not the SHA-256 the list names"
    cid=$(ipfs_add -Q --cid-version 1 --raw-leaves --pin=false < "$tmp/file")
    fetched=$((fetched + 1))
  fi
  parent=$(dirname "$dir/$path")
  ipfs files mkdir -p --cid-version 1 "$parent"
  ipfs files cp "/ipfs/$cid" "$dir/$path"
  jq -cn --arg p "$path" --arg s "$sha" --arg c "$cid" '{($p): {sha256: $s, cid: $c}}' >> "$tmp/held.jsonl"
done < <(jq -r '.files[] | [.path, (.size | tostring), .sha256, (.path | split("/") | map(@uri) | join("/"))] | @tsv' "$tmp/manifest.json")

root=$(ipfs files stat --hash "$dir")
ipfs pin add "$root" >/dev/null
ipfs name publish -Q --key="$KEY" "/ipfs/$root" >/dev/null
previous=$(jq -r .root "$STATE")
jq -s --arg m "$manifest" --arg r "$root" --arg v "$revision" '{manifest: $m, root: $r, revision: $v, files: add}' "$tmp/held.jsonl" > "$STATE.new"
mv "$STATE.new" "$STATE"
if [ -n "$previous" ] && [ "$previous" != "$root" ]; then
  ipfs pin rm "$previous" >/dev/null 2>&1 || true
fi
for old in $(ipfs files ls /publish-site); do
  [ "$old" = "$manifest" ] || ipfs files rm -r "/publish-site/$old"
done
say "published $revision as /ipfs/$root under $KEY ($fetched files fetched)"
