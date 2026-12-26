"""What meaning-measure.sh reads off the emulator and the repo, one subcommand each (rOhEQvBu):

  meaning.py model-files <model.rs>        the model's files: "<role> <sha256> <bytes>" per line
  meaning.py meminfo <dumpsys meminfo>     one process's "<PSS kB> <RSS kB> <native heap PSS kB>"
  meaning.py proc-status <proc status>     "<VmRSS kB> <VmHWM kB>" (/proc/<pid>/status)
  meaning.py ui-status <ui dump>           Settings › Assist & search's status: "ready", "indexing
                                           <done> <total>", "absent", "off", "low-memory",
                                           "unavailable", "downloading", "failed <words>" or "unknown"
  meaning.py ipt <iptables -L -v -n -x>    the chain's rules in order: "<packets> <bytes>" each
  meaning.py net <samples> <uid> <allowed host:port>...
                                           the uid's sockets with a remote end in the samples of
                                           /proc/net/{tcp,tcp6,udp,udp6} (each sample after a
                                           "#sample" line, each table after "== <name>"); exit 1 when
                                           one goes anywhere but the allowed ends
  meaning.py crashes <logcat> <package>    the lines that say the app crashed, hung or was killed
                                           for memory; exit 1 when there's one
  meaning.py --self-test                   checks all of the above on fixtures, without a device

Numbers only: nothing here judges a size or a time.
"""
import html
import ipaddress
import re
import sys
from collections import Counter

TCP_STATES = {
    "01": "ESTABLISHED", "02": "SYN_SENT", "03": "SYN_RECV", "04": "FIN_WAIT1", "05": "FIN_WAIT2",
    "06": "TIME_WAIT", "07": "CLOSE", "08": "CLOSE_WAIT", "09": "LAST_ACK", "0A": "LISTEN", "0B": "CLOSING",
}


def read(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def model_files(text):
    """The ModelFile entries of crates/ensydo-core/src/meaning/model.rs, in their order."""
    out = []
    for block in re.findall(r"ModelFile \{(.*?)\n\s*\}", text, re.S):
        role = re.search(r"role:\s*Role::(\w+)", block)
        sha = re.search(r'sha256:\s*"([0-9a-f]{64})"', block)
        size = re.search(r"\bsize:\s*([\d_]+)", block)
        if role and sha and size:
            out.append((role.group(1).lower(), sha.group(1), int(size.group(1).replace("_", ""))))
    return out


def meminfo(text):
    def kb(pattern):
        m = re.search(pattern, text, re.M)
        return int(m.group(1)) if m else None

    # The App Summary's totals; before it, the table's TOTAL row (Pss first, Rss fifth).
    pss, rss = kb(r"TOTAL PSS:\s+(\d+)"), kb(r"TOTAL RSS:\s+(\d+)")
    row = re.search(r"^\s*TOTAL\s+(\d+)\s+\d+\s+\d+\s+\d+\s+(\d+)", text, re.M)
    if pss is None and row:
        pss = int(row.group(1))
    if rss is None and row:
        rss = int(row.group(2))
    summary = text.split("App Summary")[-1] if "App Summary" in text else ""
    native = re.search(r"^\s*Native Heap:\s+(\d+)", summary, re.M)
    return pss, rss, int(native.group(1)) if native else None


def proc_status(text):
    def kb(name):
        m = re.search(rf"^{name}:\s+(\d+) kB", text, re.M)
        return int(m.group(1)) if m else None

    return kb("VmRSS"), kb("VmHWM")


def ui_status(xml):
    texts = [html.unescape(t) for t in re.findall(r'<node [^>]*?\btext="([^"]*)"', xml)]
    for t in texts:
        m = re.search(r"Reading your tasks\S*\s+(\d[\d,.\u00a0\u202f]*) of (\d[\d,.\u00a0\u202f]*)", t)
        if m:
            done, total = (re.sub(r"\D", "", g) for g in m.groups())
            return f"indexing {done} {total}"
    for t in texts:
        if t == "Ready.":
            return "ready"
        if t.startswith("That didn't work:") or t.startswith("That didn’t work:"):
            return "failed " + t.split(":", 1)[1].strip()
        if t.startswith(("Not downloaded yet", "Downloads by itself")):
            return "absent"
        if t.startswith("Downloading"):
            return "downloading"
        if t == "Off on this device.":
            return "off"
        if t.startswith("This phone has too little memory"):
            return "low-memory"
        if t.startswith("This server doesn"):
            return "unavailable"
    return "unknown"


def ipt(text):
    return [(int(p), int(b)) for p, b in re.findall(r"^\s*(\d+)\s+(\d+)\s+\S+", text, re.M)]


def address(hexaddr):
    """A /proc/net address ("0202000A:1F90") as (ip, port); IPv4-mapped IPv6 as IPv4."""
    host, port = hexaddr.split(":")
    raw = b"".join(bytes.fromhex(host[i:i + 8])[::-1] for i in range(0, len(host), 8))
    ip = ipaddress.ip_address(raw)
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip, int(port, 16)


def sockets(samples, uid):
    """(table, remote "ip:port", state) for each socket of uid with a remote end, per sample."""
    seen, table, n = [], None, 0
    for line in samples.splitlines():
        if line.startswith("#sample"):
            n += 1
            continue
        if line.startswith("== "):
            table = line[3:].strip()
            continue
        f = line.split()
        if len(f) < 8 or not f[0].endswith(":") or f[0] == "sl":
            continue
        if f[7] != str(uid):
            continue
        ip, port = address(f[2])
        if ip.is_unspecified:
            continue
        state = TCP_STATES.get(f[3], f[3]) if table and table.startswith("tcp") else ("CONNECTED" if f[3] == "01" else "BOUND")
        seen.append((n, table, f"{ip}:{port}", state))
    return max(n, 1 if seen else 0), seen


def net(samples, uid, allowed):
    n, seen = sockets(samples, uid)
    ends = Counter((t, remote, state) for _, t, remote, state in seen)
    other = sorted({remote for _, _, remote, _ in seen if remote not in allowed})
    lines = [f"samples {n}, ends {len({r for _, r, _ in ends})}, other {len(other)}" + (f": {' '.join(other)}" if other else "")]
    for (t, remote, state), count in sorted(ends.items()):
        lines.append(f"  {t} {remote} {state}: in {count} samples" + ("" if remote in allowed else " (NOT the test server)"))
    return lines, bool(other)


def crashes(text, pkg):
    p = re.escape(pkg)
    bad = [
        rf"AndroidRuntime.*Process: {p}(?::\S+)?, PID",
        rf"ANR in {p}\b",
        rf"lowmemorykiller.*Kill '{p}\b",
        rf">>> {p}(?::\S+)? <<<",
        rf"Fatal signal \d+.*\({p}(?::\S+)?\)",
        rf"am_kill\s*:.*,{p}(?::\S+)?,\d+,(?:.*(?:lmk|low ?mem|excessive))",
    ]
    return [line for line in text.splitlines() if any(re.search(b, line, re.I) for b in bad)]


def main(argv):
    cmd, *args = argv
    if cmd == "model-files":
        for role, sha, size in model_files(read(args[0])):
            print(role, sha, size)
    elif cmd == "meminfo":
        print(" ".join("?" if v is None else str(v) for v in meminfo(read(args[0]))))
    elif cmd == "proc-status":
        print(" ".join("?" if v is None else str(v) for v in proc_status(read(args[0]))))
    elif cmd == "ui-status":
        print(ui_status(read(args[0])))
    elif cmd == "ipt":
        print(" ".join(f"{p} {b}" for p, b in ipt(read(args[0]))))
    elif cmd == "net":
        lines, other = net(read(args[0]), args[1], set(args[2:]))
        print("\n".join(lines))
        return 1 if other else 0
    elif cmd == "crashes":
        found = crashes(read(args[0]), args[1])
        print("\n".join(found))
        return 1 if found else 0
    elif cmd == "--self-test":
        return self_test()
    else:
        print(__doc__, file=sys.stderr)
        return 2
    return 0


MEMINFO = """Applications Memory Usage (in Kilobytes):
Uptime: 812345 Realtime: 812345

** MEMINFO in pid 4321 [com.ensydo.nativeapp] **
                   Pss  Private  Private  SwapPss      Rss     Heap     Heap     Heap
                 Total    Dirty    Clean    Dirty    Total     Size    Alloc     Free
                ------   ------   ------   ------   ------   ------   ------   ------
  Native Heap   352345   352300        0        0   353000   400000   380000    20000
  Dalvik Heap    12000    11900        0        0    13000    24000    12000    12000
        TOTAL   480042   450000    20000       52   590188   424000   392000    32000

 App Summary
                       Pss(KB)                        Rss(KB)
                        ------                         ------
           Java Heap:    12000                          13000
         Native Heap:   352300                         353000
            Graphics:     5000                           5000

           TOTAL PSS:   480042            TOTAL RSS:   590188       TOTAL SWAP PSS:       52
"""

STATUS = "Name:\tsydo.nativeapp\nVmPeak:\t 9000000 kB\nVmHWM:\t  812000 kB\nVmRSS:\t  590000 kB\n"

UI = """<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="meaning-status" class="android.view.View" bounds="[0,100][1080,200]">
<node index="0" text="Reading your tasks… 120 of 5,000" resource-id="" bounds="[0,100][1080,200]" /></node>
<node index="1" text="Search by meaning" resource-id="" bounds="[0,0][10,10]" /></hierarchy>"""

IPT = """Chain ensydo_meaning (1 references)
    pkts      bytes target     prot opt in     out     source               destination
       3      180 RETURN     all  --  *      lo      0.0.0.0/0            0.0.0.0/0            owner UID match 10190
     120    20000 RETURN     tcp  --  *      *       0.0.0.0/0            10.0.2.2             owner UID match 10190 tcp dpt:8080
       0        0 RETURN     all  --  *      *       0.0.0.0/0            0.0.0.0/0            owner UID match 10190
"""

SAMPLES = """#sample 1
== tcp
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:13AD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1 0000000000000000 100 0 0 10 0
   1: 0F02000A:B4C2 0202000A:1F90 01 00000000:00000000 00:00000000 00000000 10190        0 23456 1 0000000000000000 20 4 30 10 -1
== tcp6
  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0000000000000000FFFF00000F02000A:C0DE 0000000000000000FFFF00000202000A:1F90 01 00000000:00000000 00:00000000 00000000 10190        0 345 1 0000000000000000 20 4 30 10 -1
#sample 2
== tcp6
  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0000000000000000FFFF00000F02000A:C0DF 0000000000000000FFFF0000057100CB:01BB 02 00000000:00000000 00:00000000 00000000 10190        0 346 1 0000000000000000 20 4 30 10 -1
   1: 00000000000000000000000000000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 10190        0 347 1 0000000000000000 20 4 30 10 -1
== udp
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops
  1: 0F02000A:9C40 0302000A:0035 01 00000000:00000000 00:00000000 00000000 10191        0 999 2 0000000000000000 0
"""

LOGCAT = """12-26 10:00:00.000  1000  1100 I ActivityManager: Start proc 4321:com.ensydo.nativeapp/u0a190
12-26 10:05:00.000  4321  4400 E AndroidRuntime: FATAL EXCEPTION: ensydo-meaning
12-26 10:05:00.000  4321  4400 E AndroidRuntime: Process: com.ensydo.nativeapp, PID: 4321
12-26 10:06:00.000   300   300 I lowmemorykiller: Kill 'com.ensydo.nativeapp' (4321), uid 10190, oom_score_adj 0 to free 512000kB rss
12-26 10:07:00.000  1000  1100 E ActivityManager: ANR in com.ensydo.nativeapp (com.ensydo.nativeapp/.MainActivity)
12-26 10:08:00.000  5000  5000 F DEBUG   : pid: 4321, tid: 4400, name: ensydo-meaning  >>> com.ensydo.nativeapp <<<
12-26 10:08:00.000  4321  4400 F libc    : Fatal signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x0 in tid 4400 (ensydo-meaning), pid 4321 (com.ensydo.nativeapp)
12-26 10:09:00.000  1000  1100 I am_kill : [0,4321,com.ensydo.nativeapp,0,stop com.ensydo.nativeapp due to from pid 1234]
12-26 10:09:00.000  1000  1100 I am_kill : [0,4321,com.ensydo.nativeapp,900,lmk]
12-26 10:10:00.000  4999  4999 E AndroidRuntime: Process: com.other.app, PID: 4999
"""

MODEL_RS = """pub const MODEL: EmbeddingModel = EmbeddingModel {
    files: [
        ModelFile {
            role: Role::Model,
            sha256: "5727a5927ae06090d9c7e22d18b05b8c559961693f3f9dc7f343c5eba8900225",
            size: 98_386_744,
            download: 70_532_323,
        },
        ModelFile {
            role: Role::Tokenizer,
            // a comment
            sha256: "6b496522b82c6cdcfc5a32f65c58ed1f41319ca32e9a4b4f64d51f83305836e4",
            size: 9_262_972,
            download: 5_175_978,
        },
    ],
};"""


def self_test():
    def eq(got, want, what):
        if got != want:
            raise AssertionError(f"{what}: got {got!r}, want {want!r}")

    eq(model_files(MODEL_RS), [
        ("model", "5727a5927ae06090d9c7e22d18b05b8c559961693f3f9dc7f343c5eba8900225", 98386744),
        ("tokenizer", "6b496522b82c6cdcfc5a32f65c58ed1f41319ca32e9a4b4f64d51f83305836e4", 9262972),
    ], "model-files")
    eq(meminfo(MEMINFO), (480042, 590188, 352300), "meminfo")
    # Without the App Summary (older Androids): the table's TOTAL row.
    eq(meminfo(MEMINFO.split(" App Summary")[0]), (480042, 590188, None), "meminfo, table only")
    eq(meminfo("nothing"), (None, None, None), "meminfo, empty")
    eq(proc_status(STATUS), (590000, 812000), "proc-status")
    eq(ui_status(UI), "indexing 120 5000", "ui-status, indexing")
    eq(ui_status(UI.replace("Reading your tasks… 120 of 5,000", "Reading your tasks… 120 of 5000")), "indexing 120 5000", "ui-status, plain number")
    eq(ui_status(UI.replace("Reading your tasks… 120 of 5,000", "Ready.")), "ready", "ui-status, ready")
    eq(ui_status(UI.replace("Reading your tasks… 120 of 5,000", "That didn&apos;t work: Mismatch")), "failed Mismatch", "ui-status, failed")
    eq(ui_status(UI.replace("Reading your tasks… 120 of 5,000", "Not downloaded yet (72 MB).")), "absent", "ui-status, absent")
    eq(ui_status(UI.replace("Reading your tasks… 120 of 5,000", "Off on this device.")), "off", "ui-status, off")
    eq(ui_status("<hierarchy/>"), "unknown", "ui-status, nothing")
    eq(ipt(IPT), [(3, 180), (120, 20000), (0, 0)], "ipt")
    eq(address("0202000A:1F90"), (ipaddress.ip_address("10.0.2.2"), 8080), "address v4")
    eq(address("0000000000000000FFFF00000202000A:1F90"), (ipaddress.ip_address("10.0.2.2"), 8080), "address v4 in v6")
    eq(address("B80D0120000000000000000001000000:0050"), (ipaddress.ip_address("2001:db8::1"), 80), "address v6")
    lines, other = net(SAMPLES, "10190", {"10.0.2.2:8080"})
    eq(other, True, "net: the other end is found")
    eq(lines[0], "samples 2, ends 2, other 1: 203.0.113.5:443", "net: head")
    eq(lines[1:], [
        "  tcp 10.0.2.2:8080 ESTABLISHED: in 1 samples",
        "  tcp6 10.0.2.2:8080 ESTABLISHED: in 1 samples",
        "  tcp6 203.0.113.5:443 SYN_SENT: in 1 samples (NOT the test server)",
    ], "net: ends")
    lines, other = net(SAMPLES, "10191", {"10.0.2.2:8080"})
    eq((lines, other), (["samples 2, ends 1, other 1: 10.0.2.3:53", "  udp 10.0.2.3:53 CONNECTED: in 1 samples (NOT the test server)"], True), "net: udp")
    eq(net(SAMPLES, "10192", set()), (["samples 2, ends 0, other 0"], False), "net: another uid")
    found = crashes(LOGCAT, "com.ensydo.nativeapp")
    eq(len(found), 6, "crashes: " + "\n".join(found))
    eq(any("stop com.ensydo" in line for line in found), False, "crashes: a force-stop isn't one")
    eq(crashes(LOGCAT, "com.ensydo.other"), [], "crashes: another app")
    print("meaning.py: self-test passed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
