import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.accessibilityservice.AccessibilityServiceInfo;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.util.List;
import java.util.concurrent.TimeoutException;

/**
 * A hand and an eye on the emulator that stay (phone.py starts it with app_process, as `uiautomator` itself
 * runs): `uiautomator dump` starts a process and waits a second for each look, this one answers in milliseconds.
 * A command a line on stdin, its answer on stdout, the last line of it "ok" or "no <why>":
 *
 *   tree <idle ms>            the windows, front first, and their nodes, a line each, once nothing moved that long
 *   tap <x> <y>               hold <x> <y> <ms>
 *   drag <held ms> <ms> <x,y> <x,y> ...    held at the first place, then along the others, let go at the last
 *   key <code>                text <words>     typed as a keyboard's keys
 */
public final class Hand {
    private static UiAutomation ui;
    private static PrintStream out;

    public static void main(String[] args) throws Exception {
        out = new PrintStream(System.out, false, "UTF-8");
        // uiautomator's own way to connect, not in the SDK (as inspect/Access.java).
        Class<?> wrapper = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object shell = wrapper.getConstructor().newInstance();
        wrapper.getMethod("connect").invoke(shell);
        ui = (UiAutomation) wrapper.getMethod("getUiAutomation").invoke(shell);
        AccessibilityServiceInfo info = ui.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
        ui.setServiceInfo(info);
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        say("ok");
        for (String line; (line = in.readLine()) != null; ) {
            try {
                String no = run(line.split(" ", 2));
                say(no == null ? "ok" : "no " + no);
            } catch (Exception e) {
                say("no " + clean(e.toString()));
            }
        }
        wrapper.getMethod("disconnect").invoke(shell);
        System.exit(0);
    }

    private static void say(String line) {
        out.println(line);
        out.flush();
    }

    private static String run(String[] line) throws Exception {
        String rest = line.length > 1 ? line[1] : "";
        String[] w = rest.split(" ");
        switch (line[0]) {
            case "tree":
                return tree(Long.parseLong(w[0]));
            case "tap":
                return touch(0, 40, new float[][] {at(w[0] + "," + w[1])});
            case "hold":
                return touch(Long.parseLong(w[2]), 0, new float[][] {at(w[0] + "," + w[1])});
            case "drag": {
                float[][] path = new float[w.length - 2][];
                for (int i = 2; i < w.length; i++) path[i - 2] = at(w[i]);
                return touch(Long.parseLong(w[0]), Long.parseLong(w[1]), path);
            }
            case "key":
                return key(Integer.parseInt(w[0]));
            case "text": {
                KeyEvent[] keys = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).getEvents(rest.toCharArray());
                if (keys == null) return "no keys for these letters";
                for (KeyEvent k : keys) {
                    // Its own time: Android drops a key that says it's old.
                    if (!ui.injectInputEvent(KeyEvent.changeTimeRepeat(k, SystemClock.uptimeMillis(), 0), true)) return "a key was refused";
                }
                return null;
            }
            default:
                return "unknown command";
        }
    }

    private static float[] at(String place) {
        String[] xy = place.split(",");
        return new float[] {Float.parseFloat(xy[0]), Float.parseFloat(xy[1])};
    }

    /** The finger down at the first place for [held] ms, along the rest in [ms], and up. */
    private static String touch(long held, long ms, float[][] path) {
        long down = SystemClock.uptimeMillis();
        if (!finger(down, MotionEvent.ACTION_DOWN, path[0])) return "the touch was refused";
        SystemClock.sleep(Math.max(held, 20));
        int legs = path.length - 1;
        int steps = legs == 0 ? 0 : (int) Math.max(2, ms / legs / 12);
        for (int leg = 0; leg < legs; leg++) {
            float[] a = path[leg], b = path[leg + 1];
            for (int i = 1; i <= steps; i++) {
                float part = (float) i / steps;
                finger(down, MotionEvent.ACTION_MOVE, new float[] {a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part});
                SystemClock.sleep(12);
            }
        }
        return finger(down, MotionEvent.ACTION_UP, path[path.length - 1]) ? null : "the finger wasn't lifted";
    }

    private static boolean finger(long down, int action, float[] at) {
        // (Said to be a finger: the phone's Files takes no tap from an unknown tool.)
        MotionEvent.PointerProperties who = new MotionEvent.PointerProperties();
        who.id = 0;
        who.toolType = MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords where = new MotionEvent.PointerCoords();
        where.x = at[0];
        where.y = at[1];
        where.pressure = 1;
        where.size = 1;
        MotionEvent e = MotionEvent.obtain(
            down, SystemClock.uptimeMillis(), action, 1, new MotionEvent.PointerProperties[] {who}, new MotionEvent.PointerCoords[] {where}, 0, 0, 1, 1, 0, 0, 0, 0);
        e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        boolean done = ui.injectInputEvent(e, true);
        e.recycle();
        return done;
    }

    private static String key(int code) {
        long now = SystemClock.uptimeMillis();
        boolean done = ui.injectInputEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0), true)
            && ui.injectInputEvent(new KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0), true);
        return done ? null : "the key was refused";
    }

    /**
     * A window's line: "w", its kind (1 app, 2 keyboard, 3 system) and package. A node's: "n", depth, bounds,
     * flags, tag, words, description, tab between each. "busy" first when something still moved after 3 s.
     */
    private static String tree(long idle) {
        try {
            ui.waitForIdle(idle, 3000);
        } catch (TimeoutException e) {
            say("busy");
        }
        if (android.os.Build.VERSION.SDK_INT >= 34) ui.clearCache();
        List<AccessibilityWindowInfo> windows = ui.getWindows();
        StringBuilder all = new StringBuilder();
        for (AccessibilityWindowInfo window : windows) {
            AccessibilityNodeInfo root = window.getRoot();
            Rect at = new Rect();
            window.getBoundsInScreen(at);
            all.append("w\t").append(window.getType()).append('\t').append(root == null ? "" : root.getPackageName()).append('\t').append(at.top).append('\n');
            // The keyboard's keys and the system's bars are nobody's business here.
            if (root != null && window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION) node(root, 0, all);
        }
        out.print(all);
        return null;
    }

    private static void node(AccessibilityNodeInfo n, int depth, StringBuilder into) {
        Rect box = new Rect();
        n.getBoundsInScreen(box);
        String flags = (n.isClickable() ? "c" : "") + (n.isFocused() ? "f" : "") + (n.isEditable() ? "e" : "") + (n.isPassword() ? "p" : "")
            + (n.isChecked() ? "x" : "") + (n.isSelected() ? "s" : "") + (n.isEnabled() ? "" : "d") + (n.isVisibleToUser() ? "v" : "")
            + (n.isShowingHintText() ? "h" : "");
        into.append("n\t").append(depth).append('\t')
            .append(box.left).append(',').append(box.top).append(',').append(box.right).append(',').append(box.bottom).append('\t')
            .append(flags).append('\t').append(clean(n.getViewIdResourceName())).append('\t')
            .append(clean(n.getText())).append('\t').append(clean(n.getContentDescription())).append('\n');
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo child = n.getChild(i);
            if (child != null) node(child, depth + 1, into);
        }
    }

    private static String clean(CharSequence words) {
        return words == null ? "" : words.toString().replace('\t', ' ').replace("\n", "\\n").replace('\r', ' ');
    }
}
