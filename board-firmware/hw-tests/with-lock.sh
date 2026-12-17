#!/bin/bash
# Run a command while holding a board lock; refuse to run anything if the lock is held.
#   with-lock.sh ttyACM0 "<who> <what>" -- <command> [args...]
# The lock is a folder named after the port in $SPOTPEAR_LOCK_DIR (default ~/.cache/spotpear/locks),
# taken with mkdir (atomic: it fails if the folder exists). Its "owner" file says who holds it.
# Exit 75 (EX_TEMPFAIL) without running the command if someone else holds the lock: wait and retry,
# never remove another person's or agent's lock. Exit 64 on a usage error. Otherwise the exit code is
# the command's. The lock is released when the command ends, even on failure or Ctrl-C.
# Copy of the wrapper the agents and people on this project share; keep the two in step.
set -u
port=${1:?port, e.g. ttyACM0}; owner=${2:?owner text}; shift 2
[ "${1:-}" = "--" ] && shift
[ $# -gt 0 ] || { echo "with-lock: no command" >&2; exit 64; }
case "$port" in */*|.|..|"") echo "with-lock: give the port's name (ttyACM0), not a path" >&2; exit 64;; esac
root=${SPOTPEAR_LOCK_DIR:-$HOME/.cache/spotpear/locks}
mkdir -p "$root" || exit 64
dir="$root/$port"
if ! mkdir "$dir" 2>/dev/null; then
  echo "with-lock: $port is held by: $(cat "$dir/owner" 2>/dev/null || echo '?'); nothing was run" >&2
  exit 75
fi
echo "$owner $(date +%H:%M:%S) pid $$" > "$dir/owner"
trap 'rm -rf "$dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$@"
