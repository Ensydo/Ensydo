#!/usr/bin/env bash
# dev/runner-cpus.sh: the e2e stack's CPU shares for a GitHub-hosted runner, as KEY=value lines
# for $GITHUB_ENV (.github/workflows/ci.yml, .github/actions/stack). The browsers get all of the
# runner's CPUs (JOB_CPUS), the app and database half (APP_CPUS), the mocks one; Playwright one
# worker less than the CPUs, at least 2. dev/compose.e2e.yaml refuses a share over the CPUs there
# are: 4 on a public repo's ubuntu-latest, 2 on a private repo's.
set -eu
n=${RUNNER_CPUS:-$(nproc)}
w=$((n - 1))
[ "$w" -lt 2 ] && w=2
echo "JOB_CPUS=$n"
echo "APP_CPUS=$(((n + 1) / 2))"
echo "SIDE_CPUS=1"
echo "E2E_WORKERS=$w"
