"""Throwaway: is every record the server has for the account on the phone, and nothing else?"""
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
phone = {i: (s, q, k) for i, s, q, k in db.execute("select id, space_id, seq, key_id from records")}
dirty = db.execute("select count(*) from records where dirty <> 0").fetchone()[0]
with open(sys.argv[2]) as f:
    server = {i: (s, int(q), k) for i, s, q, k in (line.split() for line in f if line.strip())}
missing, extra = server.keys() - phone.keys(), phone.keys() - server.keys()
older = [i for i in server.keys() & phone.keys() if server[i] != phone[i]]
print(f"server {len(server)}, phone {len(phone)}, missing {len(missing)}, extra {len(extra)}, different {len(older)}, unsent {dirty}")
for name, ids in ("missing", missing), ("extra", extra), ("different", older):
    for i in sorted(ids)[:5]:
        print(name, i, server.get(i), phone.get(i))
sys.exit(1 if missing or extra or older or not server else 0)
