#!/bin/bash
# Prints why a gate stack didn't come up: every container's state and the output of the ones that
# aren't running or healthy (the job log shows only "container …-ensydo-1 exited (1)", run 4274).
#   dev/stack-logs.sh docker compose -p <project> -f dev/compose.e2e.yaml [-f …]
# Never fails: it runs in the error path of a step that fails anyway.
echo "::group::stack: containers"
"$@" ps -a 2>&1
echo "::endgroup::"
bad=$("$@" ps -a --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null |
  awk '$2 != "running" || ($3 != "" && $3 != "healthy") { print $1 }' | sort -u)
# The database's too: its log shows when it was really ready.
for s in $(printf '%s\n' db $bad | sort -u); do
  echo "::group::stack: logs of $s"
  "$@" logs --no-color --timestamps --tail 200 "$s" 2>&1
  echo "::endgroup::"
done
exit 0
