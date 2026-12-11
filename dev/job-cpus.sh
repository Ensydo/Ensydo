#!/bin/sh
# The CPUs this job may use, a whole number: its cgroup's CPU quota (a CI job container's
# --cpus, set per runner in its job options), else the cores it can run on. CI exports
# it as JOB_CPUS: the containers a job starts through the host's Docker (dev/compose.e2e.yaml,
# dev/dev-check.sh) are capped at it, and Playwright's workers are counted from it, so a job runs
# at the same speed whatever else the host runs (ubNAW92x: e2e that sized itself from the host's
# free cores timed out once another job started beside it, run 7925).
# Usage: dev/job-cpus.sh [cgroup dir] (default /sys/fs/cgroup; another dir for tests).
dir=${1:-/sys/fs/cgroup}
cores=$(nproc)
if [ -r "$dir/cpu.max" ]; then
  read -r quota period < "$dir/cpu.max"
elif [ -r "$dir/cpu/cpu.cfs_quota_us" ]; then # cgroup v1
  quota=$(cat "$dir/cpu/cpu.cfs_quota_us") period=$(cat "$dir/cpu/cpu.cfs_period_us")
fi
case ${quota:-max} in max | -1) echo "$cores"; exit 0 ;; esac
n=$((quota / period))
[ "$n" -lt 1 ] && n=1
[ "$n" -gt "$cores" ] && n=$cores
echo "$n"
