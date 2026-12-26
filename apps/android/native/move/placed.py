"""What of com.ensydo.app people have placed on their phone: its widgets, tile and pinned shortcuts.

  placed.py <dumpsys appwidget> <dumpsys shortcut> <the setting sysui_qs_tiles>
      a line each, sorted: `widget <id> <component>`, `tile <component>`, `shortcut <id>`
  placed.py --all <those lines>    fails unless there's one of each, and two shortcuts
  placed.py --icon <ui.xml> <label>
      the launcher's icon with that text, as a place for inspect/at.py: a widget's button of the
      same name only has a description
"""
import re
import sys

PKG = "com.ensydo.app"


def component(name):
    pkg, _, cls = name.partition("/")
    return f"{pkg}/{pkg if cls.startswith('.') else ''}{cls}"


def widgets(dump):
    """The widgets the launcher holds: the dump's `Widgets:` part, an entry begins with `[n] id=`."""
    part = re.search(r"^Widgets:\n(.*?)(?=^\S|\Z)", dump, re.S | re.M)
    for entry in re.split(r"^\s*\[\d+\]\s+(?=id=)", part.group(1) if part else "", flags=re.M)[1:]:
        id_ = re.match(r"id=(\d+)", entry)
        provider = re.search(rf"provider=.*?({re.escape(PKG)}/[\w.]+)", entry)
        if id_ and provider:
            yield f"widget {id_.group(1)} {component(provider.group(1))}"


def shortcuts(dump):
    """What each launcher holds pinned: `Pinned: <id>` under the app's name, among the launcher's own."""
    for own in re.finditer(rf"^\s*Package: {re.escape(PKG)}\s+User: \d+\n((?:\s*Pinned: .*\n)*)", dump, re.M):
        for m in re.finditer(r"Pinned: ([\w-]+)", own.group(1)):
            yield f"shortcut {m.group(1)}"


def tiles(setting):
    for m in re.finditer(rf"custom\(({re.escape(PKG)}/[\w.]+)\)", setting):
        yield f"tile {component(m.group(1))}"


def main(args):
    if args[0] == "--all":
        with open(args[1], encoding="utf-8") as f:
            kinds = [line.split()[0] for line in f if line.strip()]
        if kinds.count("widget") != 1 or kinds.count("tile") != 1 or kinds.count("shortcut") != 2:
            sys.exit(f"not everything was placed: {kinds}")
    elif args[0] == "--icon":
        with open(args[1], encoding="utf-8") as f:
            named = [n for n in re.findall(r"<node [^>]*>", f.read()) if f'"{args[2]}"' in n]
        at = next((i for i, n in enumerate(named, 1) if f' text="{args[2]}"' in n), None)
        if at is None:
            sys.exit(1)
        print(f"{args[2]}[{at}]")
    else:
        with open(args[0], encoding="utf-8") as a, open(args[1], encoding="utf-8") as b:
            found = {*widgets(a.read()), *shortcuts(b.read()), *tiles(args[2])}
        print("\n".join(sorted(found)))


if __name__ == "__main__":
    main(sys.argv[1:])
