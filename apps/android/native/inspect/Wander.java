import android.app.UiAutomation;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.regex.Pattern;

/**
 * Long random use of the app, by a seed (inspect.sh's `wander`, run with app_process as Access.java is):
 * taps, held fingers, swipes, drags, typing and Back on what's on the screen, what was used least first;
 * in between the phone turns, goes offline and online, and the app is left, ended and opened again.
 *
 *   Wander <package> <seed> <seconds> [calm]    calm: only the app's own screens, nothing around it changes
 *
 * A line for each step ("<n> <ms since the start> tap <tag> <words>"), and lines in capitals for what
 * needs a look: SLOW (the app took over 2 s to say what's on the screen), DIALOG (Android's own that the
 * app stopped or doesn't answer), GONE (its process ended by itself), MEM. The last line is END.
 */
public final class Wander {
    /** Never tapped: they'd sign the app out, delete the account or shut its other device out. */
    private static final Pattern NEVER = Pattern.compile(
        "(device-)?logout.*|devices-logout.*|delete-account.*|agent-sign-out.*|agent-connection.*|reset-.*|forget.*|forgot.*"
            + "|settings-(password|email|local-delete).*|move-forget|unlock.*|passkey.*|dev-.*|account-local.*|local-tasks-delete.*");
    /** The same for buttons that have no tag, by their words. */
    private static final Pattern NEVER_SAID = Pattern.compile(
        "(?i).*(log ?out|sign ?out|abmelden|delete (my )?account|konto löschen|change password|passwort ändern|passkey).*");
    private static final Pattern IDS = Pattern.compile("[0-9a-f]{8}-[0-9a-f-]{27}|[0-9]+");
    private static final String[] WORDS = {
        "milk", "Call Anna", "Größe prüfen", "tomorrow 9am", "every day", "morgen 14 Uhr", "jeden Montag", "#work", "🎉 party 👩‍👩‍👧",
        "!high", "https://example.com/a?b=c", "**bold** _it_", "- [ ] one\n- [ ] two", "العربية", "日本語のタスク", "a", "",
        "Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen", "in 3 weeks", "> quote", "| a | b |\n|---|---|\n| 1 | 2 |", "`code`", "@me", "0", "31.02.2027",
    };

    private static UiAutomation ui;
    private static Random random;
    private static String pkg;
    private static long began;
    private static int n;
    private static int typed;
    private static String seed;
    private static boolean offline;
    private static final Map<String, Integer> used = new HashMap<>();
    private static final Point size = new Point();
    /** How many parts of the screen the last look read. */
    private static int read;

    private static final class Spot {
        AccessibilityNodeInfo node;
        final Rect box = new Rect();
        String tag = "", said = "";
        boolean edit, hold, scroll, click;

        String key() {
            return IDS.matcher(tag.isEmpty() ? (said.length() > 24 ? said.substring(0, 24) : said) : tag).replaceAll("#");
        }

        public String toString() {
            String words = said.replace('\n', ' ');
            return (tag.isEmpty() ? "-" : tag) + " \"" + (words.length() > 50 ? words.substring(0, 50) : words) + "\"";
        }
    }

    public static void main(String[] args) throws Exception {
        Class<?> wrapper = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object shell = wrapper.getConstructor().newInstance();
        wrapper.getMethod("connect").invoke(shell);
        int code = 1;
        try {
            ui = (UiAutomation) wrapper.getMethod("getUiAutomation").invoke(shell);
            android.accessibilityservice.AccessibilityServiceInfo info = ui.getServiceInfo();
            info.flags |= android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            ui.setServiceInfo(info);
            pkg = args[0];
            seed = args[1];
            random = new Random(Long.parseLong(seed));
            began = SystemClock.elapsedRealtime();
            wander(Long.parseLong(args[2]) * 1000, args.length > 3 && args[3].equals("calm"));
            code = 0;
        } catch (Throwable e) {
            // Said in the log inspect.sh reads, not only on a stream nobody keeps.
            e.printStackTrace(System.out);
        } finally {
            System.out.println("END " + n + " steps, " + typed + " typed, " + (SystemClock.elapsedRealtime() - began) / 1000 + " s, "
                + used.size() + " different things used");
            System.out.flush();
            System.exit(code);
        }
    }

    private static void wander(long millis, boolean calm) throws Exception {
        int away = 0;
        String pid = pid();
        while (SystemClock.elapsedRealtime() - began < millis) {
            n++;
            // A seed's walk is the same whatever came of its steps: each starts from its own number.
            random.setSeed(Long.parseLong(seed) * 1_000_003 + n);
            if (n % 100 == 0) memory();
            String now = pid();
            // Another process of the app's (the calendars' reader) comes and goes beside it.
            if (!Arrays.asList(now.split(" ")).contains(pid.split(" ")[0])) {
                say("GONE its process " + pid + " ended by itself" + (now.isEmpty() ? "" : ", now " + now));
                open();
                pid = pid();
            }
            if (!calm && random.nextInt(60) == 0) {
                around();
                pid = pid();
                continue;
            }
            long asked = SystemClock.elapsedRealtime();
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            read = 0;
            List<Spot> spots = new ArrayList<>();
            String on = root == null ? "" : String.valueOf(root.getPackageName());
            if (on.equals(pkg)) collect(root, spots, false);
            if (root == null && away % 20 == 19) say("BLIND the phone names no window");
            long took = SystemClock.elapsedRealtime() - asked;
            if (took > 2000) say("SLOW " + took + " ms to read the screen, " + read + " parts");
            if (!on.equals(pkg)) {
                away++;
                outside(root, on, away);
                continue;
            }
            away = 0;
            if (spots.isEmpty()) {
                sleep(300);
                if (random.nextInt(4) == 0) back();
                continue;
            }
            act(spots);
            sleep(random.nextInt(5) == 0 ? 20 : 150 + random.nextInt(450));
        }
        if (offline) network(true);
    }

    private static void act(List<Spot> spots) throws Exception {
        int dice = random.nextInt(100);
        Spot field = null;
        for (Spot s : spots) if (s.edit && s.node.isFocused()) field = s;
        if (field != null && dice < 45) {
            type(field);
            return;
        }
        if (dice < 52) {
            Spot s = pick(spots, false);
            if (s == null) return;
            say("tap " + s);
            tap(s, 40 + random.nextInt(60));
            if (random.nextInt(12) == 0) tap(s, 40);
        } else if (dice < 60) {
            Spot s = pick(spots, random.nextBoolean());
            if (s == null) return;
            say("hold " + s);
            tap(s, 700);
        } else if (dice < 72) {
            boolean down = random.nextInt(3) > 0;
            int x = size.x / 10 + random.nextInt(size.x * 8 / 10);
            int a = size.y * (55 + random.nextInt(25)) / 100, b = size.y * (15 + random.nextInt(25)) / 100;
            say("scroll " + (down ? "down" : "up"));
            drag(x, down ? a : b, x, down ? b : a, 60 + random.nextInt(300), 0);
        } else if (dice < 80) {
            Spot s = pick(spots, false);
            if (s == null) return;
            boolean right = random.nextBoolean();
            int y = s.box.centerY(), far = size.x * (20 + random.nextInt(60)) / 100;
            int from = right ? size.x / 8 : size.x * 7 / 8;
            say("swipe " + (right ? "right " : "left ") + s);
            drag(from, y, right ? from + far : from - far, y, 80 + random.nextInt(400), 0);
        } else if (dice < 86) {
            Spot s = pick(spots, true);
            if (s == null) return;
            int x = random.nextInt(size.x), y = size.y / 10 + random.nextInt(size.y * 8 / 10);
            say("drag " + s + " to " + x + "," + y);
            drag(s.box.centerX(), s.box.centerY(), x, y, 500 + random.nextInt(1200), 600);
        } else if (dice < 97) {
            back();
        } else {
            // Android's own Back gesture, from an edge, sometimes let go again.
            boolean left = random.nextBoolean();
            int y = size.y * (30 + random.nextInt(50)) / 100, to = size.x / 2;
            say("edge " + (left ? "left" : "right"));
            drag(left ? 2 : size.x - 3, y, to, y, 250, 0);
        }
    }

    private static void type(Spot field) throws Exception {
        String text = WORDS[random.nextInt(WORDS.length)];
        boolean title = random.nextInt(3) > 0;
        if (title) text = "w" + seed + "x" + (++typed) + "z " + text;
        if (random.nextInt(60) == 0) text = new String(new char[400]).replace("\0", "Long text 🎈 ");
        Bundle with = new Bundle();
        with.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        boolean done = field.node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, with);
        say((done ? "type " : "type refused ") + field.tag + " <" + (text.length() > 80 ? text.substring(0, 80) : text).replace('\n', '|') + ">");
        sleep(100 + random.nextInt(400));
        int after = random.nextInt(4);
        if (after == 0) return;
        say("enter " + field.tag);
        key(KeyEvent.KEYCODE_ENTER);
        if (after == 3) key(KeyEvent.KEYCODE_DEL);
    }

    /** What's around the app: the phone turned, no network, another app, its process ended. */
    private static void around() throws Exception {
        int dice = random.nextInt(100);
        if (dice < 25) {
            int turned = random.nextInt(4);
            say("AROUND turn " + turned);
            run("settings put system accelerometer_rotation 0; settings put system user_rotation " + turned);
            sleep(1200);
        } else if (dice < 50) {
            network(offline);
        } else if (dice < 65) {
            say("AROUND home");
            key(KeyEvent.KEYCODE_HOME);
            sleep(500 + random.nextInt(4000));
            open();
        } else if (dice < 80) {
            say("AROUND ended in the background");
            key(KeyEvent.KEYCODE_HOME);
            sleep(1500);
            run("am kill --user 0 " + pkg);
            sleep(500);
            open();
        } else if (dice < 90) {
            say("AROUND ended while in use");
            run("kill -9 " + pid());
            sleep(500);
            open();
        } else if (dice < 95) {
            String to = random.nextBoolean() ? "yes" : "no";
            say("AROUND dark " + to);
            run("cmd uimode night " + to);
            sleep(1000);
        } else {
            String[] sizes = {"0.85", "1.0", "1.3", "2.0"};
            String to = sizes[random.nextInt(sizes.length)];
            say("AROUND font " + to);
            run("settings put system font_scale " + to);
            sleep(1500);
        }
    }

    private static void network(boolean on) throws Exception {
        offline = !on;
        say("AROUND " + (on ? "online" : "offline"));
        // Airplane mode's own command came with Android 11.
        if (Build.VERSION.SDK_INT >= 30) run("cmd connectivity airplane-mode " + (on ? "disable" : "enable"));
        else run("svc wifi " + (on ? "enable" : "disable") + "; svc data " + (on ? "enable" : "disable"));
    }

    /** Not the app's window: a permission is answered at random, anything else is left. */
    private static void outside(AccessibilityNodeInfo root, String on, int away) throws Exception {
        if (root == null) {
            sleep(300);
            if (away > 15) open();
            return;
        }
        List<Spot> spots = new ArrayList<>();
        collect(root, spots, true);
        StringBuilder all = new StringBuilder();
        words(root, all);
        boolean stopped = on.equals("android") && Pattern.compile("(?i)(respond|stopping|stopped|reagiert|beendet|angehalten|wait|warten)").matcher(all).find();
        if (stopped) {
            say("DIALOG " + all);
            for (Spot s : spots) {
                if (s.tag.endsWith("aerr_wait") || s.tag.endsWith("aerr_close") || s.tag.endsWith("button1")) {
                    tap(s, 50);
                    break;
                }
            }
            sleep(1000);
            if (away > 3) open();
            return;
        }
        say("outside " + on);
        if (on.contains("permission") && !spots.isEmpty()) tap(spots.get(random.nextInt(spots.size())), 50);
        else if (away < 3) key(KeyEvent.KEYCODE_BACK);
        else open();
        sleep(500);
    }

    /** One that takes a tap (or a held finger), what was used least first. */
    private static Spot pick(List<Spot> spots, boolean hold) {
        double all = 0;
        List<Spot> from = new ArrayList<>();
        for (Spot s : spots) {
            if (hold ? !s.hold : !s.click && !s.edit) continue;
            from.add(s);
            all += weight(s);
        }
        double at = random.nextDouble() * all;
        for (Spot s : from) {
            at -= weight(s);
            if (at <= 0) {
                used.merge(s.key(), 1, Integer::sum);
                return s;
            }
        }
        return null;
    }

    private static double weight(Spot s) {
        double times = used.getOrDefault(s.key(), 0);
        return 1 / (1 + times);
    }

    private static void collect(AccessibilityNodeInfo node, List<Spot> into, boolean any) {
        read++;
        if (node.getParent() == null) node.getBoundsInScreen(screen);
        if (into.isEmpty() && node.getParent() == null) size.set(Math.max(1, screen.right), Math.max(1, screen.bottom));
        Spot s = new Spot();
        s.node = node;
        s.tag = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        if (!any && NEVER.matcher(s.tag).matches()) return;
        s.edit = node.isEditable();
        s.click = node.isClickable() && node.isEnabled();
        s.hold = node.isLongClickable() && node.isEnabled();
        s.scroll = node.isScrollable();
        if ((s.click || s.hold || s.edit) && node.isVisibleToUser()) {
            node.getBoundsInScreen(s.box);
            StringBuilder said = new StringBuilder();
            words(node, said);
            s.said = said.toString();
            boolean never = !any && !s.edit && s.said.length() < 60 && NEVER_SAID.matcher(s.said).matches();
            if (!never && s.box.width() > 2 && s.box.height() > 2) into.add(s);
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) collect(child, into, any);
        }
    }

    private static final Rect screen = new Rect();

    private static void words(AccessibilityNodeInfo node, StringBuilder into) {
        if (into.length() > 120) return;
        CharSequence said = node.getContentDescription() != null ? node.getContentDescription() : node.getText();
        if (said != null && said.length() > 0) into.append(into.length() == 0 ? "" : ", ").append(said);
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) words(child, into);
        }
    }

    private static void tap(Spot s, int ms) {
        // Not always its centre: what lies inside or over it is touched too.
        int x = s.box.left + (int) (s.box.width() * (0.2 + 0.6 * random.nextDouble()));
        int y = s.box.top + (int) (s.box.height() * (0.2 + 0.6 * random.nextDouble()));
        long down = SystemClock.uptimeMillis();
        touch(MotionEvent.ACTION_DOWN, down, x, y);
        sleep(ms);
        touch(MotionEvent.ACTION_UP, down, x, y);
    }

    private static void drag(int x0, int y0, int x1, int y1, int ms, int held) {
        long down = SystemClock.uptimeMillis();
        touch(MotionEvent.ACTION_DOWN, down, x0, y0);
        sleep(held);
        int moves = Math.max(3, ms / 16);
        for (int i = 1; i <= moves; i++) {
            touch(MotionEvent.ACTION_MOVE, down, x0 + (x1 - x0) * i / moves, y0 + (y1 - y0) * i / moves);
            sleep(16);
        }
        touch(random.nextInt(25) == 0 ? MotionEvent.ACTION_CANCEL : MotionEvent.ACTION_UP, down, x1, y1);
    }

    private static void touch(int action, long down, int x, int y) {
        MotionEvent e = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        ui.injectInputEvent(e, action != MotionEvent.ACTION_MOVE);
        e.recycle();
    }

    private static void key(int code) {
        long now = SystemClock.uptimeMillis();
        for (int action : new int[] {KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP}) {
            ui.injectInputEvent(new KeyEvent(now, SystemClock.uptimeMillis(), action, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0,
                InputDevice.SOURCE_KEYBOARD), true);
        }
    }

    private static void back() {
        say("back");
        key(KeyEvent.KEYCODE_BACK);
    }

    private static void open() throws Exception {
        run("am start -n " + pkg + "/com.ensydo.nativeapp.MainActivity");
        sleep(1500);
    }

    private static String pid() throws Exception {
        return run("pidof " + pkg).trim();
    }

    private static void memory() throws Exception {
        String pid = pid().split(" ")[0];
        String all = run("dumpsys meminfo " + pid);
        java.util.regex.Matcher total = Pattern.compile("TOTAL( PSS:)?\\s+(\\d+)").matcher(all);
        java.util.regex.Matcher java = Pattern.compile("Java Heap:\\s+(\\d+)").matcher(all);
        java.util.regex.Matcher nat = Pattern.compile("Native Heap:\\s+(\\d+)").matcher(all);
        say("MEM pid " + pid + " total " + (total.find() ? total.group(2) : "?") + " java " + (java.find() ? java.group(1) : "?")
            + " native " + (nat.find() ? nat.group(1) : "?") + " KB, files " + run("ls /proc/" + pid + "/fd | wc -l").trim()
            + ", threads " + run("ls /proc/" + pid + "/task | wc -l").trim());
    }

    private static String run(String command) throws Exception {
        Process p = new ProcessBuilder("sh", "-c", command).redirectErrorStream(true).start();
        StringBuilder all = new StringBuilder();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
            for (String line; (line = in.readLine()) != null; ) all.append(line).append('\n');
        }
        p.waitFor();
        return all.toString();
    }

    private static void sleep(long ms) {
        SystemClock.sleep(ms);
    }

    private static void say(String line) {
        System.out.println(n + " " + (SystemClock.elapsedRealtime() - began) + " " + line);
        System.out.flush();
    }
}
