#!/usr/bin/env bash
# 口语助教 worker launcher (the box has no cron; same pattern as scripts/kokoro-tts/loop.sh).
# Start (idempotent):  bash /workspace/treetreeacademy/scripts/yingyu/worker.sh --daemon
# Pid file: /workspace/yingyu-work/worker.pid   Log: /workspace/logs/yingyu-worker.log   Stop: kill $(cat /workspace/yingyu-work/worker.pid)
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PIDF=/workspace/yingyu-work/worker.pid
mkdir -p /workspace/yingyu-work /workspace/logs
if [ "${1:-}" = "--daemon" ]; then
  if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; then exit 0; fi
  setsid nohup python3 "$HERE/worker.py" >>/workspace/logs/yingyu-worker.log 2>&1 < /dev/null & echo $! >"$PIDF"; exit 0
fi
echo "usage: worker.sh --daemon" >&2; exit 2
