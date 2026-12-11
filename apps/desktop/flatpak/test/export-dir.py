# Exports a folder to the app through the document portal, as the FileChooser portal does for a
# picked one, and prints the path the app sees: export-dir.py <folder> <app id>
import os, sys
from gi.repository import Gio, GLib

folder, app = sys.argv[1], sys.argv[2]
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
fds = Gio.UnixFDList.new()
fds.append(os.open(folder, os.O_PATH | os.O_CLOEXEC))
# Flags: reuse an existing one (1), persistent (2), a directory (8).
res, _ = bus.call_with_unix_fd_list_sync(
    'org.freedesktop.portal.Documents', '/org/freedesktop/portal/documents',
    'org.freedesktop.portal.Documents', 'AddFull',
    GLib.Variant('(ahusas)', ([0], 1 | 2 | 8, app, ['read', 'write'])),
    GLib.VariantType('(asa{sv})'), 0, -1, fds, None)
doc = res.unpack()[0][0]
print(f'/run/user/{os.getuid()}/doc/{doc}/{os.path.basename(folder)}')
