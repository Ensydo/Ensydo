#!/usr/bin/env python3
"""Writes Android's WebView APK anew so that the emulator can use it (unsigned after it).

    webview-apk.py <in.apk> <out.apk> [package]

For move.sh's `webview`, in two ways:
- Its pages run as 64-bit processes: the 32-bit ones it asks for (use32bitAbi) crash in the emulator.
- With a package, it's called that. Android 8's image takes a WebView only from the packages Google's
  phones have, and its own, com.android.webview, isn't one of them.
"""
import struct
import sys
import zipfile

USE_32BIT_ABI = 0x01010515  # android.R.attr.use32bitAbi
OLD = "com.android.webview"
UTF8 = 0x100


def in_64_bit(xml: bytes) -> bytes:
    out = bytearray(xml)
    ids: list[int] = []
    at = 8
    while at < len(xml):
        kind, head, size = struct.unpack_from("<HHI", xml, at)
        if kind == 0x0180:  # the attribute names' resource IDs
            ids = list(struct.unpack_from(f"<{(size - head) // 4}I", xml, at + head))
        elif kind == 0x0102:  # an element
            ext = at + head
            start, each, count = struct.unpack_from("<HHH", xml, ext + 8)
            for i in range(count):
                attr = ext + start + i * each
                name = struct.unpack_from("<I", xml, attr + 4)[0]
                if name < len(ids) and ids[name] == USE_32BIT_ABI:
                    struct.pack_into("<I", out, attr + 16, 0)
                    return bytes(out)
        at += size
    raise SystemExit("no use32bitAbi in the manifest")


def renamed(xml: bytes, package: str) -> bytes:
    """The package and its providers' addresses: new strings behind the old ones in the pool."""
    pool = 8
    kind, head, size, count, styles, flags, strings, _ = struct.unpack_from("<HHIIIIII", xml, pool)
    if kind != 0x0001 or styles or flags & UTF8:
        raise SystemExit("the manifest's strings aren't as expected")
    chunk = bytearray(xml[pool : pool + size])
    found = 0
    for i in range(count):
        offset = struct.unpack_from("<I", chunk, head + 4 * i)[0]
        length = struct.unpack_from("<H", chunk, strings + offset)[0]
        text = chunk[strings + offset + 2 : strings + offset + 2 + 2 * length].decode("utf-16le")
        if text == OLD:
            found += 1
        elif not (text.startswith(f"{OLD}.") and text.lower().endswith("provider")):
            continue
        text = package + text[len(OLD) :]
        struct.pack_into("<I", chunk, head + 4 * i, len(chunk) - strings)
        chunk += struct.pack("<H", len(text)) + text.encode("utf-16le") + b"\0\0"
    if not found:
        raise SystemExit("no package in the manifest")
    chunk += b"\0" * (-len(chunk) % 4)
    struct.pack_into("<I", chunk, 4, len(chunk))
    out = bytearray(xml[:pool] + chunk + xml[pool + size :])
    struct.pack_into("<I", out, 4, len(out))
    return bytes(out)


def resources_of(table: bytes, package: str) -> bytes:
    """The resources' package, in its header and its list of shared ones: fields of 128 characters."""
    old, new = (name.encode("utf-16le").ljust(256, b"\0") for name in (OLD, package))
    if old not in table:
        raise SystemExit("the resources' package isn't as expected")
    return table.replace(old, new)


def main() -> None:
    source, target = sys.argv[1:3]
    package = sys.argv[3] if len(sys.argv) > 3 else ""
    with zipfile.ZipFile(source) as old, zipfile.ZipFile(target, "w") as new:
        for item in old.infolist():
            if item.filename.startswith("META-INF/"):
                continue
            data = old.read(item)
            if item.filename == "AndroidManifest.xml":
                data = in_64_bit(data)
                data = renamed(data, package) if package else data
            elif item.filename == "resources.arsc" and package:
                data = resources_of(data, package)
            new.writestr(item, data)


main()
