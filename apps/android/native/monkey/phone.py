"""The emulator as a person has it: what's on the screen, and a finger and keys (Hand.java), for the random user
(user.py) and the kill test (killed.py). Needs adb, the app installed and signed in, and the env run.sh sets."""

import json
import os
import re
import subprocess
import threading
import time

PKG = os.environ["MONKEY_APP"]
OUT = os.environ["MONKEY_OUT"]
BACK, ENTER, MOVE_END, HOME = 4, 66, 123, 3
# What says where the open task's card stands, and which buttons its bottom row has there.
CARD = "card-surface", "card-title", "card-band", "when-open", "checklist-toggle"


class Broken(Exception):
    """The app did something it must never do."""


class Missed(Exception):
    """What was wanted isn't on the screen: nothing was done, nothing is wrong."""


def adb(*words, check=False, timeout=60):
    # Its connection drops now and then for a second (smoke/lib.sh): only what never reached the device is asked again.
    for _ in range(3):
        done = subprocess.run(["adb", *words], capture_output=True, text=True, errors="replace", stdin=subprocess.DEVNULL, timeout=timeout)
        if done.returncode == 0 or not re.search(r"device offline|no devices/emulators|device .+ not found", done.stderr):
            break
        subprocess.run(["adb", "wait-for-device"], timeout=60)
    if check and done.returncode != 0:
        raise RuntimeError(f"adb {' '.join(words)}: {done.stderr.strip() or done.stdout.strip()}")
    return done.stdout.replace("\r", "")


def shell(command, **more):
    return adb("shell", command, **more)


def keyboard_to_come(ime):
    """Whether the keyboard will still come up for the focused field, from what `dumpsys input_method` says.

    A menu over the field takes its input away (a start with inputType 0). When it has closed, Android gives the field its
    input back and asks for the keyboard in one step: from then on mInputShown says whether it comes."""
    starts = re.search(r"mStartInputHistory:\n(.*?)\n *mSoftInputShowHideHistory:", ime, re.S)
    kinds = re.findall(r"inputType=0x([0-9a-f]+)", starts[1]) if starts else []
    shown = re.search(r"mInputShown=(true|false)", ime)
    if not kinds or not shown:
        raise RuntimeError(f"dumpsys input_method doesn't say it: {ime[:400]}")
    return int(kinds[-1], 16) == 0 or shown[1] == "true"


class Node:
    def __init__(self, line, parent, window):
        _, _, box, self.flags, self.tag, self.text, self.desc = line.split("\t")
        self.left, self.top, self.right, self.bottom = (int(n) for n in box.split(","))
        self.parent, self.window, self.children = parent, window, []
        self.tag = self.tag.rsplit(":id/", 1)[-1]
        # A field's hint isn't its text.
        if "h" in self.flags:
            self.text = ""

    def __str__(self):
        return f"{self.tag} {self.left},{self.top},{self.right},{self.bottom}"

    def __contains__(self, flag):
        return flag in self.flags

    @property
    def middle(self):
        return (self.left + self.right) // 2, (self.top + self.bottom) // 2

    def all(self):
        yield self
        for child in self.children:
            yield from child.all()

    def words(self):
        """Everything it and what's in it says."""
        return [w for n in self.all() for w in (n.text, n.desc) if w]

    def holds(self, x, y):
        return self.left <= x < self.right and self.top <= y < self.bottom


def says(row):
    """What a row of a text field says (the editor keeps an invisible letter before it)."""
    return row.text.replace("\u200b", "") if row else None


class Screen:
    """One look at it: its windows, the front one first, and their nodes."""

    def __init__(self, lines):
        self.busy = bool(lines) and lines[0] == "busy"
        self.windows, self.nodes = [], []
        # Where the keyboard starts, when it's up.
        self.keys = None
        path = []
        for line in lines:
            if line.startswith("w\t"):
                _, kind, package, top = line.split("\t")[:4]
                self.windows.append((int(kind), package))
                if int(kind) == 2:
                    self.keys = int(top)
                path = []
            elif line.startswith("n\t"):
                depth = int(line.split("\t")[1])
                del path[depth:]
                node = Node(line, path[-1] if path else None, len(self.windows) - 1)
                if path:
                    path[-1].children.append(node)
                path.append(node)
                self.nodes.append(node)
        self.keyboard = any(kind == 2 for kind, _ in self.windows)
        self.front = next((package for kind, package in self.windows if kind == 1 and package), "")
        self.window = next((i for i, (kind, _) in enumerate(self.windows) if kind == 1), None)

    def find(self, tag, seen=True):
        return next((n for n in self.nodes if n.tag == tag and (not seen or "v" in n)), None)

    def every(self, start):
        return [n for n in self.nodes if n.tag.startswith(start) and "v" in n]

    def has(self, *tags):
        return any(self.find(tag) for tag in tags)

    def text(self, tag):
        node = self.find(tag)
        if node is None:
            return None
        # (What's in an empty field is its hint.)
        return node.text if "e" in node else next((n.text for n in node.all() if n.text), "")

    @property
    def focused(self):
        return next((n for n in self.nodes if "f" in n and "e" in n), None)

    def shows(self, words):
        return any(words in w for n in self.nodes if "v" in n for w in (n.text, n.desc))

    def tree(self):
        lines = [f"windows {self.windows}{' (still moving)' if self.busy else ''}"]
        for n in self.nodes:
            depth = 0
            up = n.parent
            while up:
                depth, up = depth + 1, up.parent
            lines.append(f"{'  ' * depth}{n.left},{n.top},{n.right},{n.bottom} [{n.flags}] {n.tag or '-'} {n.text!r} {n.desc!r}")
        return "\n".join(lines) + "\n"


class Phone:
    # Where every touch is written down (touches.txt), and where the card stood at the last look.
    touches, card = None, None

    def __init__(self):
        self._list_touches(OUT)
        self.hand = None
        self.trouble = []
        self.pid = None
        self.last = None
        size = re.findall(r"(\d+)x(\d+)", shell("wm size"))[-1]
        self.size = int(size[0]), int(size[1])
        self.sideways = False
        self.offline = False
        self.stuck = None
        self.app_server = os.environ["MONKEY_APP_SERVER"]
        self.host_server = os.environ["MONKEY_HOST_SERVER"]
        self.log = subprocess.Popen(["adb", "logcat", "-b", "main,system,crash,events", "-T", "1", "-v", "brief"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, errors="replace")
        threading.Thread(target=self._read_log, daemon=True).start()

    # The app's troubles, from the phone's log as they come.
    def _read_log(self):
        block = None
        for line in self.log.stdout:
            line = line.rstrip()
            if ("am_anr" in line or "ANR in " in line) and PKG in line:
                self.trouble.append(line)
            elif "FATAL EXCEPTION" in line or "Fatal signal" in line or "*** ***" in line:
                block = [line]
            elif block is not None:
                block.append(line)
                # Any app's crash is in there: the next lines say whose (Java's "Process:", a native one's ">>> … <<<").
                if len(block) < 8 and re.search(rf"(Process: |>>> ){re.escape(PKG)}\b", line):
                    self.trouble += block
                    block = self.trouble
                if len(block) > 40 or (block is not self.trouble and len(block) > 8):
                    block = None

    @property
    def wide(self):
        return self.size[1 if self.sideways else 0]

    @property
    def high(self):
        return self.size[0 if self.sideways else 1]

    def ask(self, line):
        """One command to Hand.java, started when it isn't there (adb's connection takes it along when it drops)."""
        if not line.startswith("tree"):
            self._note_touch(line)
        for attempt in range(3):
            if self.hand is None or self.hand.poll() is not None:
                self.hand = subprocess.Popen(
                    ["adb", "shell", "-T", "CLASSPATH=/data/local/tmp/hand.dex:/system/framework/uiautomator.jar exec app_process /system/bin Hand"],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
                self._answer()
                if not line.startswith("tree"):
                    self._note("the hand had to start first: the touch above comes only now")
            try:
                self.hand.stdin.write(line + "\n")
                self.hand.stdin.flush()
                lines, end = self._answer()
            except (BrokenPipeError, OSError):
                lines, end = [], None
            if end is not None:
                if end != "ok":
                    raise RuntimeError(f"{line.split(' ')[0]}: {end}")
                return lines
            self.let_go()
            subprocess.run(["adb", "wait-for-device"], timeout=60)
            # A touch may have got through before the connection went: not done twice.
            if not line.startswith("tree"):
                self._note("the connection went: the touch above may not have arrived")
                return []
        raise RuntimeError("the hand on the emulator doesn't answer")

    def _answer(self):
        lines = []
        # A helper that hangs mustn't hang the run.
        guard = threading.Timer(40, self.hand.kill)
        guard.start()
        try:
            for line in self.hand.stdout:
                line = line.rstrip("\r\n")
                if line == "ok" or line.startswith("no "):
                    return lines, line
                lines.append(line)
            return lines, None
        finally:
            guard.cancel()

    def let_go(self):
        if self.hand is not None:
            self.hand.kill()
            self.hand.wait()
            self.hand = None

    def look(self, idle=150):
        self.last = Screen(self.ask(f"tree {idle}"))
        self._note_card()
        return self.last

    # For a red run's log: where the finger went, what the last look had there, and every look at which the card stood
    # elsewhere than before. From what was seen anyway: no look, wait or step of its own.

    def _list_touches(self, out):
        self.touches = open(f"{out}/touches.txt", "a", buffering=1)

    def _note(self, *said):
        if self.touches is None:
            return
        now = time.time()
        print(f"{time.strftime('%H:%M:%S', time.gmtime(now))}.{int(now % 1 * 1000):03d}", *said, sep=" | ", file=self.touches)

    def _note_touch(self, line):
        if self.touches is None:
            return
        command = line.split(" ")[0]
        if command == "text":
            return self._note("text")
        # (A drag's first place, after its two times.)
        at = re.match(r"(?:tap|hold) (-?\d+) (-?\d+)|drag \S+ \S+ (-?\d+),(-?\d+)", line)
        under = []
        if at and self.last:
            x, y = (int(n) for n in at.groups() if n is not None)
            under = [f"{n}{'' if 'v' in n else ' (unseen)'}" for n in self.last.nodes if n.tag and n.holds(x, y)]
        self._note(line, "on " + (", ".join(under) or "-"), "card " + (self.card or "-"))

    def _note_card(self):
        if self.touches is None:
            return
        card = ", ".join(str(n) for n in self.last.nodes if n.tag in CARD)
        if card != (self.card or ""):
            self._note("seen", "card " + (card or "-"))
        self.card = card

    def wait(self, wanted, seconds=8, idle=80):
        """Looks until [wanted] of the screen is true, and gives that; None when it never was."""
        end = time.monotonic() + seconds
        while True:
            found = wanted(self.look(idle))
            if found:
                return found
            if time.monotonic() > end:
                return None
            time.sleep(0.1)

    def need(self, tag, seconds=8):
        node = self.wait(lambda s: s.find(tag), seconds)
        if node is None:
            raise Missed(tag)
        return node

    def clear(self, node, y=0.5):
        """[node], with the keyboard away when it's over it: a finger there would type instead."""
        s = self.last
        if not s or s.keys is None or node.top + (node.bottom - node.top - 1) * y < s.keys:
            return node
        self.hide_keyboard()
        self.settle()
        found = next((n for n in self.last.nodes if "v" in n and n.tag == node.tag and n.words() == node.words()), None)
        if found is None:
            raise Missed(f"{node.tag or 'something'} under the keyboard")
        return found

    def tap(self, node, x=0.5, y=0.5):
        if isinstance(node, str):
            node = self.need(node)
        node = self.clear(node, y)
        px = node.left + (node.right - node.left - 1) * x
        py = node.top + (node.bottom - node.top - 1) * y
        self.ask(f"tap {px:.0f} {py:.0f}")

    def edit(self, tag, seconds=8):
        """Taps the field [tag] and waits for the keyboard."""
        self.tap(self.need(tag, seconds))
        self.keyboard_up()

    def comment_field(self):
        """The open card's comment field, asked for in the menu where there's no one else in its list (7LkRk0aN)."""
        if not self.wait(lambda s: s.find("comment-field"), 1):
            self.hide_keyboard()
            self.tap("detail-more")
            self.need("more-menu")
            self.settle()
            self.tap("menu-comment")
            self.keyboard_up()
        return self.need("comment-field")

    def keyboard_up(self):
        """Waits for the keyboard and for what it pushes up: a tap meanwhile would hit a key."""
        if not self.wait(lambda s: s.keyboard and s.focused, 6):
            if self.last.keyboard:
                self.keep("unseen-field")  # (typing where nobody sees it: worth a look)
            raise Missed("the keyboard")
        self.settle()

    def settle(self):
        """Looks until everything stands where it stood the look before."""
        was = None
        for _ in range(20):
            now = [(n.tag, n.top) for n in self.look().nodes if n.tag]
            if now == was:
                break
            was = now
            time.sleep(0.15)
        return self.last

    def hold(self, node, ms=700):
        x, y = self.clear(node).middle
        self.ask(f"hold {x} {y} {ms}")

    def drag(self, *places, held=20, ms=300):
        if self.last and self.last.keys is not None and any(y >= self.last.keys for _, y in places):
            self.hide_keyboard()
        self.ask(f"drag {held} {ms} " + " ".join(f"{x:.0f},{y:.0f}" for x, y in places))

    def key(self, code):
        self.ask(f"key {code}")

    def type(self, words):
        self.ask(f"text {words}")

    def hide_keyboard(self):
        # Back goes only to a keyboard that is up, never to the screen.
        if self.last and self.last.keyboard:
            self.key(BACK)
            self.wait(lambda s: not s.keyboard, 4)

    def keyboard_to_come(self):
        # (CRITICAL: without what the app and the keyboard say of themselves, which can take seconds.)
        return keyboard_to_come(shell("dumpsys input_method --dump-priority CRITICAL", check=True))

    def back_gesture(self):
        self.drag((1, self.high * 0.45), (self.wide * 0.45, self.high * 0.47), ms=160)

    # The app and the phone around it.

    def app_pid(self):
        return shell(f"pidof {PKG}").strip()

    def lasting_pid(self):
        """The app's own process: one it forks is listed beside it under its name for a moment (pidof: "5842 5971")."""
        for _ in range(40):
            pids = self.app_pid().split()
            if len(pids) == 1:
                return pids[0]
            time.sleep(0.25)
        if self.trouble:
            self.sound()
        raise RuntimeError(f"the app isn't one process: {' '.join(pids) or 'none'}")

    def open(self, wait=True):
        # As the launcher does it: the task that's there comes to the front as it was.
        shell(f"am start {'-W ' if wait else ''}-a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n {PKG}/{os.environ.get('MONKEY_ACTIVITY', 'com.ensydo.nativeapp.MainActivity')}", check=True)
        self.pid = self.lasting_pid()

    def leave(self):
        shell("input keyevent KEYCODE_HOME")

    def to_launcher(self):
        """Our app no longer in front. Android can handle the Home key after `input` is back, and would then cover an app
        opened in between: the key goes only to an app that's in front, and this waits until it no longer is."""
        pressed = False
        for _ in range(40):
            front = shell("dumpsys activity activities | grep -m1 topResumedActivity")
            if "/" in front and PKG not in front:
                return
            if PKG in front and not pressed:
                self.leave()
                pressed = True
            time.sleep(0.25)
        raise RuntimeError("the launcher didn't come to the front")

    def end(self):
        """Android ends the app's process, in the background."""
        for _ in range(40):
            shell(f"am kill --user 0 {PKG}")
            if not self.app_pid():
                return
            time.sleep(0.25)
        raise RuntimeError("the app's process didn't end")

    def die(self):
        """The process gone at once, with the app in front (a crash, the battery out). Needs root."""
        shell(f"kill -9 {self.app_pid()}")

    def rotate(self, sideways):
        shell("settings put system accelerometer_rotation 0")
        shell(f"settings put system user_rotation {int(sideways)}")
        self.sideways = sideways
        time.sleep(1)

    def network(self, on):
        # Airplane mode leaves adb's tunnel to the server (sign_in in smoke/lib.sh), so that goes too.
        self.offline = not on
        if on and self.stuck:
            shell(f"iptables -D {self.stuck}", check=True)
            self.stuck = None
        shell(f"cmd connectivity airplane-mode {'disable' if on else 'enable'}")
        if self.app_server.startswith("http://127.0.0.1:"):
            port, host = self.app_server.rsplit(":", 1)[1], self.host_server.rsplit(":", 1)[1]
            adb("reverse", *([f"tcp:{port}", f"tcp:{host}"] if on else ["--remove-all"]))

    def stuck_server(self):
        """Nothing the app sends reaches the server any more, and nothing says so: an upload that doesn't end. Needs root."""
        # On the phone, for the connections that are open too (adb's tunnel, moved elsewhere, would keep those).
        self.stuck = f"OUTPUT -p tcp --dport {self.app_server.rsplit(':', 1)[1]} -j DROP"
        shell(f"iptables -I {self.stuck}", check=True)

    def sound(self):
        """What must be true whenever the phone is asked: no crash, no hang, the same process."""
        if self.trouble:
            time.sleep(1)  # the rest of its lines
            raise Broken("the app crashed or hung:\n" + "\n".join(self.trouble[:40]))
        # (One more beside it is a child of it, or on its way: the app is the one that was there.)
        pid = self.app_pid()
        if self.pid and self.pid not in pid.split():
            raise Broken(f"the app's process went by itself (it was {self.pid}, now {pid or 'none'})")

    def keep(self, name):
        """The screen and its tree, for whoever looks into it."""
        try:
            with open(f"{OUT}/{name}.png", "wb") as f:
                subprocess.run(["adb", "exec-out", "screencap", "-p"], stdout=f, stdin=subprocess.DEVNULL, timeout=30)
        except subprocess.TimeoutExpired:
            pass  # (a slow emulator: the tree below says enough)
        try:
            self.look()
        except (RuntimeError, OSError, subprocess.TimeoutExpired):
            pass
        if self.last:
            with open(f"{OUT}/{name}.txt", "w", encoding="utf-8") as f:
                f.write(self.last.tree())


def cli(*words, timeout=90):
    return subprocess.run([*os.environ["SMOKE_CLI"].split(), *words], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=timeout, check=True).stdout


def tasks_there():
    """The account's tasks as its other device has them (the CLI, which syncs first)."""
    return json.loads(cli("ls", "--all", "--json"))
