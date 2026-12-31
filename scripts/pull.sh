#!/bin/sh
# Keeps this copy up to date with GitHub: checks for new commits and pulls them. For the Pi.
# Run it next to the dev server, which picks up changed files by itself.
# Usage: scripts/pull.sh [seconds between checks]

cd "$(dirname "$0")/.." || exit 1
interval="${1:-60}"

# Fail instead of waiting forever for a password or a lost connection.
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10"

echo "checking for changes every ${interval}s"
while true; do
  before=$(git rev-parse HEAD)
  if git pull --ff-only --quiet; then
    after=$(git rev-parse HEAD)
    if [ "$before" != "$after" ]; then
      echo "$(date '+%H:%M:%S') updated to $(git log -1 --format='%h %s')"
      if git diff --name-only "$before" "$after" | grep -qE 'package\.json$|bun\.lock$'; then
        bun install --frozen-lockfile && echo "packages changed: restart the dev server"
      fi
    fi
  else
    echo "$(date '+%H:%M:%S') pull failed, trying again in ${interval}s"
  fi
  sleep "$interval"
done
