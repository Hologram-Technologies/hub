#!/bin/bash
# Publishes gethologram.ai from this repository (HK-57). Runs on the server as
# /root/hub/publish-site.sh, every 15 minutes from root's crontab:
#
#   */15 * * * * /root/hub/publish-site.sh >> /root/hub/publish-site.log 2>&1
#
# The site's bytes come only from the Pages site main deploys, and only as the
# files its site-manifest.json lists: each one must be the size and SHA-256
# listed, and the published directory holds those files and no others. The
# folder is built inside IPFS, because the server's disk cannot hold a second
# copy of the site, and a file whose hash the previous publish already holds is
# not fetched again.
set -euo pipefail

PAGES=https://hologram-technologies.github.io/hub
KEY=gethologram
STATE=/root/hub/publish-site.json

ipfs() { docker exec hub-ipfs ipfs "$@" < /dev/null; }
# The node's API, published on loopback only. A call through it takes tens of
# milliseconds where a command through docker exec takes most of a second, and
# the site has thousands of files.
API=http://127.0.0.1:5101/api/v0
api() {
  local call=$1
  shift
  local args=()
  for a in "$@"; do args+=(--data-urlencode "arg=$a"); done
  # Bounded, so a block the node no longer holds cannot hang the run while the
  # node looks for it on the network.
  curl -fsS --max-time 120 -X POST -G "${args[@]}" "$API/$call"
}
say() { printf '%s publish-site: %s\n' "$(date -u +%FT%TZ)" "$*"; }
refuse() { say "refused: $*"; exit 1; }

# The node shares its disk with the server's other services, so a publish stops
# before it takes the last of it.
MIN_FREE_MB=1500
room() {
  local free
  free=$(df --output=avail -m /root/hub/ipfs | tail -1 | tr -d ' ')
  [ "$free" -ge "$MIN_FREE_MB" ] || refuse "only $free MB free on the node's disk, below $MIN_FREE_MB"
}

exec 9>/root/hub/publish-site.lock
flock -n 9 || exit 0
tmp=$(mktemp -d)
dir=
published=0
unplaceable=0
# A run that stops before publishing leaves no folder in IPFS, so nothing it
# built is mistaken for a site.
#
# What it fetched and checked is kept, though: a first publish takes most of an
# hour, and a Pages deploy in that time changes a file and refuses the run, so
# a run that started again from nothing might never finish. The next run takes
# each file whose hash it already holds from here. Those blocks stay in the node
# until the next publish, whose garbage collection keeps only what that root
# names, and the state it writes then names only those. If a file the state
# names could not be placed, its block may be gone, so the kept files are
# dropped and the next run fetches every file again.
finish() {
  if [ "$unplaceable" = 1 ] && [ -f "$STATE" ]; then
    jq '.files = {}' "$STATE" > "$STATE.new" && mv "$STATE.new" "$STATE"
  elif [ "$published" != 1 ] && [ -s "$tmp/placed.tsv" ] && [ -f "$STATE" ]; then
    jq -Rn --slurpfile s "$STATE" \
      '$s[0] + {files: ($s[0].files + ([inputs | split("\t") | {(.[2]): {sha256: .[1], cid: .[0]}}] | add // {}))}' \
      "$tmp/placed.tsv" > "$STATE.new" && mv "$STATE.new" "$STATE"
  fi
  if [ "$published" != 1 ] && [ -n "$dir" ]; then
    ipfs files rm -r "$dir" >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap finish EXIT

curl -fsS --retry 6 --retry-all-errors --retry-delay 5 "$PAGES/site-manifest.json" -o "$tmp/manifest.json" || refuse "no site-manifest.json at $PAGES"
jq -e '.format == "hologram.hub.site/1" and (.revision | test("^[0-9a-f]{40}$")) and (.files | length > 0)' \
  "$tmp/manifest.json" >/dev/null || refuse "site-manifest.json is not a hologram.hub.site/1 list"
manifest=$(sha256sum < "$tmp/manifest.json" | cut -c1-64)
revision=$(jq -r .revision "$tmp/manifest.json")
[ -f "$STATE" ] || echo '{"manifest":"","root":"","files":{}}' > "$STATE"
# A scheduled build of the same commit can still change the site's data, so a
# build is told apart by its list, not by its revision.
[ "$(jq -r .manifest "$STATE")" = "$manifest" ] && exit 0
say "building $revision ($manifest)"

# A path is a name inside the site: no empty, dot or absolute segment, and no
# tab or newline, which would split it below.
jq -e 'all(.files[].path; (test("[\\t\\n]") | not) and (split("/") | all(. != "" and . != "." and . != "..")))' \
  "$tmp/manifest.json" >/dev/null || refuse "site-manifest.json names a path outside the site"

room
for old in $(ipfs files ls /publish-site 2>/dev/null); do
  ipfs files rm -r "/publish-site/$old"
done
dir="/publish-site/$manifest"
if ipfs files stat "$dir" >/dev/null 2>&1; then ipfs files rm -r "$dir"; fi
ipfs files mkdir -p --cid-version 1 "$dir"

# One pass says which files the previous publish already holds, by path and
# hash; only the others are fetched, checked and added.
fetched=0
: > "$tmp/placed.tsv"
while IFS=$'\t' read -r path size sha url cid; do
  if [ "$cid" = "-" ]; then
    room
    curl -fsS --retry 6 --retry-all-errors --retry-delay 5 "$PAGES/$url" -o "$tmp/file" || refuse "$path could not be fetched"
    [ "$(stat -c %s "$tmp/file")" = "$size" ] || refuse "$path is not the $size bytes the list names"
    [ "$(sha256sum < "$tmp/file" | cut -c1-64)" = "$sha" ] || refuse "$path is not the SHA-256 the list names"
    cid=$(curl -fsS -X POST -F "file=@$tmp/file" "$API/add?cid-version=1&raw-leaves=true&pin=false&quieter=true" | jq -r .Hash) \
      || refuse "$path could not be added"
    fetched=$((fetched + 1))
  fi
  printf '%s\t%s\t%s\n' "$cid" "$sha" "$path" >> "$tmp/placed.tsv"
done < <(jq -r --slurpfile state "$STATE" '.files[] as $f
  | ($state[0].files[$f.path]) as $held
  | [$f.path, ($f.size | tostring), $f.sha256, ($f.path | split("/") | map(@uri) | join("/")),
     (if $held != null and $held.sha256 == $f.sha256 then $held.cid else "-" end)] | @tsv' "$tmp/manifest.json")

# The directory is built through the API, one call per file. Each call leaves
# the change in the node's memory, and the node holds at most 256 of them
# before they must be written (Internal.MFSNoFlushLimit), so it writes every 200.
last=
pending=0
while IFS=$'\t' read -r cid _ path; do
  parent=$(dirname "$dir/$path")
  if [ "$parent" != "$last" ]; then
    curl -fsS -X POST -G --data-urlencode "arg=$parent" "$API/files/mkdir?parents=true&cid-version=1&flush=false" >/dev/null \
      || refuse "$parent could not be made in IPFS"
    last=$parent
    pending=$((pending + 1))
  fi
  api "files/cp?flush=false" "/ipfs/$cid" "$dir/$path" >/dev/null || { unplaceable=1; refuse "$path could not be placed in IPFS"; }
  pending=$((pending + 1))
  if [ "$pending" -ge 200 ]; then
    api files/flush "$dir" >/dev/null || refuse "the site could not be written in IPFS"
    pending=0
  fi
done < "$tmp/placed.tsv"
api files/flush "$dir" >/dev/null || refuse "the site could not be written in IPFS"

root=$(ipfs files stat --hash "$dir")
# What the name served until now, whoever published it, is replaced below.
name=$(ipfs key list -l | awk -v k="$KEY" '$2 == k { print $1 }')
previous=$(ipfs name resolve --offline "/ipns/$name" 2>/dev/null | sed 's|^/ipfs/||') || previous=
ipfs pin add "$root" >/dev/null
ipfs name publish -Q --key="$KEY" "/ipfs/$root" >/dev/null
published=1
jq -Rn --arg m "$manifest" --arg r "$root" --arg v "$revision" \
  '{manifest: $m, root: $r, revision: $v, files: ([inputs | split("\t") | {(.[2]): {sha256: .[1], cid: .[0]}}] | add)}' \
  "$tmp/placed.tsv" > "$STATE.new"
mv "$STATE.new" "$STATE"
if [ -n "$previous" ] && [ "$previous" != "$root" ]; then
  ipfs pin rm "$previous" >/dev/null 2>&1 || true
fi
# The replaced build's blocks are no longer pinned or named; take the disk back.
ipfs repo gc --quiet >/dev/null
say "published $revision as /ipfs/$root under $KEY ($fetched files fetched)"
