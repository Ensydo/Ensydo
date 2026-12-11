# A stand-in for systemd-logind on the container's system bus: GNOME Shell only needs it to answer.
from gi.repository import Gio, GLib
XML = """<node><interface name="org.freedesktop.login1.Manager">
<method name="Inhibit"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="h" direction="out"/></method>
<method name="GetSession"><arg type="s" direction="in"/><arg type="o" direction="out"/></method>
<method name="GetSessionByPID"><arg type="u" direction="in"/><arg type="o" direction="out"/></method>
<method name="CanSuspend"><arg type="s" direction="out"/></method>
<method name="CanReboot"><arg type="s" direction="out"/></method>
<method name="CanPowerOff"><arg type="s" direction="out"/></method>
<method name="ListSessions"><arg type="a(susso)" direction="out"/></method>
<signal name="PrepareForSleep"><arg type="b"/></signal>
<signal name="PrepareForShutdown"><arg type="b"/></signal>
</interface></node>"""
node = Gio.DBusNodeInfo.new_for_xml(XML)
def call(conn, sender, path, iface, method, params, inv):
    if method in ('CanSuspend', 'CanReboot', 'CanPowerOff'): inv.return_value(GLib.Variant('(s)', ('no',)))
    elif method == 'ListSessions': inv.return_value(GLib.Variant('(a(susso))', ([],)))
    else: inv.return_dbus_error('org.freedesktop.DBus.Error.NotSupported', 'stub')
def acquired(conn, name):
    conn.register_object('/org/freedesktop/login1', node.interfaces[0], call, None, None)
Gio.bus_own_name(Gio.BusType.SYSTEM, 'org.freedesktop.login1', 0, acquired, None, None)
GLib.MainLoop().run()
