"""Puts `looks`' light and dark pictures side by side: looks.py <folder> writes <folder>/index.html."""

import html
import re
import sys
from pathlib import Path

out = Path(sys.argv[1])
shots = {}
for theme in ("light", "dark"):
    for png in sorted((out / theme).glob("[0-9]*.png")):
        name = re.fullmatch(r"\d+-(.+)", png.stem)
        if name:
            shots.setdefault(name[1], {})[theme] = f"{theme}/{png.name}"
rows = []
for name, pair in shots.items():
    pics = "".join(
        f'<img src="{html.escape(pair[t])}" alt="{t}" loading="lazy">' if t in pair else f"<p>no {t} picture</p>"
        for t in ("light", "dark")
    )
    rows.append(f"<section><h2>{html.escape(name)}</h2><div>{pics}</div></section>")
(out / "index.html").write_text(
    '<!doctype html><meta charset="utf-8"><title>Looks</title><style>'
    "body{font:16px system-ui;margin:16px;background:#8a8a8a;display:grid;gap:24px;"
    "grid-template-columns:repeat(auto-fill,minmax(420px,1fr))}h2{font-size:16px;margin:0 0 6px}"
    "div{display:grid;grid-template-columns:1fr 1fr;gap:8px}img{width:100%}</style>" + "".join(rows)
)
missing = [n for n, p in shots.items() if len(p) < 2]
print(f"{len(shots)} screens: {out / 'index.html'}" + (f"; one theme only: {', '.join(missing)}" if missing else ""))
