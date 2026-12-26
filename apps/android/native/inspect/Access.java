import android.app.UiAutomation;
import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import java.util.ArrayList;
import java.util.List;

/**
 * The actions apps offer to TalkBack (its Actions menu), on the emulator (talkback.sh builds it and
 * runs it with app_process, as `uiautomator` itself runs):
 *
 *   Access list          each node with actions of its own: its bounds, tag, words and their labels
 *   Access run <label>    runs the first one with this label (~part: containing it), as TalkBack would
 */
public final class Access {
    public static void main(String[] args) throws Exception {
        // uiautomator's own way to connect, not in the SDK.
        Class<?> wrapper = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object shell = wrapper.getConstructor().newInstance();
        wrapper.getMethod("connect").invoke(shell);
        int code = 1;
        try {
            UiAutomation ui = (UiAutomation) wrapper.getMethod("getUiAutomation").invoke(shell);
            code = run(ui, args);
        } catch (Exception e) {
            // The exit below would swallow it.
            e.printStackTrace(System.out);
        } finally {
            wrapper.getMethod("disconnect").invoke(shell);
            System.exit(code);
        }
    }

    private static int run(UiAutomation ui, String[] args) throws Exception {
        List<AccessibilityNodeInfo> nodes = new ArrayList<>();
        // The app builds its tree once something asks for it: a moment, at first.
        for (int i = 0; i < 20 && nodes.size() < 2; i++) {
            nodes.clear();
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null) collect(root, nodes);
            if (nodes.size() < 2) Thread.sleep(250);
        }
        if (args[0].equals("list")) {
            for (AccessibilityNodeInfo n : nodes) {
                List<AccessibilityAction> own = own(n);
                if (own.isEmpty()) continue;
                System.out.println(about(n));
                for (AccessibilityAction a : own) System.out.println("    " + a.getLabel());
            }
            return 0;
        }
        String wanted = args[1];
        for (AccessibilityNodeInfo n : nodes) {
            for (AccessibilityAction a : own(n)) {
                String label = a.getLabel().toString();
                if (wanted.startsWith("~") ? !label.contains(wanted.substring(1)) : !label.equals(wanted)) continue;
                boolean done = n.performAction(a.getId());
                System.out.println((done ? "did " : "refused ") + label + " on " + about(n));
                return done ? 0 : 1;
            }
        }
        System.out.println("no node offers: " + wanted);
        return 1;
    }

    private static void collect(AccessibilityNodeInfo node, List<AccessibilityNodeInfo> into) {
        into.add(node);
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) collect(child, into);
        }
    }

    /** The app's own actions: their ids are its resources (Android's are framework ones or single bits). */
    private static List<AccessibilityAction> own(AccessibilityNodeInfo node) {
        List<AccessibilityAction> own = new ArrayList<>();
        for (AccessibilityAction a : node.getActionList()) {
            if (a.getLabel() != null && (a.getId() >>> 24) == 0x7f) own.add(a);
        }
        return own;
    }

    private static String about(AccessibilityNodeInfo n) {
        Rect box = new Rect();
        n.getBoundsInScreen(box);
        return box.toShortString()
            + " " + (n.getViewIdResourceName() == null ? "-" : n.getViewIdResourceName())
            + " \"" + words(n) + "\""
            + (n.isVisibleToUser() ? "" : " off-screen");
    }

    /** What the node says, its children's words when it has none (one that reads them as one). */
    private static String words(AccessibilityNodeInfo n) {
        if (n.getContentDescription() != null) return n.getContentDescription().toString();
        if (n.getText() != null) return n.getText().toString();
        StringBuilder all = new StringBuilder();
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo child = n.getChild(i);
            String said = child == null ? "" : words(child);
            if (!said.isEmpty()) all.append(all.length() == 0 ? "" : ", ").append(said);
        }
        return all.toString();
    }
}
