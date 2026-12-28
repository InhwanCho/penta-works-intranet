#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")"
case ${1:-} in
    --dry-run) mode=dry ;;
    --apply) mode=apply ;;
    *) echo 'run.sh --dry-run|--apply [--tracked]' >&2; exit 2 ;;
esac
extra=()
case ${2:-} in
    --tracked) extra=(-e TRACK_ONLY=1) ;;
    "") ;;
    *) exit 2 ;;
esac
state=${TRACKER_STATE:-"$HOME/.local/state/imaging-tracker"}
mkdir -p "$state"
exec 9>"$state/run.lock"
flock -n 9 || { echo '이미 실행 중' >&2; exit 1; }
work=$(mktemp -d "$state/run.XXXXXX")
name=imaging-tracker-$$
cleanup() {
    docker rm -f "$name" >/dev/null 2>&1 || :
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
image=${TRACKER_IMAGE:-intranet-imaging:local}
if [[ -z ${TRACKER_IMAGE:-} ]]; then
    docker build -t "$image" . >&2
fi
run=(docker run --name "$name" --rm --init -i --cpus=1 --memory=1024m --memory-swap=1024m
     --cap-drop ALL --security-opt=no-new-privileges --read-only --pids-limit=48
     --tmpfs /tmp:rw,noexec,nosuid,size=192m --ulimit nofile=128:128)
db=("${run[@]}" --network "${DB_NETWORK:-pentaworks-intranet_default}"
    --env-file "${DB_ENV:-$HOME/pentaworks-secrets/imaging.env}" "$image" python db.py)
[[ -f "$state/cache.json" ]] || echo '{}' > "$state/cache.json"
"${db[@]}" snapshot < "$state/cache.json" > "$work/input" || { cat "$work/input"; exit 1; }
timeout -k 20 100m "${run[@]}" "${extra[@]}" "$image" python collect.py < "$work/input" > "$work/output"
"${run[@]}" --network none "$image" python -c '
import json,sys
data=json.load(sys.stdin)["cache"]
json.dump(dict(list(data.items())[-1800:]),sys.stdout,ensure_ascii=False)
' < "$work/output" > "$work/cache"
if [[ -z ${2:-} || ! -s "$state/cache.json" || $(wc -c < "$work/cache") -gt $(wc -c < "$state/cache.json") ]]; then
    mv "$work/cache" "$state/cache.json"
fi
"${db[@]}" "$mode" < "$work/output"
