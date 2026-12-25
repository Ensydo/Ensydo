"""Prints argv[1]'s WorkManager jobs that need a network, one per line, from `dumpsys jobscheduler`
on stdin: the background sync's (SyncWork; the app's other jobs, ReminderWork and BackupWork, need
none). Each line is `<namespace>:<id>`, the namespace empty before Android 14 (`JOB #u0a1/1: …`)
and WorkManager's own from 14 on (`JOB androidx.work.systemjobscheduler:u0a1/1: … @…@pkg/…`)."""
import re
import sys

pkg = sys.argv[1]
jobs = set()
job = None
for line in sys.stdin:
    m = re.match(r"\s*JOB (?:#|([^\s#:]+):)\S+?/(\d+): \S+ (?:@\S+?@)?(\S+)", line)
    if m:
        job = (m.group(1) or "", int(m.group(2))) if m.group(3).startswith(pkg + "/androidx.work.") else None
    elif job and re.match(r"\s*Required constraints:.*\bCONNECTIVITY\b", line):
        jobs.add(job)
print("\n".join(f"{ns}:{id}" for ns, id in sorted(jobs)))
