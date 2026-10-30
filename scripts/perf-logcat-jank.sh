#!/usr/bin/env bash
# Summarise Android jank in a saved logcat for the Conduit app.
#
#   scripts/perf-logcat-jank.sh <logcat.txt> [--package=ca.psiphon.conduit]
#       [--pid=<pid>[,<pid>...]] [--from="MM-DD HH:MM:SS"] [--to="MM-DD HH:MM:SS"]
#
# Prints:
#   - Choreographer “Skipped N frames!” events and the total frames skipped;
#   - HWUI “Davey! duration=Nms” count and p50 / p95 / max duration.
#
# Lines are kept only for the app's process(es). PIDs come from --pid, else
# from ActivityManager “Start proc <pid>:<package>/…” lines in the log. When
# neither yields a PID, every matching line is counted and a warning says so.
# Understands `threadtime` (“MM-DD HH:MM:SS.mmm  PID  TID L Tag: msg”, the
# adb default) and `brief` (“L/Tag( PID): msg”) formats. --from/--to window by
# the threadtime timestamp (inclusive, string comparison; ignored for lines
# without one), e.g. the times of Maestro's perf-start / perf-end screenshots.
set -euo pipefail

usage() {
    sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
}

[ $# -ge 1 ] || usage
log=""
package="ca.psiphon.conduit"
pids=""
from=""
to=""
for arg in "$@"; do
    case "$arg" in
        --package=*) package="${arg#*=}" ;;
        --pid=*) pids="${arg#*=}" ;;
        --from=*) from="${arg#*=}" ;;
        --to=*) to="${arg#*=}" ;;
        -h | --help) usage ;;
        -*) echo "Unknown option: $arg" >&2; usage ;;
        *) log="$arg" ;;
    esac
done
[ -n "$log" ] && [ -f "$log" ] || { echo "No such logcat file: ${log:-<none>}" >&2; exit 2; }

if [ -z "$pids" ]; then
    # "Start proc 12345:ca.psiphon.conduit/u0a123 for …" (the package exactly,
    # so ca.psiphon.conduit.perf is not mistaken for it).
    escaped="$(printf '%s' "$package" | sed 's/[.[\*^$/]/\\&/g')"
    pids="$(grep -oE "Start proc [0-9]+:${escaped}(/| |$)" "$log" \
        | grep -oE '[0-9]+' | sort -u | paste -sd, - || true)"
fi

awk -v pids="$pids" -v from="$from" -v to="$to" -v package="$package" '
function linepid(   m) {
    # threadtime: date time pid tid level tag
    if ($1 ~ /^[0-9][0-9]-[0-9][0-9]$/ && $3 ~ /^[0-9]+$/) return $3
    # brief: L/Tag( pid): msg
    if (match($0, /\( *[0-9]+\)/)) {
        m = substr($0, RSTART + 1, RLENGTH - 2)
        gsub(/ /, "", m)
        return m
    }
    return ""
}
function stamp() {
    if ($1 ~ /^[0-9][0-9]-[0-9][0-9]$/) return $1 " " substr($2, 1, 8)
    return ""
}
BEGIN {
    n = split(pids, list, ",")
    for (i = 1; i <= n; i++) if (list[i] != "") keep[list[i]] = 1
    filtered = (n > 0 && pids != "")
}
{
    t = stamp()
    if (t != "" && from != "" && t < from) next
    if (t != "" && to != "" && t > to) next
    if (filtered && !(linepid() in keep)) next
    if ($0 ~ /Choreographer/ && match($0, /Skipped [0-9]+ frames/)) {
        s = substr($0, RSTART + 8, RLENGTH - 15)
        skipEvents++
        skipFrames += s
        if (s > skipMax) skipMax = s
    }
    if ($0 ~ /Davey! duration=[0-9]+ms/) {
        match($0, /duration=[0-9]+ms/)
        d[++davey] = substr($0, RSTART + 9, RLENGTH - 11) + 0
    }
}
function pct(p,   k) {
    if (davey == 0) return "-"
    k = int((p / 100) * davey + 0.999999)
    if (k < 1) k = 1
    if (k > davey) k = davey
    return sorted[k] "ms"
}
END {
    for (i = 1; i <= davey; i++) sorted[i] = d[i]
    # insertion sort: logs hold at most a few hundred Davey lines
    for (i = 2; i <= davey; i++) {
        v = sorted[i]
        for (j = i - 1; j >= 1 && sorted[j] > v; j--) sorted[j + 1] = sorted[j]
        sorted[j + 1] = v
    }
    if (filtered) printf "Process: %s (pid %s)\n", package, pids
    else printf "Process: %s - WARNING: no PID found, counting every process\n", package
    if (from != "" || to != "") printf "Window: %s .. %s\n", (from == "" ? "start" : from), (to == "" ? "end" : to)
    printf "Choreographer skipped-frame events: %d\n", skipEvents
    printf "Choreographer frames skipped: total %d, largest single event %d\n", skipFrames, skipMax
    printf "HWUI Davey reports: %d\n", davey
    printf "HWUI Davey duration: p50 %s, p95 %s, max %s\n", pct(50), pct(95), (davey ? sorted[davey] "ms" : "-")
}
' "$log"
