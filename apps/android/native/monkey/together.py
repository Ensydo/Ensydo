"""Another device changes a task's notes while they're being typed in here: nobody's words may go, none may come twice,
and typing goes on where it was. Nor may a checklist line go when that device moves its task. The other device is the CLI. run.sh starts it.

    together.py [<case> ...]

Every case runs, also after one that failed; the exit code says whether all passed."""

import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from killed import Cases
from phone import ENTER, MOVE_END, PKG, Broken, Missed, Phone, cli, shell, tasks_there
from user import typing_into

BACKSPACE = 67
# Longer than typing has to stop for the app to save it (300 ms), with the emulator's slowness.
PAUSE = 1.5
# Just long enough for a word half typed to be saved.
HALF = 0.4


def paragraphs(text):
    return [p for p in text.split("\n\n") if p.strip()]


def says(row):
    """What a row of the notes says (the editor keeps an invisible letter before it)."""
    return row.text.replace("\u200b", "") if row else None


class Together(Cases):
    def __init__(self, phone):
        super().__init__(phone)
        self.id = self.title = None

    # --- the other device

    def begin(self, body):
        """A task with these notes, made on the other device, open here with the notes on the screen."""
        self.title = f"{self.word()} {self.word()}"
        cli("add", self.title, f"--body={body}")
        self.id = next(t["id"] for t in tasks_there() if t["title"] == self.title)
        self.make(self.title)
        self.go_home()
        self.phone.tap("nav-slot-0")
        self.tap_row(self.title)
        if body:
            self.there("the notes made on the other device", lambda s: self.row_of(s, body.split("\n")[0].removeprefix("- [ ] ")))

    def edit(self, body, seen=True):
        """The other device changes the notes. The new title in the same change says on the screen that it's here."""
        title = f"{self.title} {self.word()}"
        cli("edit", self.id, "--title", title, f"--body={body}")
        self.tasks[title] = self.tasks.pop(self.title)
        self.title = title
        if seen:
            self.arrived()

    def arrived(self):
        if not self.phone.wait(lambda s: s.text("card-title") == self.title, 30):
            raise Broken("the other device's change never came")

    def body(self):
        return next(t["body"] for t in tasks_there() if t["id"] == self.id)

    def has_come(self, words):
        """The notes there once they have [words]. `edit` writes the whole notes as they're given: read with a word
        half typed, they'd take the rest of it back, on purpose for all the merge knows, and both lines would stay."""
        end = time.monotonic() + 30
        while words not in (body := self.body()):
            if time.monotonic() > end:
                raise Broken(f"what the phone typed, {words!r}, never came: the other device has {body!r}")
            time.sleep(0.5)
        return body

    # --- typing

    def row_of(self, s, words):
        return next((n for n in s.every("notes-row-") if says(n) == words), None)

    def focus(self, words):
        """The caret at the end of the paragraph that says [words]."""
        p = self.phone
        for _ in range(3):
            row = self.row_of(p.settle(), words)
            if row is None:
                raise Broken(f"the notes don't show {words!r}")
            p.tap(row)
            if p.wait(lambda s: s.keyboard and typing_into(s.focused, "notes-row-0") and says(s.focused) == words, 5):
                p.settle()
                return p.key(MOVE_END)
        raise Missed(f"the caret in {words!r}")

    def type(self, *words):
        """Each of [words], with a pause after it that saves it."""
        for w in words:
            self.phone.type(w)
            time.sleep(PAUSE)
            self.phone.sound()

    def in_row(self, words):
        """What's typed is all in the paragraph with the caret, which didn't move."""
        if not self.phone.wait(lambda s: says(s.focused) == words, 5):
            now = self.phone.last.focused
            raise Broken(f"typing went on in {says(now)!r}, not in {words!r}")

    def leave_field(self):
        self.phone.hide_keyboard()
        self.go_home()

    def ends_as(self, *wanted, order=True):
        """Both devices have these paragraphs, each once, and the phone shows them when the task is opened again.

        Without `order`, neither the paragraphs' nor their lines' order counts.
        """
        def sortable(texts):
            return sorted(sorted(p.split("\n")) for p in texts)

        def same(body):
            now = paragraphs(body)
            return now == list(wanted) if order else sortable(now) == sortable(wanted)
        self.leave_field()
        end = time.monotonic() + 30
        while not same(body := self.body()):
            if time.monotonic() > end:
                raise Broken(f"the other device has {body!r}, not the paragraphs {list(wanted)}")
            time.sleep(1)
        # A save that came late would still change it.
        time.sleep(3)
        if not same(body := self.body()):
            raise Broken(f"the other device had it right, then {body!r}, not the paragraphs {list(wanted)}")
        self.tap_row(self.title)
        # (Of long notes only those at the top show.)
        for words in (line.split("] ")[-1] for p in (wanted if len(wanted) < 10 else wanted[:3]) for line in p.split("\n")):
            self.there(f"{words!r}, on the phone,", lambda s, w=words: s.shows(w), 10)
        self.phone.sound()

    # --- the cases

    def another_line(self):
        self.begin("milk\n\nflour")
        self.focus("milk")
        self.type(" two")
        self.edit("milk two\n\nflour\n\neggs")
        self.type(" big", " cold", " fresh")
        self.in_row("milk two big cold fresh")
        self.ends_as("milk two big cold fresh", "flour", "eggs")

    def new_line_above(self):
        self.begin("bread\n\nmilk")
        self.focus("bread")
        self.phone.key(ENTER)
        self.type("butter")
        self.edit("bread\n\nbutter\n\nmilk\n\neggs")
        self.type(" soft", " salted")
        self.in_row("butter soft salted")
        self.ends_as("bread", "butter soft salted", "milk", "eggs")

    def same_line(self):
        """Both had 'milk' and changed it: what the phone typed first wasn't sent when the other device wrote.

        Both versions stay, right next to each other.
        """
        self.begin("milk\n\nflour")
        self.focus("milk")
        self.phone.network(False)
        try:
            self.type(" 2")
            self.edit("oat milk\n\nflour", seen=False)
        finally:
            self.phone.network(True)
        self.arrived()
        self.type(" l", "itres", " cold")
        self.in_row("milk 2 litres cold")
        self.ends_as("milk 2 litres cold\noat milk", "flour", order=False)

    def both_at_the_end(self):
        """Both type on at the end of the same notes, each save meeting the other's: two lines, each there once."""
        self.begin("milk")
        self.focus("milk")
        self.phone.key(ENTER)
        self.type("mine")
        mine, theirs = "mine", "theirs"
        self.edit(f"{self.body()}\n\n{theirs}")
        for n in ("one", "two", "three", "four"):
            self.type(f" {n}")
            mine += f" {n}"
            body = self.has_come(mine)
            if body.count(theirs) != 1:
                raise Broken(f"after the phone typed {mine!r} the other device has {body!r}, with its own line {theirs!r} not once")
            self.edit(body.replace(theirs, f"{theirs} {n}"))
            theirs += f" {n}"
        self.in_row(mine)
        self.ends_as("milk", mine, theirs, order=False)

    def words_halved(self):
        """Every word is saved half typed, and the other device writes lines of its own at any moment, also right then."""
        self.begin("milk")
        self.focus("milk")
        self.phone.key(ENTER)
        self.type("mine")
        mine, theirs = "mine", []
        with ThreadPoolExecutor(1) as other:
            for n, (first, rest) in enumerate((("o", "ne"), ("t", "wo"), ("th", "ree"), ("fo", "ur"), ("f", "ive"), ("s", "ix"))):
                theirs.append(f"theirs {first}{rest}")
                written = other.submit(cli, "edit", self.id, f"--append={theirs[-1]}")
                time.sleep(n * 0.2)
                self.phone.type(f" {first}")
                time.sleep(HALF)
                self.type(rest)
                mine += f" {first}{rest}"
                written.result()
        self.in_row(mine)
        self.ends_as("milk", mine, *theirs, order=False)

    def line_deleted(self):
        self.begin("milk\n\nflour\n\neggs")
        self.focus("flour")
        self.type(" white")
        self.edit("milk\n\neggs")
        self.type(" fine", " sieved")
        self.in_row("flour white fine sieved")
        self.ends_as("milk", "flour white fine sieved", "eggs")

    def undo_after(self):
        """Ctrl+Z takes back what was typed here, never what the other device wrote."""
        self.begin("milk\n\nflour")
        self.focus("milk")
        self.type(" two")
        self.edit("milk two\n\nflour\n\neggs")
        self.type(" big")
        shell("input keycombination 113 54", check=True)
        time.sleep(PAUSE)
        now = says(self.phone.look().focused)
        if not now or not now.startswith("milk") or not "milk two big".startswith(now) or now == "milk two big":
            raise Broken(f"undo left {now!r}")
        self.ends_as(now, "flour", "eggs")

    def shown_after_leaving(self, *wanted):
        """The other device's line shows once the field is left, without opening the task again."""
        self.phone.hide_keyboard()
        self.phone.tap("card-title")
        shown = self.phone.wait(lambda s: s.shows("eggs"), 10)
        self.ends_as(*wanted)
        if not shown:
            raise Broken("nothing is lost, but the other device's line only shows once the task is opened again")

    def letter_taken_back(self):
        """A letter typed and deleted after the other device's line came."""
        self.begin("milk\n\nflour")
        self.focus("milk")
        self.type("x")
        self.edit("milkx\n\nflour\n\neggs")
        self.type("y")
        self.phone.key(BACKSPACE)
        time.sleep(PAUSE)
        self.shown_after_leaving("milkx", "flour", "eggs")

    def word_taken_back(self):
        """A word typed, the other device's line comes, the word is deleted again."""
        self.begin("milk\n\nflour")
        self.focus("milk")
        self.type("two")
        self.edit("milktwo\n\nflour\n\neggs")
        for _ in "two":
            self.phone.key(BACKSPACE)
        self.in_row("milk")
        self.shown_after_leaving("milk", "flour", "eggs")

    def checkboxes(self):
        """Boxes written in the notes themselves."""
        self.begin("- [ ] milk\n- [ ] flour")
        self.focus("milk")
        self.type(" two")
        self.edit("- [ ] milk two\n- [ ] flour\n- [x] eggs")
        self.type(" big", " cold")
        self.in_row("milk two big cold")
        self.ends_as("- [ ] milk two big cold\n- [ ] flour\n- [x] eggs")

    def checklist_on(self):
        """Boxes written in the notes made into the checklist, and back, with the other device's among them."""
        self.begin("- [ ] milk\n- [ ] flour")
        self.focus("milk")
        self.type(" two")
        self.edit("- [ ] milk two\n- [ ] flour\n- [ ] eggs")
        self.type(" big")
        self.phone.edit("card-title")
        self.phone.tap("checklist-toggle")
        words = ("milk two big", "flour", "eggs")

        def has(turn):
            """Whether each of the words is there once, all of them where they belong."""
            t = next(t for t in tasks_there() if t["id"] == self.id)
            body, lines = t["body"], [c["text"] for c in t["checklist"]]
            here, empty = ("\n".join(lines), body.strip()) if turn == "on" else (body, lines)
            return not empty and all(here.count(w) == 1 for w in words), body, lines
        for turn in ("on", "off"):
            end = time.monotonic() + 30
            while not has(turn)[0] and time.monotonic() < end:
                time.sleep(1)
            # A save that came late would still change it.
            time.sleep(3)
            good, body, lines = has(turn)
            print(f"        (checklist {turn}: notes {body!r}, lines {lines})", flush=True)
            if not good:
                raise Broken(f"with the checklist {turn}, the notes are {body!r} and the lines {lines}, not each of {words} once")
            if turn == "on":
                self.phone.edit("card-title")
                self.phone.tap("checklist-toggle")
        self.leave_field()

    def moved_away(self, line, typing=False):
        """The other device takes the open task to another list, where it's a new one: the half-typed [line] is in it.

        With [typing], words are added to it until the card goes: the last of them aren't saved by then.
        """
        to, p, last = "Quiet corner", self.phone, ""
        with ThreadPoolExecutor(1) as other:
            moving = other.submit(cli, "edit", self.id, "--list", to)
            end = time.monotonic() + 40
            while typing and time.monotonic() < end:
                word = " " + self.word()
                p.type(word)
                if not p.wait(lambda s, w=line + word: says(s.focused) == w, 3):
                    last = word
                    break
                line += word
            moving.result()
        if typing and not last:
            raise Broken("the other device's move never came")

        def lines():
            return [(t["list"], [c["text"] for c in t["checklist"]]) for t in tasks_there() if t["title"] == self.title]
        # The phone has the move, or the line would only be typed on.
        time.sleep(10)
        self.phone.sound()
        self.phone.keep(f"moved-{line.split()[0]}")
        self.leave_field()
        end = time.monotonic() + 30
        # (Of the last word as much as was typed before the card went.)
        right = [[(to, [line + last[:n]])] for n in range(len(last) + 1)]
        while (now := lines()) not in right:
            if time.monotonic() > end:
                raise Broken(f"moved while {line!r} was being typed, the other device has {now!r}, not that line in {to}")
            time.sleep(1)
        # A save that came late would still change it.
        time.sleep(3)
        if (now := lines()) not in right:
            raise Broken(f"the other device had it right, then {now!r}")

    def moved_with_a_line_added(self):
        self.begin("")
        self.phone.edit("card-title")
        self.phone.tap("checklist-toggle")
        line = self.word()
        self.typed("checklist-add", line)
        self.moved_away(line)

    def moved_with_a_line_edited(self):
        self.begin("")
        self.phone.edit("card-title")
        self.phone.tap("checklist-toggle")
        line, more = self.word(), self.word()
        self.typed("checklist-add", line)
        self.phone.key(ENTER)
        text = self.phone.wait(lambda s: next((n for n in s.every("checklist-text-") if line in n.words()), None))
        self.typed(text, " " + more)
        self.moved_away(f"{line} {more}", typing=True)

    def long_text(self):
        lines = [f"line {n} of many" for n in range(100)]
        self.begin("\n\n".join(lines))
        self.focus(lines[1])
        self.type(" more")
        lines[1] += " more"
        theirs = [*lines[:50], "between", *lines[50:], "last"]
        self.edit("\n\n".join(theirs))
        self.type(" and", " more")
        theirs[1] += " and more"
        self.in_row(theirs[1])
        self.ends_as(*theirs)


CASES = ("another_line", "new_line_above", "same_line", "both_at_the_end", "words_halved", "line_deleted", "undo_after", "letter_taken_back", "word_taken_back", "checkboxes", "checklist_on", "moved_with_a_line_added", "moved_with_a_line_edited", "long_text")


def main():
    phone = Phone()
    phone.open()
    cases = Together(phone)
    wanted, broken = sys.argv[1:] or CASES, []
    for case in wanted:
        start = time.monotonic()
        try:
            getattr(cases, case)()
            print(f"ok      {case} ({time.monotonic() - start:.0f} s)", flush=True)
        except Exception as e:  # (also what the CLI or the test itself breaks on: the other cases still run)
            print(f"BROKEN  {case}: {e if isinstance(e, Broken) else traceback.format_exc()}", flush=True)
            broken.append(case)
            phone.keep(f"together-{case}")
            phone.trouble.clear()
            shell(f"am force-stop {PKG}")
            phone.open()
    print(f"two devices in the same notes: {len(wanted) - len(broken)} of {len(wanted)} passed" + (f"; broken: {', '.join(broken)}" if broken else ""))
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main())
