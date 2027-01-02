"""Another device changes a task's notes while they're being typed in here: nobody's words may go, none may come twice,
and typing goes on where it was. Nor may what's being typed go when that device moves the task (its notes, a checklist
line, a subtask, a comment, one being edited), a comment both edit, or what that device wrote in a copy undone here. The
other device is the CLI. run.sh starts it.

    together.py [<case> ...]

Every case runs, also after one that failed; the exit code says whether all passed."""

import json
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from killed import Cases
from phone import ENTER, MOVE_END, PKG, Broken, Missed, Phone, cli, shell, tasks_there
from user import typing_into

BACKSPACE = 67
KEY_L = 40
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
    SUBTASKS = staticmethod(lambda task, there: [s["title"] for s in there if s["parent"] == task["id"]])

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
        # Leaving the case before may have shown "Go back again to close Ensydo", which lies over a line of the notes.
        if not self.phone.wait(lambda s: not s.has("leave-note"), 10):
            raise Broken("the message about going back again stays")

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
        p = self.phone
        p.hide_keyboard()
        self.go_home()
        # Keys typed on after a moved task's card had closed are shortcuts. Some open the list's filter and go on in
        # it: it stays over the list (Search goes with go_home's Back) and hides the next case's row. First, as it
        # would take the L below too.
        if close := p.look().find("filter-close"):
            p.tap(close)
            if not p.wait(lambda s: not s.has("filter-field")):
                raise Missed("the list without its filter")
        # B makes the list a board: its last row stays beside the +, out of the later cases' reach. L makes it a
        # list again.
        if p.look().has("board"):
            p.key(KEY_L)
            if not p.wait(lambda s: not s.has("board")):
                raise Missed("the list instead of the board")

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
        # (A Back more than the closing card took goes to the page the Inbox was opened from.)
        self.phone.tap("nav-slot-0")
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
        self.edit(f"{self.has_come(mine)}\n\n{theirs}")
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

    def moves(self, to, line, typing=True):
        """The other device takes the open task to another list, where it's a new one, and its card here closes.

        With [typing], words are added to [line] until then. What it says as far as it showed, and every way it may end:
        of the last word as much counts as was typed before the card went.
        """
        p, last = self.phone, ""

        def gone(s):
            # (The keys are a real keyboard's: the ones after it has gone are shortcuts, and open a new one.)
            return not s.has("card-surface") or self.new_card(s)
        with ThreadPoolExecutor(1) as other:
            moving = other.submit(cli, "edit", self.id, "--list", to)
            end = time.monotonic() + 40
            while typing and time.monotonic() < end:
                word = " " + self.word()
                p.type(word)
                p.wait(lambda s, w=line + word: says(s.focused) == w or gone(s), 10)
                if gone(p.last):
                    last = word
                    break
                line += word
            moving.result()
        # The phone has the move once the card has gone, or the line would only be added as ever.
        if not p.wait(gone, 40):
            raise Broken("the other device's move never came")
        p.sound()
        p.keep(f"moved-{line.split()[0]}")
        ends = [line + last[:n] for n in range(len(last) + 1)]
        return line, ends

    def moved_away(self, line, typing=False, of=None):
        """The task is taken to another list: the half-typed [line] is in it there, one of its checklist's, or [of] what it says."""
        of = of or (lambda task, there: [c["text"] for c in task["checklist"]])
        to = "Quiet corner"
        line, ends = self.moves(to, line, typing)

        def lines():
            there = tasks_there()
            return [(t["list"], of(t, there)) for t in there if t["title"] == self.title]
        self.leave_field()
        end = time.monotonic() + 30
        right = [[(to, [text])] for text in ends]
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

    def moved_with_notes_being_typed(self):
        self.begin("milk")
        self.focus("milk")
        line = f"milk {self.word()}"
        self.type(line.removeprefix("milk"))
        self.moved_away(line, typing=True, of=lambda task, there: paragraphs(task["body"]))

    def comments(self):
        return [c["body"] for t in tasks_there() if t["title"] == self.title for c in json.loads(cli("show", t["id"], "--json"))["comments"]]

    def opened_again(self, line, ends, button):
        """The task's moved a second time, to where it was. Opened there, [line] is still being written; [button] then sends it."""
        self.leave_field()
        cli("edit", next(t["id"] for t in tasks_there() if t["title"] == self.title), "--list", "Inbox")
        self.phone.tap("nav-slot-0")
        self.tap_row(self.title)
        self.there(f"{line!r}, still being written,", lambda s: s.shows(line))
        self.phone.tap(self.phone.wait(lambda s: next(iter(s.every(button)), None)))
        end = time.monotonic() + 30
        while (now := self.comments()) not in [[text] for text in ends]:
            if time.monotonic() > end:
                raise Broken(f"written while its task was moved, the comment {line!r} is {now!r} on the other device")
            time.sleep(1)
        self.go_home()

    def moved_with_a_comment_being_typed(self):
        self.begin("")
        self.phone.hide_keyboard()
        line = self.word()
        self.phone.comment_field()
        self.typed("comment-field", line)
        self.opened_again(*self.moves("Quiet corner", line), "comment-send")

    def edit_comment(self, words, more):
        """The user's own comment, which says [words], open for editing with [more] typed behind them."""
        p = self.phone
        p.hide_keyboard()
        p.tap(p.wait(lambda s: next(iter(s.every("comment-menu-")), None)))
        p.tap(p.wait(lambda s: next(iter(s.every("comment-edit-")), None)))
        if not p.wait(lambda s: s.keyboard and says(s.focused) == words, 8):
            raise Missed("the comment's field")
        p.key(MOVE_END)
        self.type(more)

    def moved_with_a_comment_being_edited(self):
        self.begin("")
        cli("comment", self.id, "milk")
        self.there("the comment made on the other device", lambda s: s.shows("milk"))
        line = f"milk {self.word()}"
        self.edit_comment("milk", line.removeprefix("milk"))
        self.opened_again(*self.moves("Quiet corner", line), "comment-save-")

    def subtask_field(self):
        self.phone.hide_keyboard()
        self.menu("menu-subtask")
        self.phone.need("subtask-add")
        self.phone.keyboard_up()

    def moved_with_a_subtask_added(self):
        self.begin("")
        self.subtask_field()
        line = self.word()
        self.typed("subtask-add", line)
        self.moved_away(line, of=self.SUBTASKS)

    def moved_with_a_subtask_being_typed(self):
        self.begin("")
        self.subtask_field()
        line = self.word()
        self.typed("subtask-add", line)
        self.moved_away(line, typing=True, of=self.SUBTASKS)

    def comment_edited_by_both(self):
        """The other device adds a line to a comment while it's open for editing here: Save keeps both."""
        def bodies():
            return [(c["id"], c["body"]) for c in json.loads(cli("show", self.id, "--json"))["comments"]]

        p, mine, theirs = self.phone, self.word(), self.word()
        self.begin("")
        cli("comment", self.id, "milk")
        comment = bodies()[0][0]
        self.there("the comment made on the other device", lambda s: s.shows("milk"))
        self.edit_comment("milk", f" {mine}")
        cli("comment", self.id, f"milk\n\n{theirs}", "--edit", comment)
        # Changed after it: once the title is here, so is the comment.
        self.title = f"{self.word()} {self.word()}"
        self.make(self.title)
        cli("edit", self.id, "--title", self.title)
        self.arrived()
        p.sound()
        p.keep("comment-both")
        p.tap(p.wait(lambda s: next(iter(s.every("comment-save-")), None)))
        end = time.monotonic() + 30
        right = [f"milk {mine}", theirs]
        while [paragraphs(b) for _, b in bodies()] != [right]:
            if time.monotonic() > end:
                raise Broken(f"both edited a comment: the other device has {bodies()!r}, not {right!r}")
            time.sleep(1)
        self.go_home()

    def copy_undone(self):
        """Duplicate, the other device writes in the copy, Undo: what it wrote is in the trash, not gone."""
        # (Its toast would be gone before the other device has the copy: it stays as long as someone asked Android for.)
        shell("settings put secure accessibility_interactive_ui_timeout_ms 180000", check=True)
        try:
            self.begin("milk")
            self.menu("menu-duplicate")
            end = time.monotonic() + 30
            while not (copy := next((t["id"] for t in tasks_there() if t["title"] == self.title and t["id"] != self.id), None)):
                if time.monotonic() > end:
                    raise Broken("the copy never came to the other device")
                time.sleep(1)
            written = f"{self.word()} {self.word()}"
            cli("edit", copy, "--title", written, "--body=milk\n\neggs")
            self.there("the copy as the other device wrote it", lambda s: s.shows(written), 40)
            self.phone.tap("undo-toast-undo")
            end = time.monotonic() + 30
            while any(t["id"] == copy for t in tasks_there()):
                if time.monotonic() > end:
                    raise Broken("Undo left the copy")
                time.sleep(1)
            if [t["body"] for t in tasks_there() if t["id"] == self.id] != ["milk"]:
                raise Broken("Undo of the copy changed the task itself")
        finally:
            shell("settings delete secure accessibility_interactive_ui_timeout_ms")
        self.in_trash(written)

    def in_trash(self, title):
        p = self.phone
        self.go_home()
        p.tap("nav-browse")
        p.need("browse-sheet")
        for _ in range(6):
            found = next((n for n in p.settle().nodes if "v" in n and n.text == "Trash"), None)
            if found and found.bottom < p.high - 60:
                break
            p.drag((p.wide / 2, p.high * 0.8), (p.wide / 2, p.high * 0.4), ms=400)
        else:
            raise Missed("Trash in the menu")
        p.tap(found)
        self.there(f"{title!r}, in the trash,", lambda s: s.shows(title), 10)
        self.go_home()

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


CASES = ("another_line", "new_line_above", "same_line", "both_at_the_end", "words_halved", "line_deleted", "undo_after", "letter_taken_back", "word_taken_back", "checkboxes", "checklist_on", "moved_with_a_line_added", "moved_with_a_line_edited", "moved_with_a_subtask_added", "moved_with_a_subtask_being_typed", "moved_with_notes_being_typed", "moved_with_a_comment_being_typed", "moved_with_a_comment_being_edited", "comment_edited_by_both", "copy_undone", "long_text")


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
