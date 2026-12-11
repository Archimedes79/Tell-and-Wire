#!/bin/sh
# Start the notebook through the shared launcher: install when the lockfile is newer than
# what is installed, rebuild stale sources, restart an existing notebook, then open http://127.0.0.1:8100.
set -e
cd "$(dirname "$0")"

exec node scripts/start-notebook.mjs "$@"
