"""A random user of the real app on the emulator: seeded actions a person can do, and after each the checks that must
always hold (README.md here). run.sh starts it.

    user.py --seed <n> --minutes <n> [--steps <n>]

It keeps what it did in a model (each task's title, tick, notes, comments, checklist and parent) and compares that
with the account's other device, the CLI: what the app's core holds, once synced."""

import argparse
import copy
import json
import random
import re
import sys
import time
import traceback

from phone import BACK, ENTER, MOVE_END, PKG, Broken, Missed, Phone, shell, tasks_there

# What a person taps only to leave the test: signing out, deleting everything, other apps, locks. And what makes
# tasks by itself (start-go: the tour's example list).
NEVER = re.compile(r"logout|log-out|delete-account|account-delete|signin|sign-out|passkey|two-step|app-lock|unlock|server|local-delete|export|backup|open-with|"
                   r"recovery|device-link|agent|feedback|import|offer|usage|plan-|language|leave|share|invite|group|reset|dev-|attach|viewer|privacy|about|email|password|start-go")


class Task:
    def __init__(self, title, parent=None):
        self.title, self.parent = title, parent
        self.done = False
        self.notes, self.comments, self.lines = [], [], {}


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

    def new_card(self, s=None):
        return (s or self.phone.last).has("new-task-input")

    def rows(self, s=None):
        """The task rows a finger can reach, by title: under a card, a sheet or the bar there are none."""
        s = s or self.phone.last
        if s.has("card-surface", "browse-sheet", "search-input") or s.keyboard:
            return {}
        bar = s.find("new-task") or s.find("nav-browse")
        bottom = bar.top if bar else self.phone.high
        found = {}
        for row in s.every("task-"):
            if row.window != s.window or row.middle[1] > bottom - 10 or row.top < self.phone.high * 0.12:
                continue
            title = next((t for t in self.tasks if t in row.words()), None)
            if title and s.find("check-" + row.tag[5:]):
                found[title] = row
        return found

    # --- what a person does; each raises Missed when the screen has nothing for it

    def left_there(self):
        """What was typed for a new task and left is on the next one's card, and nothing else: the next words go after it."""
        if not self.phone.wait(lambda s: s.text("new-task-input") == self.draft):
            raise Broken(f"a new task's card opened with {self.phone.last.text('new-task-input')!r}, left there was {self.draft!r}")
        return self.draft

    def add(self):
        p = self.phone
        p.tap(p.need("new-task", 1))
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
            self.tasks[title] = Task(title)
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

    def abandon(self):
        """A new task typed and left: it's kept as a draft, never added by itself."""
        p = self.phone
        p.tap(p.need("new-task", 1))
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

    def open_task(self):
        # (A row still on its way to its place isn't where it was seen.)
        rows = self.rows(self.phone.settle())
        if not rows:
            raise Missed("a row")
        title = self.random.choice(sorted(rows))
        self.told("open", title)
        self.phone.tap(rows[title], 0.5, 0.35)
        if not self.phone.wait(lambda s: s.find("card-title")):
            raise Broken(f"tapped {title!r}: its card never opened")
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
        self.opened()
        for name in self.random.sample(["rename", "write_notes", "comment", "comment", "subtask", "checklist", "tick_line"], self.random.choice([2, 3, 4])):
            told = len(self.did)
            try:
                getattr(self, name)()
            except Missed as why:
                print(f"         ({name}: no {why})", flush=True) if len(self.did) == told else self.told(f"({name}: no {why})")
            self.phone.look()
            self.phone.sound()

    def opened(self):
        title = self.card()
        if title is None or title not in self.tasks:
            raise Missed("an open task")
        return self.tasks[title]

    def into(self, field, words):
        """Types into a field of the card that's open and says what it has then."""
        p = self.phone
        p.tap(field)
        if not p.wait(lambda s: s.focused and s.keyboard, 6):
            raise Missed("the field didn't take the focus")
        p.key(MOVE_END)
        had = p.look().focused.text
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
        self.tasks[now] = self.tasks.pop(had)
        for other in self.tasks.values():
            if other.parent == had:
                other.parent = now
        task.title = now
        self.before = None

    def write_notes(self):
        task = self.opened()
        s = self.phone.last
        field = s.find("notes-row-0") or s.find("note-placeholder") or s.find("notes-editor") or s.find("notes-view")
        if field is None:
            raise Missed("the notes")
        word = self.word()
        self.into(field, word)
        self.told("write in the notes of", task.title, word)
        task.notes.append(word)
        self.before = None

    def comment(self):
        task = self.opened()
        word = self.word()
        self.into(self.phone.need("comment-field", 1), word)
        self.told("comment on", task.title, word)
        self.phone.tap("comment-send")
        task.comments.append(word)
        self.before = None

    def subtask(self):
        task = self.opened()
        p = self.phone
        p.hide_keyboard()
        if not p.look().has("subtask-add"):
            p.tap(p.need("detail-more", 1))
            p.tap("menu-subtask")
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
        lines = [n for n in self.phone.look().every("checklist-check-") if n.window == self.phone.last.window]
        for check in self.random.sample(lines, len(lines)):
            text = self.phone.last.text("checklist-text-" + check.tag[len("checklist-check-"):])
            if text in task.lines:
                self.told("tick the line", text, "of", task.title)
                self.phone.tap(check)
                task.lines[text] = not task.lines[text]
                self.before = None
                return
        raise Missed("a checklist line")

    def tick(self):
        rows = self.rows(self.phone.settle())
        # Ticking one with subtasks or an open checklist may ask first: not this user's business.
        parents = {t.parent for t in self.tasks.values()}
        free = [t for t in sorted(rows) if t not in parents]
        if not free:
            raise Missed("a row to tick")
        title = self.random.choice(free)
        self.told("untick" if self.tasks[title].done else "tick", title)
        before = copy.deepcopy(self.tasks)
        self.phone.tap("check-" + rows[title].tag[5:])
        self.tasks[title].done = not self.tasks[title].done
        self.before = before
        if self.random.random() < 0.35:
            self.undo()

    def delete(self):
        task = self.opened()
        p = self.phone
        p.hide_keyboard()
        p.tap(p.need("detail-more", 1))
        p.tap("menu-delete")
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
        button = self.phone.wait(lambda s: s.find("undo-toast-undo"), 3)
        if not button:
            raise Missed("the undo")
        self.told("undo")
        self.phone.tap(button)
        self.tasks, self.before = self.before, None

    def drag(self):
        rows = self.rows()
        if len(rows) < 2:
            raise Missed("two rows")
        what, where = self.random.sample(sorted(rows), 2)
        a, b = rows[what].middle, rows[where].middle
        self.told("drag", what, "to", where)
        self.phone.drag(a, (a[0], (a[1] + b[1]) / 2), b, (b[0], b[1] + self.random.choice([-8, 8])), held=700, ms=900)
        self.before = None
        # Where it's let go may make it a subtask: that's read from the core, the rest must stay as it was.
        self.moved = True

    def search(self):
        p = self.phone
        if not p.last.has("search-input"):
            p.hide_keyboard()
            p.tap(p.last.find("nav-search") or p.need("page-search", 1))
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
        # Back on the first page leaves the app: it comes back as a person does it.
        p = self.phone
        if p.look().front != PKG and not p.wait(lambda s: s.front == PKG, 1.5):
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
        self.told("the network is back" if self.phone.offline else "no network")
        self.phone.network(self.phone.offline)

    def away(self):
        self.told("leave the app and come back")

        def do():
            self.phone.leave()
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
        was = self.phone.look()
        page, card, typed = was.text("list-title"), self.card(was), was.focused.text if was.focused else None
        do()

        def same(s):
            return (page is None or s.text("list-title") == page or s.has("card-surface", "browse-sheet")) and self.card(s) == card and (
                not typed or any(typed == n.text for n in s.nodes))
        if not self.phone.wait(same, 25):
            now = self.phone.last
            raise Broken(f"after {what}: the page was {page!r}, the card {card!r}, typed {typed!r}; "
                         f"now the page is {now.text('list-title')!r}, the card {self.card(now)!r}")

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
            # (An open menu hides the page from the tree, and may have one entry, or two buttons.)
            return bool(s.every("menu-") or s.has("jump-menu")) or len([n for n in s.nodes if "v" in n and (n.text or n.desc)]) >= 3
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
                self.unchecked, self.moved = 0, False
                return
            if time.monotonic() > end:
                raise Broken("the core has something else than what was done:\n  " + "\n  ".join(wrong[:12]))
            time.sleep(1)

    moved = False

    def differs(self, there):
        by_id = {t["id"]: t["title"] for t in there}
        seen, wrong = {}, []
        for t in there:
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
            if self.moved:
                task.parent = parent
            elif parent != task.parent:
                wrong.append(f"{title!r} is under {parent!r}, not {task.parent!r}")
            wrong += [f"{title!r} hasn't got {w!r} in its notes: {t['body']!r}" for w in task.notes if w not in t["body"]]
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
        ("turn", 2), ("theme", 1), ("font", 1), ("network", 2), ("away", 3), ("killed", 3),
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
        p.tap("new-task")
        p.need("new-task-input")
        self.draft = p.wait(lambda s: s.text("new-task-input"), 3) or ""
        self.drafts |= {self.draft} - {""}
        self.go_home()

    def run(self, until, steps):
        n = 0
        self.begin()
        there = self.there_before()
        self.taken += self.draft
        titles = {t["id"]: t["title"] for t in there}
        for t in there:
            self.tasks[t["title"]] = task = Task(t["title"], titles.get(t["parent"]))
            task.done = t["done"]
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
        n = user.run(time.monotonic() + asked.minutes * 60, asked.steps)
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
