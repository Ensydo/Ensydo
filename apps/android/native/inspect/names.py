"""Puts the source's names back into a profile of the app: R8 shortened them in the release build.

  names.py <mapping.txt> <profile-….txt>…    rewrites the files

Simpleperf names a function `class.method`. Several methods can share a short name: all are shown.
"""
import re
import sys


def read(lines):
    """{short class: (its name, {short method: [names]})}"""
    classes, methods = {}, {}
    for line in lines:
        if line.startswith("#") or not line.strip():
            continue
        if not line.startswith(" "):
            name, _, short = line.strip().rstrip(":").partition(" -> ")
            methods = {}
            classes[short] = (name, methods)
        elif "(" in line:
            m = re.search(r"([\w$.<>-]+)\([^)]*\)(?::\d+)*(?::\d+)? -> (\S+)$", line.strip())
            if m:
                names = methods.setdefault(m[2], [])
                # Inlined functions carry their class: the method itself is the last of a range.
                if m[1] not in names:
                    names.append(m[1])
    return classes


def named(text, classes):
    def back(m):
        found = classes.get(m[1])
        if not found:
            return m[0]
        name, methods = found
        return f"{name}.{'|'.join(methods.get(m[2], [m[2]])[-3:])}"

    return re.sub(r"(?<![\w.$/])([A-Za-z_][\w$]*(?:\.[\w$]+)*)\.([\w$<>]+)(?![\w./])", back, text)


def main(mapping, *files):
    with open(mapping, encoding="utf-8") as f:
        classes = read(f)
    for path in files:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(named(text, classes))


if __name__ == "__main__":
    main(*sys.argv[1:])
