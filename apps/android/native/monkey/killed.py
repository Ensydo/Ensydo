"""Android ends the app's process whenever it's in the background, and a battery runs out with it in front. Each
case here types or changes something in the real app, ends the process right after, opens the app again and looks
for it: the page, the open task, the typed text, the changes the server hasn't got. run.sh starts it.

    killed.py [<case> ...]

Every case runs, also after one that failed; the exit code says whether all passed."""

import subprocess
import sys
import tempfile
import time
import traceback

from phone import ENTER, MOVE_END, PKG, Broken, Missed, Phone, adb, shell, tasks_there
from user import Task, User


class Cases(User):
    def __init__(self, phone):
        super().__init__(phone, 1)
        for t in self.there_before():
            self.make(t["title"])

    def make(self, title):
        self.tasks[title] = Task(title)

    # --- how it ends

    def ended(self, pause=0):
        """Home the moment the last key is typed (or [pause] s later), and Android ends the app."""
        time.sleep(pause)
        self.phone.leave()
        time.sleep(0.8)
        self.phone.end()
        self.phone.open()

    def died(self):
        """The process gone with the app in front, a second after the last key."""
        time.sleep(1)
        self.phone.pid = None
        self.phone.die()
        time.sleep(1)
        # A person opens it from the launcher; Android may have done so itself.
        self.phone.to_launcher()
        self.phone.open()

    def again(self, end, title):
        """Ends the app; the open task is there again. With the app in front no state was kept: it's opened from its row."""
        end()
        if end == self.died:
            self.tap_row(title)

    def there(self, what, wanted, seconds=20):
        found = self.phone.wait(wanted, seconds)
        if not found:
            raise Broken(f"{what} is gone")
        self.phone.sound()
        return found

    def core_has(self, what, wanted):
        end = time.monotonic() + 40
        while not any(wanted(t) for t in tasks_there()):
            if time.monotonic() > end:
                raise Broken(f"the core never had {what}")
            time.sleep(1)

    # --- where it types

    def tap_plus(self):
        self.pluses += 1
        self.phone.tap("new-task")

    def hint_over(self):
        """Once, after its third tap, + shows that it can be dragged (0.7 s after the page is calm, for 2 s): the rows
        part for it, and a tap on one that moved only ends it."""
        if self.pluses >= 3:
            self.pluses = float("-inf")
            time.sleep(4)

    def new_task_here(self):
        title = f"{self.word()} {self.word()}"
        self.go_home()
        self.tap_plus()
        self.phone.need("new-task-input")
        self.phone.type(title)
        self.phone.tap("new-task-save")
        self.phone.wait(lambda s: not self.new_card(s))
        self.make(title)
        self.hint_over()
        return title

    def in_task(self):
        """A new task's card, open."""
        title = self.new_task_here()
        self.tap_row(title)
        return title

    def tap_row(self, title):
        self.hint_over()
        self.phone.tap(self.row(title), 0.5, 0.35)
        self.phone.need("card-title")

    def row(self, title):
        """Its row, standing still where a finger reaches it: new ones go to the end, further down than the screen."""
        def here(s):
            return next((r for t, r in self.rows(s).items() if t.startswith(title)), None)

        p = self.phone
        p.wait(lambda s: self.rows(s), 20)
        for up in (True, False):
            if not up:
                p.keep(f"list-end-{title.split()[0]}")
                p.keep(f"list-end-{title.split()[0]}-later")
            for _ in range(12):
                was = p.settle()
                if row := here(was):
                    return row
                a, b = p.high * 0.7, p.high * 0.4
                p.drag((p.wide / 2, a if up else b), (p.wide / 2, b if up else a), ms=400)
                if [(n.tag, n.top) for n in p.settle().every("task-")] == [(n.tag, n.top) for n in was.every("task-")]:
                    break
        raise Missed(f"{title}'s row")

    def typed(self, field, words):
        """Without waiting for anything after the last key."""
        p = self.phone
        p.tap(field)
        if not p.wait(lambda s: s.focused and s.keyboard):
            raise Missed("the focus")
        p.key(MOVE_END)
        p.type(words)

    # --- the cases

    def title(self, end):
        old, word = self.in_task(), self.word()
        self.typed("card-title", " " + word)
        self.tasks[f"{old} {word}"] = Task(f"{old} {word}")
        self.again(end, old)
        self.there("the open task with the word typed in its title", lambda s: word in (s.text("card-title") or ""))
        self.core_has("the word typed in the title", lambda t: t["title"] == f"{old} {word}")

    def notes(self, end):
        title, word = self.in_task(), self.word()
        s = self.phone.last
        self.typed(s.find("notes-row-0") or s.find("note-placeholder") or s.find("notes-editor") or "notes-view", word)
        self.again(end, title)
        self.there("the open task with its notes", lambda s: s.text("card-title") == title and s.shows(word))
        self.core_has("the notes", lambda t: t["title"] == title and word in t["body"])

    def comment(self, end):
        title, word = self.in_task(), self.word()
        self.typed("comment-field", word)
        self.again(end, title)
        self.there("the comment being typed", lambda s: s.text("card-title") == title and s.shows(word))

    def new_task(self, end):
        word = self.word()
        self.go_home()
        self.tap_plus()
        self.phone.need("new-task-input")
        self.phone.type(word)
        end()
        # The card itself; with the app in front it's the draft the next new task starts from.
        if end == self.died:
            self.tap_plus()
        self.there("the new task being typed", lambda s: word in (s.text("new-task-input") or ""))
        # Added, so that it isn't the next case's draft.
        self.phone.tap("new-task-save")
        self.phone.wait(lambda s: not self.new_card(s))
        self.make(word)
        self.core_has("the new task", lambda t: t["title"] == word)

    def checklist_line(self, end):
        title, word = self.in_task(), self.word()
        self.phone.edit("card-title")
        self.phone.tap("checklist-toggle")
        self.typed("checklist-add", word)
        self.again(end, title)
        self.there("the checklist line being typed", lambda s: s.text("card-title") == title and s.shows(word))

    def checklist_edit(self, end):
        title, line, word = self.in_task(), self.word(), self.word()
        self.phone.edit("card-title")
        self.phone.tap("checklist-toggle")
        self.typed("checklist-add", line)
        self.phone.key(ENTER)
        text = self.phone.wait(lambda s: next((n for n in s.every("checklist-text-") if line in n.words()), None))
        self.typed(text, " " + word)
        self.again(end, title)
        self.there("the change to a checklist line", lambda s: s.text("card-title") == title and s.shows(word))
        self.core_has("the change to a checklist line", lambda t: any(word in c["text"] for c in t["checklist"]))

    def subtask_line(self, end):
        title, word = self.in_task(), self.word()
        self.phone.hide_keyboard()
        self.phone.tap("detail-more")
        self.phone.tap("menu-subtask")
        # (The field takes the focus by itself.)
        self.phone.need("subtask-add")
        self.phone.keyboard_up()
        self.typed("subtask-add", word)
        self.again(end, title)
        self.there("the subtask being typed", lambda s: s.text("card-title") == title and s.shows(word))

    def search_words(self, end):
        self.go_home()
        self.phone.tap("page-search")
        word = self.word()
        # It has the focus as it opens. A tap while the keyboard still pushes it up would land beside it and close it.
        self.phone.need("search-input")
        self.phone.keyboard_up()
        self.phone.type(word)
        end()
        self.there("the search", lambda s: s.text("search-input") == word)

    def list_page(self, end):
        self.go_home()
        self.phone.tap("nav-browse")
        place = self.phone.wait(lambda s: next(iter(s.every("list:")), None))
        self.phone.tap(place)
        time.sleep(1)
        name = self.phone.look().text("list-title")
        end()
        self.there(f"the page {name!r}", lambda s: s.text("list-title") == name and self.rows(s))

    def unsent(self, end):
        """What was done without a network is there after the app ended, and reaches the server later."""
        self.phone.network(False)
        try:
            made = self.new_task_here()
            self.phone.tap("check-" + self.row(made).tag[5:])
            end()
            time.sleep(3)
            self.phone.sound()
        finally:
            self.phone.network(True)
        self.core_has("the task made and ticked without a network", lambda t: t["title"] == made and t["done"])

    def file_on_phone(self):
        """A file of the person's own in Downloads, as a browser leaves it there."""
        name = f"{self.word()}.txt"
        with tempfile.TemporaryDirectory() as d:
            with open(f"{d}/{name}", "w", encoding="utf-8") as f:
                f.write(f"{name}\n" * 200_000)
            adb("push", f"{d}/{name}", f"/sdcard/Download/{name}", check=True)
        shell("content call --uri content://media --method scan_volume --arg external_primary")
        return name

    def pick(self, name, *way):
        """The buttons of [way] to the attach menu, its Files, and [name] in the phone's own Files."""
        p = self.phone
        p.hide_keyboard()
        for button in (*way, "menu-attach-files"):
            p.tap(button)
            p.settle()
        if not p.wait(lambda s: s.front != PKG and s.nodes, 15):
            raise Missed("the phone's Files")
        for place in (None, "Downloads"):
            if place:
                p.tap(p.wait(lambda s: next((n for n in s.nodes if n.desc == "Show roots" and "v" in n), None)) or "roots")
                p.tap(p.wait(lambda s: next((n for n in s.nodes if n.text == place and "v" in n), None)) or place)
            row = p.wait(lambda s: next((n for n in s.nodes if n.text == name and "v" in n), None), 8)
            if row:
                p.settle()
                p.tap(row)
                if p.wait(lambda s: s.front == PKG, 10):
                    return
                raise Missed("the way back from the phone's Files")
        raise Missed(f"{name} in the phone's Files")

    def offered(self, name):
        """[name] is on the open task's card, waiting to be sent; it's sent, and the account has it."""
        self.there("the file whose upload the end cut off", lambda s: s.has("attachment-kept") and s.shows(name))
        self.phone.tap("attachment-retry")
        self.core_has("the file", lambda t: any(a["name"] == name for a in t["attachments"]))
        self.there("the file on its task", lambda s: s.shows(name) and not s.has("attachment-kept"))

    def picked_file(self, end):
        """A file from the phone, attached to a task, whose upload the app's end cuts off."""
        name, title = self.file_on_phone(), self.in_task()
        self.phone.stuck_server()
        try:
            self.pick(name, "detail-more", "menu-attach")
            if not self.phone.wait(lambda s: s.has("attachment-uploading"), 10):
                raise Missed("the upload")
            self.again(end, title)
        finally:
            self.phone.network(True)
        self.offered(name)

    def picked_for_comment(self, end):
        """A file from the phone waiting in a comment that isn't sent yet."""
        name, title = self.file_on_phone(), self.in_task()
        self.phone.edit("comment-field")
        self.pick(name, "comment-attach")
        self.there("the file picked for the comment", lambda s: s.has("comment-file") and s.shows(name))
        self.again(end, title)
        self.there("the file picked for the comment", lambda s: s.has("comment-file") and s.shows(name))
        self.phone.tap("comment-send")
        self.core_has("the comment's file", lambda t: any(a["name"] == name for c in t["comments"] for a in c["attachments"]))


# The app in front when its process goes: only what's written as it's typed can be there, not the saved state.
CASES = {name: ("ended",) for name in ("search_words", "list_page")}
CASES |= {name: ("ended", "died") for name in ("title", "notes", "comment", "new_task", "checklist_line", "checklist_edit", "subtask_line", "unsent", "picked_file", "picked_for_comment")}


def main():
    phone = Phone()
    phone.open()
    cases = Cases(phone)
    wanted, broken, n = sys.argv[1:], [], 0
    for name, ends in CASES.items():
        for end in ends:
            case = f"{name}-{end}"
            if wanted and name not in wanted and case not in wanted:
                continue
            n += 1
            start = time.monotonic()
            try:
                getattr(cases, name)(getattr(cases, end))
                print(f"ok      {case} ({time.monotonic() - start:.0f} s)", flush=True)
            except (Broken, Missed, RuntimeError, OSError, AttributeError, subprocess.TimeoutExpired) as e:
                why = str(e) if isinstance(e, Broken) else traceback.format_exc()
                print(f"BROKEN  {case}: {why}", flush=True)
                broken.append(case)
                phone.keep(f"killed-{case}")
                # From a fresh start, so that one doesn't break the next.
                phone.trouble.clear()
                shell(f"am force-stop {PKG}")
                phone.open()
    print(f"killed at any moment: {n - len(broken)} of {n} passed" + (f"; broken: {', '.join(broken)}" if broken else ""))
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main())
