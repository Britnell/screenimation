#!/bin/sh
# Everything the Pi needs, in one command: the app, the forwarder in front of it, and pulling new changes.

cd "$(dirname "$0")/.." || exit 1

# The forwarder uses the normal ports, so the app's own servers move to these.
export WEB_PORT=4322
export SOCKET_PORT=3001

scripts/pull.sh &
pull=$!
bun scripts/forwarder.ts &
forwarder=$!
trap 'kill $pull $forwarder 2>/dev/null' EXIT
trap 'exit' INT TERM HUP

bun run dev
