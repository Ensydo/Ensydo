"""A random user of the real app on the emulator: seeded actions a person can do, and after each the checks that must
always hold (README.md here). run.sh starts it.

    user.py --seed <n> --minutes <n> [--steps <n>]

It keeps what it did in a model (each task's title, tick, notes, comments, checklist and parent) and compares that
with the account's other device, the CLI: what the app's core holds, once synced. That device changes the same tasks
meanwhile, also while the user types."""

import argparse
import copy
import datetime
import itertools
import json
import random
import re
import sys
import threading
import time
import traceback

from phone import BACK, ENTER, MOVE_END, OUT, PKG, Broken, Missed, Phone, cli, shell, tasks_there

# What a person taps only to leave the test: signing out, deleting everything, other apps, locks. And what makes
# tasks by itself (start-go and settings-add-showcase: the tour's example list).
NEVER = re.compile(r"logout|log-out|delete-account|account-delete|signin|sign-out|passkey|two-step|app-lock|unlock|server|local-delete|export|backup|open-with|"
                   r"recovery|device-link|agent|feedback|import|offer|usage|plan-|language|leave|share|invite|group|reset|dev-|attach|viewer|privacy|about|email|password|start-go|showcase")


MADE = itertools.count()


class Task:
    def __init__(self, title, parent=None):
        self.title, self.parent = title, parent
        self.done = False
        self.notes, self.comments, self.lines = [], [], {}
        # Its list; None: read there.
        self.list = None
        self.made = next(MADE)  # (what it stays known by through a rename and an undo)
        # A repeating one: the date it's on, and how often each device ticked it since both knew the same.
        self.start, self.here, self.there, self.ticked = None, 0, 0, 0.0
        self.finished = 0

    @property
    def ticks(self):
        """How many of its dates are finished. The same one, ticked on both devices, is one."""
        return self.finished + max(self.here, self.there)


def typing_into(focused, tag):
    """Whether the focus is in the field [tag]: the step before may have left it in another one."""
    tags = []
    while focused:
        tags.append(focused.tag)
        focused = focused.parent
    # (The notes and a comment are the same editor, of which a row has the focus.)
    if tag.startswith("note"):
        return bool(tags) and tags[0].startswith("notes-") and "comment-field" not in tags
    return tag in tags


def field_there(s, *tags):
    """The first of the fields [tags] that shows: of the notes' own, never a comment's, which has the same rows."""
    for tag in tags:
        for n in s.every(tag):
            up = n.parent
            while up and up.tag != "comment-field":
                up = up.parent
            if n.tag == tag and not up:
                return n
    return None


class User:
    def __init__(self, phone, seed):
        self.phone, self.random = phone, random.Random(seed)
        self.tasks = {}
        self.names = 0
        self.taken = ""  # what the account's tasks say before the first step
        self.before = None  # the tasks before the last change that "Undo" takes back
        self.did = []
        self.dark = self.large = False
        self.drafts = set()  # texts left behind on a card that wasn't added
        self.draft = ""  # the one the next new task's card has
        self.unchecked = 0
        self.theirs = set()  # words the other device wrote in notes
        self.places = {}  # the lists' ids, by name
        self.alone = 0.0  # when the phone last lost its network
        self.apart = 0.0  # when the devices last had something the other can't have known yet
        # The tasks (their `made`) one device moved or undid a tick of since both knew the same: see `stray`.
        self.strayed_here, self.strayed_there = set(), set()
        self.dragged = set()  # the tasks (their `made`) a drag may have put under another, until the other device surely knows
        self.told_at = 0.0  # when the other device last changed something a row shows
        self.pluses = 0  # taps of +: after the third, it shows once that it can be dragged
        self.watched = 0  # how often that was waited for since the last tap of +: see `watch_plus`

    # --- words

    def there_before(self):
        there = tasks_there()
        self.taken = json.dumps(there)
        return there

    def word(self):
        """A word nobody else has, and no date or number in it that the app would take out of a title."""
        while (word := self.next_word()) in self.taken:
            pass
        return word

    def next_word(self):
        self.names += 1
        n, letters = self.names, ""
        while True:
            letters += "bdfgklmnprstvz"[n % 14] + "aeiou"[n // 14 % 5]
            n //= 70
            if not n:
                break
        return "Qu" + letters + "x"

    def told(self, *words):
        self.did.append(" ".join(str(w) for w in words))
        print(f"{len(self.did):5} {self.did[-1]}", flush=True)

    # --- where it is

    def card(self, s=None):
        """The title on the open card (a new one's too), None when none is open."""
        s = s or self.phone.last
        return s.text("card-title")

    def hides_title(self, s):
        return s.has("card-surface") and not s.has("card-title", "new-task-input")

    def show_title(self):
        """Scrolls an open card's title back into view: the card is known by it."""
        p = self.phone
        for _ in range(8):
            if not self.hides_title(p.look()) or p.wait(lambda s: not self.hides_title(s), 1):
                break
            if p.last.keyboard:
                p.hide_keyboard()  # (on its side the phone has no room for the title over it)
                continue
            grip, band = p.last.find("card-grip"), p.last.find("card-band")
            if not grip or not band:
                break
            # (Slow and short: a fling at the top would close the card.)
            high = band.top - grip.bottom
            p.drag((p.wide / 2, grip.bottom + high * 0.35), (p.wide / 2, grip.bottom + high * 0.75), ms=600)
        return p.look()

    def new_card(self, s=None):
        return (s or self.phone.last).has("new-task-input")

    def rows(self, s=None):
        """The task rows a finger can reach, by title: under a card, a sheet or the bar there are none."""
        s = s or self.phone.last
        if s.has("card-surface", "browse-sheet", "search-input") or s.keyboard:
            return {}
        bar = s.find("new-task") or s.find("nav-browse")
        bottom = bar.top if bar else self.phone.high
        # (The page's header, whose buttons end 32 above its own end: on its side it's a bigger part of the screen.)
        head = max((b.bottom + 32 for b in (s.find("more"), s.find("page-search")) if b), default=0)
        top = max(self.phone.high * 0.12, head)
        found = {}
        for row in s.every("task-"):
            if row.window != s.window or row.middle[1] > bottom - 10 or row.top < top:
                continue
            title = next((t for t in self.tasks if t in row.words()), None)
            box = s.find("check-" + row.tag[5:])
            # (A repeating task's finished dates have rows of their own, with its title.)
            if title and box and not (self.tasks[title].start and "x" in box):
                found[title] = row
        return found

    # --- what a person does; each raises Missed when the screen has nothing for it

    def plus(self, node):
        # (There + makes a note at once, no card to type into first, and notes aren't in the model.)
        if self.phone.last.text("list-title") == "Notes":
            raise Missed("a page where + adds a task")
        # (Only where it can be dragged between tasks does the app count it.)
        if self.phone.last.text("list-title") not in ("Routines", "Assigned to me"):
            self.pluses += 1
            self.watched = 0
        self.phone.tap(node)

    def left_there(self):
        """What was typed for a new task and left is on the next one's card, and nothing else: the next words go after it."""
        if not self.phone.wait(lambda s: s.text("new-task-input") == self.draft):
            raise Broken(f"a new task's card opened with {self.phone.last.text('new-task-input')!r}, left there was {self.draft!r}")
        return self.draft

    def add(self):
        p = self.phone
        page = p.last.text("list-title")
        self.plus(p.need("new-task", 1))
        p.need("new-task-input")
        kept = self.left_there()
        for more in range(self.random.choice([1, 1, 1, 2, 3])):
            words = f"{self.word()} {self.word()}"
            title = f"{kept} {words}" if kept else words
            p.type(" " + words if kept else words)
            kept = self.draft = ""
            if not p.wait(lambda s: s.text("new-task-input") == title):
                raise Broken(f"typed {title!r} for a new task, the card has {p.last.text('new-task-input')!r}")
            again = more == 0 and self.random.random() < 0.3 and p.last.has("new-task-again")
            self.told("add", title, "and another" if again else "")
            p.tap("new-task-again" if again else "new-task-save")
            self.tasks[title] = task = Task(title)
            task.list = page if page in self.places else None
            self.before = None
            if not again:
                break
            if not p.wait(lambda s: s.text("new-task-input") == ""):
                raise Broken("the next new task's card didn't come up empty")
        if self.new_card(p.look()) and p.last.text("new-task-input") == "":
            p.hide_keyboard()
            p.key(BACK)
        if not p.wait(lambda s: not self.new_card(s)):
            raise Broken("the new task's card stayed open")
        self.watch_plus()

    def abandon(self):
        """A new task typed and left: it's kept as a draft, never added by itself."""
        p = self.phone
        self.plus(p.need("new-task", 1))
        p.need("new-task-input")
        kept = self.left_there()
        words = f"{self.word()} {self.word()}"
        title = f"{kept} {words}" if kept else words
        p.type(" " + words if kept else words)
        self.told("type a new task and go back", title)
        self.drafts.add(title)
        self.draft = title
        p.look()
        for _ in range(4):
            if not self.new_card():
                break
            p.key(BACK)
            time.sleep(0.5)
            p.look()
        self.before = None
        self.watch_plus()

    def watch_plus(self):
        """
        After its third tap + shows once, as soon as a list is calm, that it can be dragged: it glides into the list and the
        rows part. A tap on a row it moved only ends that. So this user watches it first, and every tap after that counts.
        """
        p = self.phone
        if self.pluses < 3 or self.watched == 3 or p.last.text("list-title") in ("Routines", "Assigned to me"):
            return
        s = p.look()
        shown = s.has("plus-drop")
        if not shown and not (s.has("new-task") and self.rows(s)):
            return

        def there_and_back(s):
            # (+ itself stays where it was in the tree. The room it opens between the rows comes and goes.)
            nonlocal shown
            room = s.find("plus-drop", seen=False)
            shown = shown or room is not None
            return shown and room is None

        self.watched += 1
        seen = p.wait(there_and_back, 5)
        self.told("watch + show that it can be dragged" if seen else "wait for + to show that it can be dragged")
        # (Not seen: it hadn't been calm for long enough, or it doesn't show it here, as in a saved filter.)
        if seen:
            self.pluses = float("-inf")

    def open_task(self):
        self.watch_plus()
        # (A row still on its way to its place isn't where it was seen.)
        rows = self.rows(self.phone.settle())
        if not rows:
            raise Missed("a row")
        title = self.random.choice(sorted(rows))
        self.told("open", title)
        # (Its title's first line: the count of its subtasks beside or below it folds them instead.)
        self.phone.tap(next(n for n in rows[title].all() if title in (n.text, n.desc)), 0.5, 0.2)
        if not self.phone.wait(lambda s: s.find("card-title")):
            now = self.rows(self.phone.settle()).get(title)
            if now and now.top != rows[title].top:
                raise Missed(f"card, {title!r} moved from {rows[title].top} to {now.top} under the finger")
            raise Broken(f"tapped {title!r} at {rows[title].top}: its card never opened")
        if self.card() != title:
            raise Broken(f"tapped {title!r}: the card has {self.card()!r}")

    def work(self):
        """What a person mostly does: a task out of the Inbox, or the one that's open, and a few things in it."""
        if self.card() is None:
            self.go_home()
            self.phone.tap("nav-slot-0")
            if not self.phone.wait(self.rows, 5):
                raise Missed("a task in the Inbox")
            self.open_task()
        self.opened(repeating=True)
        for name in self.random.sample(["move", "rename", "write_notes", "write_together", "comment", "comment", "subtask", "checklist", "tick_line"], self.random.choice([2, 3, 4])):
            told = len(self.did)
            try:
                getattr(self, name)()
            except Missed as why:
                print(f"         ({name}: no {why})", flush=True) if len(self.did) == told else self.told(f"({name}: no {why})")
            self.phone.look()
            self.phone.sound()

    def opened(self, repeating=False):
        """The open task. A repeating one is only moved and ticked: what else is on it, its finished dates have too."""
        title = self.card()
        if title is None or title not in self.tasks or self.tasks[title].start and not repeating:
            raise Missed("an open task")
        # (The calendar opens those dates too, each a task of its own with the same title. The repeating one is never ticked.)
        box = self.phone.last.find("card-check")
        if self.tasks[title].start and not (box and "x" not in box):
            raise Missed("an open task")
        return self.tasks[title]

    def into(self, field, words):
        """Types into a field of the card that's open and says what it has then."""
        p = self.phone
        for _ in range(2):
            # (The card may still grow from the last line typed: a tap where the field was would miss it.)
            p.settle()
            field = field_there(p.last, field.tag) or field
            # (A long title: its first line, which is all that shows of it once the card is scrolled. 45: a title of
            # one line is drawn from 33 below its top, as Compose says it's 126 high for a finger.)
            p.tap(field, 0.5, min(0.5, 45 / (field.bottom - field.top)) if field.tag == "card-title" else 0.5)
            if p.wait(lambda s: s.keyboard and typing_into(s.focused, field.tag), 6):
                break
        else:
            there = field_there(p.settle(), field.tag)
            # Where it's tapped, the card's bottom row or the chips above that may be over it, or all but a strip is
            # under the stuck title (Compose adds up to 37 for a finger below it, so under 74 the middle is past the strip; whole, a line has 99.
            # A whole comment field is only 53 high, nothing added).
            over = [n for n in map(p.last.find, ("card-band", "detail-chips")) if n]
            under = there and any(n.top <= there.middle[1] < n.bottom for n in over)
            # Scrolled off the top, the title still counts as a finger's height that reaches over the grip: what's above
            # the grip's end isn't on the card.
            grip = p.last.find("card-grip")
            top = there and max(there.top, grip.bottom if grip else 0)
            strip = there and field.tag != "comment-field" and there.bottom - top < 80
            if there and not under and not strip:
                raise Broken(f"{field.tag} is there, but tapping it twice doesn't start typing in it")
            raise Missed(f"{field.tag}, " + ("mostly hidden" if there else "it went away"))
        p.key(MOVE_END)
        if not p.wait(lambda s: typing_into(s.focused, field.tag)):
            raise Missed(f"{field.tag}, it lost the focus")
        had = p.last.focused.text
        p.type(words)
        now = p.wait(lambda s: s.focused and words.strip() in s.focused.text and s.focused, 5)
        if not now:
            raise Broken(f"typed {words!r}, the field has {p.last.focused and p.last.focused.text!r} (before: {had!r})")
        return had, now.text

    def rename(self):
        task = self.opened()
        had, now = self.into(self.phone.need("card-title", 1), " " + self.word())
        if had != task.title:
            raise Broken(f"the open card's title is {had!r}, not {task.title!r}")
        self.told("rename", had, "to", now)
        self.renamed(had, now)
        self.before = None

    def write_notes(self):
        task = self.opened()
        s = self.phone.last
        field = field_there(s, "notes-row-0", "note-placeholder", "notes-editor")
        if field is None:
            raise Missed("the notes")
        word = self.word()
        # (The space: long notes wrap between words, so a word typed at a line's end never splits another.)
        had, now = self.into(field, f" {word}" if task.notes else word)
        self.told("write in the notes of", task.title, word)
        self.corrected(task, had, now, word)
        task.notes.append(word)
        self.before = None

    def corrected(self, task, had, now, word):
        """Notes the keyboard's own change to a word, when [word] was typed into notes that said [had] and say [now]."""
        # The space after a word that was there lets the keyboard correct that word, as a person gets it too: into one it
        # has seen here before (never the one just typed), and only that one.
        # (What the other device wrote may come in between: it isn't the keyboard's.)
        old, new = ([w for w in re.findall(r"Qu\w+x", text) if w not in self.theirs] for text in (had, now))
        at = new.index(word) - 1 if new.count(word) == 1 else -1
        if at >= 0 and len(new) == len(old) + 1 and new[:at] == old[:at] and new[at + 2:] == old[at + 1:]:
            was, made = old[at], new[at]
            if made != was and was in task.notes and made in " ".join(self.did):
                self.told("(the keyboard made", was, "into", made + ")")
                task.notes[task.notes.index(was)] = made

    def move(self):
        """The open task to another list. It gets a new id there; the card stays open on it."""
        task = self.opened(repeating=True)
        if task.parent:
            raise Missed("a task that isn't under another")
        if task.made in self.strayed_there:
            raise Missed("a task the other device didn't just move")
        p = self.phone
        p.hide_keyboard()
        self.menu("menu-move")
        p.need("move-page")
        p.settle()
        to = {n.tag: next((w for w in n.words() if w in self.places), None) for n in p.last.every("move-to-")}
        free = [tag for tag, name in to.items() if name and name != task.list]
        if not free:
            p.key(BACK)
            raise Missed("another list")
        tag = self.random.choice(sorted(free))
        self.told("move", task.title, "to", to[tag])
        before = copy.deepcopy(self.tasks)
        p.tap(tag)
        task.list = to[tag]
        self.stray(task, here=True)
        # (A pick goes one level up: the menu is still open, over the card.)
        menu = p.wait(lambda s: not s.has("move-page") and s.text("more-menu") == task.title, 10)
        if not menu:
            raise Broken(f"moved {task.title!r} to {to[tag]}: the menu has {p.last.text('more-menu')!r}")
        p.key(BACK)
        p.wait(lambda s: not s.has("more-menu"), 5)
        if not p.wait(lambda s: self.card(s) == task.title or self.hides_title(s)):
            raise Broken(f"moved {task.title!r} to {to[tag]}: the card has {self.card()!r}")
        self.before = before
        if self.random.random() < 0.4:
            self.undo()

    # --- what the account's other device does meanwhile

    def write_together(self):
        """Lines typed into the open task's notes while the other device adds one to the same notes: all of them stay."""
        task = self.opened()
        if self.phone.offline:
            raise Missed("the network")
        self.compare()
        there = self.id_of(task)
        self.write_notes()
        p, theirs, failed = self.phone, self.word(), []
        self.theirs.add(theirs)

        def other():
            try:
                cli("edit", there, "--append", theirs)
            except Exception as e:
                failed.append(e)
        writing = threading.Thread(target=other)
        writing.start()
        self.told("the other device writes in the notes of", task.title, theirs)
        task.notes.append(theirs)
        # On until a few seconds after it's sent: it arrives between two of the user's keys.
        after = 0
        for _ in range(12):
            if after >= 3:
                break
            after += not writing.is_alive()
            word = self.word()
            had = self.written()
            if not p.wait(lambda s: typing_into(s.focused, "notes-row-0"), 3):
                raise Broken("the notes lost the focus while the other device wrote in them")
            if self.random.random() < 0.6:
                p.key(ENTER)
                p.type(word)
            else:
                p.type(" " + word)
            self.told("meanwhile write", word)
            p.wait(lambda s: word in self.written(s), 3)
            self.corrected(task, had, self.written(), word)
            task.notes.append(word)
        writing.join()
        if failed:
            raise failed[0]
        self.before = None
        self.compare()

    def written(self, s=None):
        """What the open card's notes say, as far as they show."""
        return "\n".join(n.text for n in (s or self.phone.last).every("notes-row-") if n.text)

    def finished_date(self, t):
        """A date of a repeating task that's done: a task of its own with the same title."""
        return t["done"] and not t["repeat"] and t["title"] in self.tasks and bool(self.tasks[t["title"]].start)

    def once_more(self, task, here):
        """Whether this device may tick the repeating [task]: once, until both know of it. After the other's tick only if
        that came while the phone had no network, so that it's surely the same date."""
        mine, other = (task.here, task.there) if here else (task.there, task.here)
        # (Else its date could be finished twice, or not at all: see `stray`.)
        if task.made in self.strayed_here | self.strayed_there and (other or not here):
            return False
        return bool(task.start) and not mine and (not other or self.phone.offline and task.ticked > self.alone)

    def stray(self, task, here):
        """One device moved it, or undid its tick, and the other can't know yet: that one leaves it alone.

        Moved to two lists at once it stays in both, on purpose. A date ticked on both is finished once only while the
        task is the same one on both and neither takes its tick back (DKxzZ0jS). An undo doesn't unmake this.
        """
        (self.strayed_here if here else self.strayed_there).add(task.made)
        self.apart = time.monotonic()

    def may(self, what, task):
        """Whether the other device may do that to [task]."""
        if what == "tick again":
            return self.once_more(task, here=False)
        if what == "move":
            return task.parent is None and task.made not in self.strayed_here
        return not task.start

    def id_of(self, task):
        found = next((t["id"] for t in tasks_there() if t["title"] == task.title and not self.finished_date(t)), None)
        if found is None:
            raise Missed("that task on the other device")
        return found

    def other_device(self):
        """The other device changes a task: any while the phone shows a list, the open one's notes, comments or subtasks."""
        p = self.phone
        card = self.card(p.last)
        if p.last.has("card-surface") and card not in self.tasks:
            raise Missed("a task the other device may change")
        # What the newer change wins (a title, a tick) only when both have the same: else the clocks would decide.
        free = ["comment", "notes", "subtask", "move", "move"]
        if card is None:
            free += ["tick again"] * 2 + ([] if p.offline else ["rename", "rename", "tick", "delete"])
        what = self.random.choice(free)
        if not p.offline:
            self.compare()
        parents = {t.parent for t in self.tasks.values()}
        there = {t["title"]: t["id"] for t in tasks_there() if not self.finished_date(t)}
        free = [card] if card else sorted(self.tasks)
        free = [t for t in free if t in there and (what not in ("tick", "delete") or t not in parents) and self.may(what, self.tasks[t])]
        # (Mostly one that shows.)
        shown = [t for t in free if t in self.rows()]
        if not free:
            raise Missed("a task on the other device")
        title = self.random.choice(shown or free)
        task, number, word = self.tasks[title], there[title], self.word()
        to = self.random.choice(sorted(set(self.places) - {task.list})) if what == "move" else None
        self.told("the other device:", what, title, to or (word if what in ("comment", "notes", "subtask", "rename") else ""))
        self.before = None
        if what == "comment":
            cli("comment", number, word)
            task.comments.append(word)
        elif what == "notes":
            self.theirs.add(word)
            cli("edit", number, "--append", word)
            task.notes.append(word)
        elif what == "subtask":
            cli("add", word, "--parent", number)
            self.tasks[word] = Task(word, title)
        elif what == "move":
            here = p.last.text("list-title")
            cli("edit", number, "--list", self.places[to])
            task.list = to
            self.stray(task, here=False)
            if title in shown and not p.offline and here in self.places and here != to and not p.wait(lambda s: s.text("list-title") != here or title not in self.rows(s), 30):
                raise Broken(f"the other device's move of {title!r} never came: its row is still in {here} after 30 s")
        elif what == "tick again":
            cli("done", number)
            task.there += 1
            self.apart = task.ticked = time.monotonic()
        elif what == "tick":
            row = shown and self.rows()[title]
            box = row and p.last.find("check-" + row.tag[5:])
            cli("reopen" if task.done else "done", number)
            task.done = not task.done
            # (Before that a tap of the user's would change it back.)
            if box and not p.wait(lambda s: (now := s.find(box.tag)) is None or ("x" in now) != ("x" in box), 30):
                raise Broken(f"the other device's tick of {title!r} never came: its box is the same after 30 s")
        elif what == "delete":
            cli("rm", number)
            del self.tasks[title]
        else:
            now = f"{title} {word}"
            cli("edit", number, "--title", now)
            self.renamed(title, now)
        if what in ("rename", "tick", "delete"):
            self.told_at = time.monotonic()
        if what in ("rename", "delete") and not p.wait(lambda s: not any(title in row.words() for row in s.every("task-")), 30):
            raise Broken(f"the other device's change ({what} {title!r}) never came: its row is still there after 30 s")

    def renamed(self, had, now):
        self.tasks[now] = task = self.tasks.pop(had)
        for other in self.tasks.values():
            if other.parent == had:
                other.parent = now
        task.title = now

    def comment(self):
        task = self.opened()
        word = self.word()
        self.into(self.phone.need("comment-field", 1), word)
        self.told("comment on", task.title, word)
        self.phone.tap("comment-send")
        task.comments.append(word)
        self.before = None

    def menu(self, item):
        """Taps [item] in the open card's menu, further down in it when the phone is on its side."""
        p = self.phone
        p.tap(p.need("detail-more", 1))
        p.need("more-menu")
        for _ in range(4):
            found = p.settle().find(item)
            if found and found.bottom < p.high - 60:
                return p.tap(found)
            p.drag((p.wide / 2, p.high * 0.8), (p.wide / 2, p.high * 0.4), ms=400)
        p.key(BACK)
        raise Missed(item)

    def subtask(self):
        task = self.opened()
        p = self.phone
        p.hide_keyboard()
        if not p.look().has("subtask-add"):
            self.menu("menu-subtask")
            # (The field takes the focus by itself.)
            p.need("subtask-add")
            p.keyboard_up()
        title = f"{self.word()} {self.word()}"
        p.need("subtask-add")
        self.into(p.last.find("subtask-add"), title)
        self.told("add the subtask", title, "to", task.title)
        p.key(ENTER)
        self.tasks[title] = Task(title, task.title)
        self.before = None

    def checklist(self):
        task = self.opened()
        p = self.phone
        field = p.last.find("checklist-add")
        if field is None:
            if task.lines:
                raise Missed("the checklist's field in view")  # (the button would turn the checklist off)
            p.edit("card-title", 1)
            p.tap("checklist-toggle")
            field = p.need("checklist-add")
        word = self.word()
        self.into(field, word)
        self.told("add the line", word, "to the checklist of", task.title)
        p.key(ENTER)
        task.lines[word] = False
        self.before = None

    def tick_line(self):
        task = self.opened()
        self.phone.hide_keyboard()
        # (The card slides down as the keyboard goes: a tap meanwhile would hit the task's own checkbox.)
        s = self.phone.settle()
        # Only a box that shows: a line scrolled away under the title at the card's top, or under its bottom row, is still
        # in the tree, cut to what's left of its 126.
        top = max((n.bottom for n in map(s.find, ("card-grip", "card-title")) if n), default=0)
        boxes = s.every("checklist-check-")
        # (On its side a low card has its chips above the checklist, not in the bottom row.)
        end = min((n.top for n in map(s.find, ("detail-chips", "card-band")) if n and any(n.top > box.top for box in boxes)), default=self.phone.high)
        lines = [n for n in boxes if n.window == s.window and n.bottom - n.top > 100 and top <= n.middle[1] < end]
        for check in self.random.sample(lines, len(lines)):
            text = self.phone.last.text("checklist-text-" + check.tag[len("checklist-check-"):])
            if text in task.lines:
                self.told("tick the line", text, "of", task.title)
                self.phone.tap(check)
                task.lines[text] = not task.lines[text]
                self.before = None

                def ticked(s):
                    """It has the other state, or went to (or from) the closed Done lines."""
                    box = s.find(check.tag)
                    return box is None or ("x" in box) != ("x" in check)
                if not self.phone.wait(ticked, 5):
                    # (Broken either way. What it looked like, and whether the box takes the next tap, say where to look:
                    # one tap that got lost, or a card that takes none.)
                    self.phone.keep("unticked-line")
                    again = self.phone.last.find(check.tag)
                    if again:
                        self.phone.tap(again)
                    next_one = "did" if again and self.phone.wait(ticked, 5) else "didn't either"
                    raise Broken(f"tapping the box of the line {text!r} at {check.middle} didn't tick it (a second tap {next_one})")
                return
        raise Missed("a checklist line")

    def tick(self):
        self.watch_plus()
        rows = self.rows(self.phone.settle())
        # Ticking one with subtasks or an open checklist may ask first: not this user's business.
        parents = {t.parent for t in self.tasks.values()}
        free = [t for t in sorted(rows) if t not in parents and (not self.tasks[t].start or self.once_more(self.tasks[t], here=True))]
        if not free:
            raise Missed("a row to tick")
        title = self.random.choice(free)
        if self.tasks[title].start:
            return self.tick_again(self.tasks[title], rows[title])
        self.told("untick" if self.tasks[title].done else "tick", title)
        before = copy.deepcopy(self.tasks)
        self.phone.tap("check-" + rows[title].tag[5:])
        self.tasks[title].done = not self.tasks[title].done
        self.before = before
        if self.random.random() < 0.35:
            self.undo()

    def tick_again(self, task, row):
        """A repeating task: it goes on to its next date, and the finished one stays as a task of its own."""
        self.told("tick the repeating", task.title)
        before = copy.deepcopy(self.tasks)
        self.phone.tap("check-" + row.tag[5:])
        task.here += 1
        self.before = before
        self.apart = task.ticked = time.monotonic()
        # (Ticked on the other device too, an undo here would be about both.)
        if not task.there and self.random.random() < 0.35:
            self.stray(task, here=True)
            self.undo()

    def delete(self):
        task = self.opened()
        if any(t.start and t.parent for t in self.tasks.values()):
            raise Missed("a task with nothing repeating under it")
        p = self.phone
        p.hide_keyboard()
        self.menu("menu-delete")
        self.told("delete", task.title)
        before = copy.deepcopy(self.tasks)
        gone = [task.title]
        for title in gone:
            gone += [t.title for t in self.tasks.values() if t.parent == title]
        for title in gone:
            self.tasks.pop(title, None)
        self.before = before
        if self.random.random() < 0.6:
            self.undo()

    def undo(self):
        if self.before is None:
            raise Missed("something to undo")
        p = self.phone
        # With a field still focused, Android brings the keyboard back after a menu over it has closed, seconds later on a
        # slow emulator, and it comes up over the button: a tap meanwhile would hit a key. So Android is asked whether it
        # still comes. The message's time waits under the keyboard; it may be over before, then a person misses it too.
        # But a keyboard that's due has to come, else this would miss every Undo and nobody would know.
        began = time.monotonic()
        while True:
            s = p.look()
            there, button = s.find("undo-toast-undo", seen=False), s.find("undo-toast-undo")
            coming = False
            if s.keyboard:
                if there:
                    p.hide_keyboard()
            else:
                coming = bool(s.focused) and p.keyboard_to_come()
                if button and not coming:
                    break
            waited = time.monotonic() - began
            if coming and waited > 15:
                raise Broken("Android was to bring the keyboard back over Undo, and it never came")
            if not coming and waited > (15 if there else 3):
                raise Missed("the undo, still covered" if there else "the undo")
            time.sleep(0.1)
        self.told("undo")
        p.tap(button)
        self.tasks, self.before = self.before, None

    def drag(self):
        rows = self.rows()
        if len(rows) < 2:
            raise Missed("two rows")
        what, where = self.random.sample(sorted(rows), 2)
        if self.tasks[what].start:
            raise Missed("a row without a date to drag")
        a, b = rows[what].middle, rows[where].middle
        self.told("drag", what, "to", where)
        self.phone.drag(a, (a[0], (a[1] + b[1]) / 2), b, (b[0], b[1] + self.random.choice([-8, 8])), held=700, ms=900)
        self.before = None
        # Where it's let go may make it a subtask, or a task of its own: that's read from the core, the rest must stay as it was.
        self.dragged.add(self.tasks[what].made)
        self.apart = time.monotonic()

    def search(self):
        p = self.phone
        if not p.last.has("search-input"):
            p.hide_keyboard()
            p.tap(p.need("page-search", 1))
        field = p.need("search-input")
        if p.last.has("search-clear"):
            p.tap("search-clear")
            p.wait(lambda s: s.text("search-input") == "")
            field = p.need("search-input")
        title = self.random.choice(sorted(self.tasks))
        word = title.split(" ")[0]
        self.told("search for", word)
        self.into(field, word)
        if not self.tasks[title].done and not p.wait(lambda s: any(title in n.words() for n in s.nodes if n.tag != "search-input" and "v" in n), 10):
            raise Broken(f"the search for {word!r} doesn't find {title!r}")
        if self.random.random() < 0.7:
            self.go_home()

    def go(self):
        p = self.phone
        s = p.last
        if s.has("browse-sheet") and not s.has("card-surface"):
            places = s.every("list:") + [n for t in ("browse-calendar", "browse-routines", "browse-reminders") if (n := s.find(t))]
        else:
            places = [n for n in s.every("nav-slot-")] + [n for t in ("nav-browse", "page-back") if (n := s.find(t))]
        if not places or s.keyboard or s.has("card-surface"):
            raise Missed("a place to go")
        place = self.random.choice(places)
        # Half the time back to where the tasks are.
        if not self.rows(s) and (inbox := s.find("nav-slot-0")) and self.random.random() < 0.5:
            place = inbox
        self.told("go to", place.tag, *place.words()[:1])
        p.tap(place)

    def scroll(self):
        p = self.phone
        if p.last.keyboard:
            raise Missed("a page to scroll")
        up = self.random.random() < 0.6
        self.told("scroll", "down" if up else "up")
        a, b = p.high * 0.7, p.high * 0.35
        p.drag((p.wide / 2, a if up else b), (p.wide / 2, b if up else a), ms=self.random.choice([80, 250, 500]))

    def back(self):
        p = self.phone
        gesture = self.random.random() < 0.5
        self.told("back", "with the gesture" if gesture else "")
        p.back_gesture() if gesture else p.key(BACK)
        self.maybe_left()

    def maybe_left(self):
        # Back on the first page leaves the app: it comes back as a person does it. (It's in front a moment longer.)
        p = self.phone
        if p.wait(lambda s: s.front != PKG, 1) and not p.wait(lambda s: s.front == PKG, 1.5):
            self.told("(that left the app: open it again)")
            p.open()

    def anything(self):
        """A finger on anything that can be tapped, but for what ends the test: every page gets opened that way."""
        p = self.phone
        p.hide_keyboard()
        s = p.look()
        busy = re.compile(r"^(task-|check-|undo-|new-task|menu-|checklist-|subtask-|comment|card-check|detail-action|completed-|restore|purge|bin-|draft|bulk|schedule|reschedule)")
        free = [n for n in s.nodes if "c" in n and "v" in n and n.window == s.window and n.tag and not NEVER.search(n.tag) and not busy.search(n.tag)]
        # Changing the tasks is the model's: not from here.
        if s.has("card-surface") or not free:
            raise Missed("something to tap")
        node = self.random.choice(free)
        self.told("tap", node.tag, *node.words()[:1])
        p.tap(node)
        self.maybe_left()

    def turn(self):
        self.told("turn the phone", "upright" if self.phone.sideways else "on its side")
        self.phone.rotate(not self.phone.sideways)

    def theme(self):
        self.dark = not self.dark
        self.told("theme", "dark" if self.dark else "light")
        self.phone_shell(f"cmd uimode night {'yes' if self.dark else 'no'}")

    def font(self):
        self.large = not self.large
        self.told("font size", "1.3" if self.large else "1.0")
        self.kept(lambda: self.phone_shell(f"settings put system font_scale {'1.3' if self.large else '1.0'}"), "another font size")

    def phone_shell(self, command):
        shell(command, check=True)
        time.sleep(1)

    def network(self):
        if not self.phone.offline:
            # (Else a row it hasn't heard about yet stays wrong for as long as there's no network.)
            time.sleep(max(0, self.told_at + 30 - time.monotonic()))
        self.told("the network is back" if self.phone.offline else "no network")
        self.apart = time.monotonic()
        self.phone.network(self.phone.offline)
        if self.phone.offline:
            time.sleep(1)
            self.alone = time.monotonic()

    def away(self):
        self.told("leave the app and come back")

        def do():
            self.phone.to_launcher()
            time.sleep(self.random.choice([0.2, 1, 3]))
            self.phone.open()
        self.kept(do, "leaving and coming back")

    def killed(self):
        self.told("leave the app, Android ends it, open it again")

        def do():
            self.phone.leave()
            time.sleep(1.5)
            self.phone.end()
            self.phone.open()
        self.kept(do, "Android ending the app")

    def kept(self, do, what):
        """[do], after which the page, the open task and the typed text are still there."""
        before = self.phone.look()
        was = self.show_title()

        def card_of(s):
            return s.text("more-menu") or self.card(s)  # (its open menu, over it, has the title too)
        page, card, typed = was.text("list-title"), card_of(was), was.focused.text if was.focused else None
        do()

        def routes(s):
            return [n.tag for n in s.every("route-")]

        def there(s):
            """The page's title, or its tag while an open search lies over the title (the phone on its side)."""
            title = s.text("list-title")
            return page is None or title == page or s.has("card-surface", "browse-sheet") or (
                title is None and s.has("search-input") and routes(s) == routes(was))

        def same(s):
            return there(s) and (card_of(s) == card or self.hides_title(s)) and (
                not was.has("search-input") or s.has("search-input")) and (
                not typed or any(typed == n.text for n in s.nodes))
        # (Both looks until then: while Android still draws the app opening, the one after a good one can be empty.)
        end = time.monotonic() + 25
        while not (self.phone.wait(same, end - time.monotonic()) and card_of(self.show_title()) == card):
            if time.monotonic() < end:
                time.sleep(0.2)
                continue
            now = self.phone.last
            with open(f"{OUT}/before.txt", "w", encoding="utf-8") as f:
                f.write(before.tree())
            raise Broken(f"after {what}: the page was {page!r}, the card {card!r}, typed {typed!r}" + (", search open" if was.has("search-input") else "") + "; "
                         f"now the page is {now.text('list-title')!r}, the card {card_of(now)!r}")

    # --- the checks

    def go_home(self):
        """Back, as often as it takes: something that doesn't go away with it is stuck."""
        p = self.phone
        for _ in range(12):
            s = p.look()
            if s.front != PKG:
                p.open()
                p.wait(lambda s: s.front == PKG)
                continue
            if s.has("nav-browse") and not s.keyboard and not s.has("card-surface", "browse-sheet", "search-input") and s.window == next((n.window for n in s.nodes), None):
                return
            p.key(BACK)
            time.sleep(0.4)
        raise Broken("Back doesn't get out of here: a sheet or a page is stuck")

    def look_over(self):
        """After every step: the app runs, and its screen has something on it."""
        p = self.phone
        p.sound()

        def right(s):
            if s.front != PKG:
                return False
            if s.has("page-loading"):
                return False
            said = [n for n in s.nodes if "v" in n and (n.text or n.desc)]
            # (An open menu hides the page from the tree, and may have one entry, or two buttons: a window of its own,
            # smaller than the screen. The one to jump in a list has no tags there.)
            page = next((n for n in s.nodes if n.window == s.window), None)
            menu = page is not None and page.right - page.left < p.wide * 0.9 and page.bottom - page.top < p.high * 0.9
            return bool(s.every("menu-")) or len(said) >= (1 if menu else 3)
        if not p.wait(right, 20, idle=100):
            s = p.last
            raise Broken("the screen is empty, still loading or not the app's after 20 s" + (f" (in front: {s.front})" if s.front != PKG else ""))

        def strange(s):
            """Rows with a title nobody gave them, and ticks that aren't as they were set."""
            wrong = []
            for row in s.every("task-"):
                words = row.words()
                task = next((self.tasks[w] for w in words if w in self.tasks), None)
                if task is None and any(re.search(r"\bQu\w+x\b", w) for w in words) and not any(w in self.drafts for w in words):
                    wrong.append(f"a row says {words}")
            card = self.card(s)
            if card is not None and card not in self.tasks:
                wrong.append(f"the open card's title is {card!r}")
            return wrong
        if not p.wait(lambda s: not strange(s), 8):
            raise Broken("; ".join(strange(p.last)))

    def compare(self, seconds=45):
        """What the account's other device has is what was done here."""
        if self.phone.offline:
            return
        end = time.monotonic() + seconds
        while True:
            wrong = self.differs(tasks_there())
            if not wrong:
                self.unchecked = 0
                self.agreed()
                return
            if time.monotonic() > end:
                raise Broken("the core has something else than what was done:\n  " + "\n  ".join(wrong[:12]))
            time.sleep(1)

    def agreed(self):
        """After some time each device knows what was done on the other."""
        if time.monotonic() - self.apart < 20:
            return
        for task in self.tasks.values():
            task.finished, task.here, task.there = task.ticks, 0, 0
        self.strayed_here, self.strayed_there, self.dragged = set(), set(), set()

    def differs(self, there):
        by_id = {id: t["title"] for t in there for id in [*t["formerIds"], t["id"]]}
        lists = {t["title"]: t["list"] for t in there if not self.finished_date(t)}
        seen, wrong, finished = {}, [], {}
        for t in there:
            if self.finished_date(t):
                finished.setdefault(t["title"], []).append(t["start"]["date"])
                continue
            if t["title"] in seen:
                wrong.append(f"{t['title']!r} is there twice")
            seen[t["title"]] = t
        for title in seen.keys() - self.tasks.keys():
            wrong.append(f"{title!r} is there, and nobody made it" + (" (it was deleted, or renamed)" if title in " ".join(self.did) else ""))
        for title, task in self.tasks.items():
            t = seen.get(title)
            if t is None:
                wrong.append(f"{title!r} isn't there")
                continue
            if t["done"] != task.done:
                wrong.append(f"{title!r} is {'done' if t['done'] else 'open'}")
            parent = by_id.get(t["parent"])
            if task.made in self.dragged:
                task.parent = parent
            elif parent != task.parent:
                wrong.append(f"{title!r} is under {parent!r}, not {task.parent!r}")
            # Under another task it's where that is; else where it was moved to.
            if parent is not None:
                task.list = None
                if t["list"] != lists[parent]:
                    wrong.append(f"{title!r} is in {t['list']}, the task it's under in {lists[parent]}")
            elif task.list is None:
                task.list = t["list"]
            elif t["list"] != task.list:
                wrong.append(f"{title!r} is in {t['list']}, not {task.list}")
            if task.start:
                dates = [str(task.start + datetime.timedelta(days=n)) for n in range(task.ticks + 1)]
                if sorted(finished.get(title, [])) != dates[:-1] or not t["repeat"] or t["start"]["date"] != dates[-1]:
                    wrong.append(f"the repeating {title!r} is on {t['start']} with {sorted(finished.get(title, []))} finished, not on {dates[-1]} with {dates[:-1]}")
            # (Twice only what the keyboard made of two words.)
            wrong += [f"{title!r} has {w!r} {t['body'].count(w)} times in its notes, not {task.notes.count(w)}: {t['body']!r}" for w in sorted(set(task.notes)) if t["body"].count(w) != task.notes.count(w)]
            comments = json.dumps(t["comments"])
            wrong += [f"{title!r} has the comment {w!r} {comments.count(w)} times" for w in task.comments if comments.count(w) != 1]
            lines = {line["text"]: line["done"] for line in t["checklist"]}
            if lines != task.lines or len(lines) != len(t["checklist"]):
                wrong.append(f"{title!r} has the checklist {t['checklist']}, not {task.lines}")
        return wrong

    # --- the run

    ACTIONS = [
        ("add", 10), ("open_task", 12), ("work", 10), ("rename", 6), ("write_notes", 6), ("comment", 5), ("subtask", 4), ("checklist", 5), ("tick_line", 4),
        ("tick", 9), ("delete", 2), ("drag", 5), ("search", 3), ("go", 12), ("scroll", 6), ("back", 9), ("anything", 9), ("abandon", 1),
        ("turn", 2), ("theme", 1), ("font", 1), ("network", 2), ("away", 3), ("killed", 3), ("other_device", 7), ("write_together", 4),
        ("move", 7),
    ]

    def step(self):
        self.phone.look()
        for _ in range(60):
            name = self.random.choices([a for a, _ in self.ACTIONS], [w for _, w in self.ACTIONS])[0]
            told = len(self.did)
            try:
                getattr(self, name)()
            except Missed as why:
                if len(self.did) == told:
                    print(f"         ({name}: no {why})", flush=True)
                    self.phone.look()
                    continue
                self.told(f"({name}: no {why})")
            return
        self.go_home()

    def begin(self):
        """The phone as a person takes it up, whatever a run that stopped halfway left: upright, light, with a network, and what the app hadn't sent yet sent."""
        p = self.phone
        p.network(True)
        p.rotate(False)
        self.phone_shell("cmd uimode night no; settings put system font_scale 1.0")
        p.open()
        self.go_home()
        there, still = tasks_there(), 0
        while still < 3:
            time.sleep(2)
            now = tasks_there()
            there, still = now, still + 1 if now == there else 0
        # The draft a new task's card starts with. (On Routines + makes a routine.)
        p.tap("nav-slot-0")
        p.wait(lambda s: s.text("list-title") == "Inbox")
        p.settle()
        self.plus("new-task")
        p.need("new-task-input")
        self.draft = p.wait(lambda s: s.text("new-task-input"), 3) or ""
        self.drafts |= {self.draft} - {""}
        self.go_home()

    def run(self, until, steps):
        n = 0
        self.begin()
        self.there_before()
        self.taken += self.draft
        self.places = {place["name"]: place["id"] for place in json.loads(cli("lists", "--json")) if place["name"] in ("Inbox", "Quiet corner", "Loud corner")}
        # From tomorrow on: each tick is one day further, whatever the time is.
        for name in self.random.sample(sorted(self.places), 2):
            cli("add", self.word(), "--list", self.places[name], "--start", "tomorrow", "--repeat", "daily")
        there = tasks_there()
        titles = {t["id"]: t["title"] for t in there}
        for t in there:
            self.tasks[t["title"]] = task = Task(t["title"], titles.get(t["parent"]))
            task.done = t["done"]
            task.list = None if t["parent"] else t["list"]
            task.start = datetime.date.fromisoformat(t["start"]["date"]) if t["repeat"] else None
            task.lines = {line["text"]: line["done"] for line in t["checklist"]}
        while time.monotonic() < until and n < steps:
            n += 1
            self.step()
            self.unchecked += 1
            self.look_over()
            if n % 12 == 0:
                self.go_home()
            if self.unchecked >= 4:
                self.compare()
            # The network off for a while, never for the rest of the run.
            if self.phone.offline and self.unchecked >= 15:
                self.network()
        if self.phone.offline:
            self.network()
        self.go_home()
        self.look_over()
        self.compare(90)
        return n


def lines(user, until):
    """Adds a line, closes the keyboard and ticks the line, over and over: how often is that tap lost, and when?"""
    p = user.phone
    user.begin()
    tally, n = {}, 0
    while time.monotonic() < until:
        title = f"{user.word()} {user.word()}"
        cli("add", title, "--body", "\n\n".join(user.word() for _ in range(user.random.choice([0, 4, 8]))) or " ")
        user.make(title) if hasattr(user, "make") else user.tasks.__setitem__(title, Task(title))
        user.go_home()
        p.tap("nav-slot-0")
        if not p.wait(lambda s: title in user.rows(s), 60):
            print("no row", title, flush=True)
            continue
        row = user.rows(p.settle())[title]
        p.tap(next(x for x in row.all() if title in (x.text, x.desc)), 0.5, 0.2)
        if not p.wait(lambda s: s.find("card-title")):
            print("no card", title, flush=True)
            continue
        for _ in range(5):
            try:
                user.checklist()
                word = list(user.tasks[title].lines)[-1]
                t0 = time.monotonic()
                p.hide_keyboard()
                p.settle()
                extra = user.random.choice([0, 0, 0, 0.3, 1.5])
                time.sleep(extra)
                find = lambda s: next((b for b in s.every("checklist-check-") if s.text("checklist-text-" + b.tag[16:]) == word), None)
                box = find(p.last)
                if not box or box.bottom - box.top < 100:
                    print("no box", word, flush=True)
                    continue
                x = user.random.choice([0.5, 0.95])
                p.tap(box, x, 0.5)
                t1 = time.monotonic() - t0
            except Missed as why:
                print("missed", why, flush=True)
                break
            n += 1
            ok = bool(p.wait(lambda s: (b := find(s)) is None or "x" in b, 3))
            key = (extra, x)
            tally.setdefault(key, [0, 0])[0 if ok else 1] += 1
            if not ok:
                now = find(p.last)
                print(f"LOST {word} of {title} extra {extra} x {x} after {t1:.2f} s, box {box.left},{box.top}-{box.right},{box.bottom} now {now and now.top}", time.strftime("%H:%M:%S", time.gmtime()), flush=True)
                p.keep(f"lost-{n}")
                p.tap(now)
                print("  again:", bool(p.wait(lambda s: (b := find(s)) is None or "x" in b, 3)), flush=True)
            elif n % 10 == 0:
                print(n, "taps", tally, flush=True)
    print("TALLY", tally, flush=True)
    return n


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--seed", type=int, required=True)
    ask.add_argument("--minutes", type=float, default=30)
    ask.add_argument("--steps", type=int, default=10**9)
    asked = ask.parse_args()
    print(f"the random user's seed: {asked.seed}", flush=True)
    phone = Phone()
    user = User(phone, asked.seed)
    try:
        n = lines(user, time.monotonic() + asked.minutes * 60)
    except Exception as e:
        if not isinstance(e, Broken):
            traceback.print_exc()
        elif phone.trouble and not str(e).startswith("the app crashed"):
            e = Broken(f"{e}\n(and the phone's log:)\n" + "\n".join(phone.trouble[:40]))
        print(f"\nseed {asked.seed}, step {len(user.did)}: {e}\nthe last it did:", *user.did[-15:], sep="\n  ", flush=True)
        phone.keep("broken")
        return 1
    print(f"seed {asked.seed}: {n} steps, {len(user.tasks)} tasks, nothing broken")
    return 0


if __name__ == "__main__":
    sys.exit(main())
