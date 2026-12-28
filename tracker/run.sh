#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")"
case ${1:-} in
    --dry-run) mode=dry ;;
    --apply) mode=apply ;;
    *) echo 'run.sh --dry-run|--apply [--tracked|--full]' >&2; exit 2 ;;
esac
extra=()
case ${2:-} in
    --full) extra=(-e FULL_SCAN=1) ;;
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
finish() {
    rc=$?
    if [[ $rc != 0 && $rc != 3 && $mode == apply && ${2:-} != --tracked && -n ${db[0]:-} ]]; then
        docker rm -f "$name" >/dev/null 2>&1 || :
        echo '{}' | "${db[@]}" failure >&2 || :
    fi
    cleanup
}
trap 'finish "$@"' EXIT
trap 'exit 130' INT TERM HUP
image=${TRACKER_IMAGE:-intranet-imaging:local}
if [[ -z ${TRACKER_IMAGE:-} ]]; then
    docker build -t "$image" . >&2
fi
run=(docker run --name "$name" --rm --init -i --cpus=1 --memory=1024m --memory-swap=1024m
     --cap-drop ALL --security-opt=no-new-privileges --read-only --pids-limit=48
     --tmpfs /tmp:rw,noexec,nosuid,size=192m --ulimit nofile=1024:1024)
db=("${run[@]}" --network "${DB_NETWORK:-pentaworks-intranet_default}"
    --env-file "${DB_ENV:-$HOME/pentaworks-secrets/imaging.env}" "$image" python db.py)
[[ -f "$state/cache.json" ]] || echo '{}' > "$state/cache.json"
"${db[@]}" snapshot < "$state/cache.json" > "$work/input" || { cat "$work/input"; exit 1; }
if [[ ${2:-} != --tracked ]]; then
    "${run[@]}" --network none "${extra[@]}" "$image" python collect.py --dates < "$work/input" > "$work/dates"
    browser=${BROWSER_IMAGE:-intranet-imaging-browser:local}
    if ( [[ -n ${BROWSER_IMAGE:-} ]] || docker build -t "$browser" -f Browserfile . >&2 ) &&
       timeout -k 15 8m "${run[@]}" --pids-limit=160 "$browser" python browser.py < "$work/dates" > "$work/web"; then
        cat "$work/web" >> "$work/input"
    else
        echo '{}' >> "$work/input"
    fi
    if [[ -n ${G2B_ENV:-} ]]; then
        if timeout -k 10 4m "${run[@]}" --env-file "$G2B_ENV" "$image" python g2b.py < "$work/dates" > "$work/g2b"; then
            cat "$work/g2b" >> "$work/input"
        else
            echo '{"errors":["나라장터 API 실행 실패"]}' >> "$work/input"
        fi
    fi
fi
timeout -k 20 100m "${run[@]}" "${extra[@]}" "$image" python collect.py < "$work/input" > "$work/output"
"${run[@]}" --network none "$image" python -c '
import json,sys
data=json.load(sys.stdin)["cache"]
json.dump(dict(list(data.items())[-1800:]),sys.stdout,ensure_ascii=False)
' < "$work/output" > "$work/cache"
mv "$work/cache" "$state/cache.json"
if [[ $mode == apply ]]; then
    mkdir -p "$state/yonsei"
    "${run[@]}" --network none --user "$(id -u):$(id -g)" -v "$state/yonsei:/archive" "$image" python archive.py < "$work/output"
fi
"${db[@]}" "$mode" < "$work/output"
