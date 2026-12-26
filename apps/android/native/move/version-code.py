#!/usr/bin/env python3
"""Writes an APK anew with another version code, everything else as it was (unsigned after it).

    version-code.py <in.apk> <out.apk> <version code>

For move.sh's way back: a released Capacitor app numbered above the native one, as a release after
an undo is (docs/native-switch.md). Android takes the code from the binary manifest's versionCode.
"""
import struct
import sys
import zipfile

VERSION_CODE = 0x0101021B  # android.R.attr.versionCode


def renumbered(xml: bytes, code: int) -> bytes:
    out = bytearray(xml)
    ids: list[int] = []
    at = 8
    while at < len(xml):
        kind, head, size = struct.unpack_from("<HHI", xml, at)
        if kind == 0x0180:  # the attribute names' resource IDs
            ids = list(struct.unpack_from(f"<{(size - head) // 4}I", xml, at + head))
        elif kind == 0x0102:  # an element; the first is <manifest>
            ext = at + head
            start, each, count = struct.unpack_from("<HHH", xml, ext + 8)
            for i in range(count):
                attr = ext + start + i * each
                name = struct.unpack_from("<I", xml, attr + 4)[0]
                if name < len(ids) and ids[name] == VERSION_CODE:
                    struct.pack_into("<I", out, attr + 16, code)
                    return bytes(out)
            break
        at += size
    raise SystemExit("no versionCode in the manifest")


def main() -> None:
    source, target, code = sys.argv[1], sys.argv[2], int(sys.argv[3])
    with zipfile.ZipFile(source) as old, zipfile.ZipFile(target, "w") as new:
        for item in old.infolist():
            data = old.read(item)
            if item.filename == "AndroidManifest.xml":
                data = renumbered(data, code)
            new.writestr(item, data)


main()
