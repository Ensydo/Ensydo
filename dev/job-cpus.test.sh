#!/bin/sh
# Checks dev/job-cpus.sh with fake cgroup files: dev/job-cpus.test.sh
here=$(cd "$(dirname "$0")" && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
fail=0
cores=$(nproc)
expect() { # <what> <expected>
  got=$("$here/job-cpus.sh" "$t")
  if [ "$got" = "$2" ]; then echo "ok: $1 → $got"; else echo "FAIL: $1: $got, expected $2"; fail=1; fi
}
expect "no cgroup files" "$cores"
echo "max 100000" > "$t/cpu.max" && expect "no quota" "$cores"
echo "500000 100000" > "$t/cpu.max" && expect "--cpus=5" "$([ "$cores" -lt 5 ] && echo "$cores" || echo 5)"
echo "250000 100000" > "$t/cpu.max" && expect "--cpus=2.5 (rounded down)" 2
echo "50000 100000" > "$t/cpu.max" && expect "--cpus=0.5 (at least 1)" 1
echo "$(((cores + 4) * 100000)) 100000" > "$t/cpu.max" && expect "more than the cores" "$cores"
rm "$t/cpu.max" && mkdir "$t/cpu" && echo 100000 > "$t/cpu/cpu.cfs_period_us"
echo 200000 > "$t/cpu/cpu.cfs_quota_us" && expect "cgroup v1, --cpus=2" 2
echo -1 > "$t/cpu/cpu.cfs_quota_us" && expect "cgroup v1, no quota" "$cores"
exit $fail
