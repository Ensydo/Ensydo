"""The steps' grammar: splits a step into words, checked, before anything runs.

  words.py <steps file>          checks them all: prints what's wrong, by line, and exits 1
  words.py <steps file> <line>   prints that line's words, each ended by a NUL (none: a comment)
  words.py <steps file> expand   prints them all, with the scripts they include in their places

Words are split as a shell would split them, quotes included, without a shell: nothing is expanded.
"""
import os
import re
import shlex
import sys

STEPS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "steps")

WHERE = r".+"
MS = r"0|[1-9][0-9]{0,5}"
SECONDS = r"[1-9][0-9]{0,2}"
PERCENT = r"0|[1-9][0-9]?|100"
NAME = r"[A-Za-z0-9._-]+"
THEME = r"light|dark"
FONT = r"[0-9](?:\.[0-9]+)?"
LANGUAGE = r"[a-z]{2}"
# What adb's `input text` can type, less what the device's shell would read as its own.
PLAIN = r"[A-Za-z0-9 .,:@/~#!+-]+"
FIELD = r"[A-Za-z0-9 .,:@/+-]*"
# An action's label, or a part of it.
LABEL = r"~?[^~'].*"
CLI = r"add|edit|done|reopen|cancel|rm|comment|list|area|section|ls|show|attach|share|unshare|role|owner|members|invites|accept|sync"

# Each verb's forms: a pattern per word; one in a list may be left out, `...` takes any more words.
VERBS = {
    "tap": [(WHERE, [r"[2-9]"])],
    "aim": [(WHERE,)],
    "reach": [(WHERE,)],
    "hold": [(WHERE, [MS])],
    "finger": [("down", WHERE), ("move", WHERE, [MS]), ("up",)],
    "swipe": [(WHERE, WHERE, [MS])],
    "pinch": [(WHERE, PERCENT, PERCENT, [MS])],
    "actions": [(NAME,)],
    "act": [(LABEL,)],
    "talkback": [(r"on|off|next|previous|up|down|menu|activate",), ("find|to", WHERE)],
    "tasks": [(NAME,)],
    "back-start": [([r"left|right"], [PERCENT])],
    "back-end": [([r"release|cancel"],)],
    "back": [([WHERE],)],
    "hidden": [(WHERE,)],
    "key": [(r"[A-Z0-9_]+(\+[A-Z0-9_]+)*",)],
    "type": [(PLAIN,)],
    "fill": [(NAME, FIELD)],
    "see": [(WHERE, [SECONDS])],
    "wait": [(MS,)],
    "shot": [(NAME,)],
    "record": [("start", NAME), ("stop",)],
    "frames": [("start", NAME), ("stop",)],
    "profile": [("start", NAME), ("stop",)],
    "starts": [(NAME, [r"[1-9]|1[0-9]"])],
    "seed": [(r"[1-9][0-9]{0,4}", [r"[1-9][0-9]{0,2}"]), ("heavy",)],
    "memory": [(NAME,)],
    "theme": [(THEME,)],
    "font": [(FONT,)],
    "language": [(LANGUAGE,)],
    "screen": [(r"phone|[1-9][0-9]{2,3}x[1-9][0-9]{2,3}",)],
    "turn": [(r"side|upright",)],
    "keys": [(r"none",)],
    "app": [(r"start|stop|kill|home|leave|compile",)],
    "other": [(CLI, ...)],
    "guest": [(CLI, ...), (r"busy|idle|released",)],
    "offline": [(r"on|off",)],
    "files": [()],
    "model": [(r"on|slow|fail",)],
    "outside": [(r"new|speak|inbox|today|text|share|tile|panel|shortcuts|widgets|killed|reboot|lock|unlock|pin|no-pin|enroll|finger|wrong-finger|notices",)],
    "account": [(r"invited|guest|new",), ("demo", r"en|de")],
}


def fits(form, words):
    if ... in form:
        form = form[: form.index(...)]
        words = words[: len(form)]
    least = sum(not isinstance(p, list) for p in form)
    return least <= len(words) <= len(form) and all(
        re.fullmatch(p[0] if isinstance(p, list) else p, w) for p, w in zip(form, words)
    )


def words_of(line):
    """The step's words; raises ValueError with what's wrong."""
    try:
        words = shlex.split(line, comments=True)
    except ValueError as e:
        raise ValueError(f"can't read it ({e}); a word with an apostrophe goes in double quotes")
    if not words:
        return []
    forms = VERBS.get(words[0])
    if forms is None:
        raise ValueError(f"no such step: {words[0]} (inspect/README.md lists them)")
    if not any(fits(f, words[1:]) for f in forms):
        raise ValueError(f"{words[0]} doesn't take these words (inspect/README.md); a target with spaces goes in quotes")
    return words


def expand(lines):
    """The steps with `include <script> <word>` replaced by that file's, their {} standing for the word."""
    for line in lines:
        found = re.fullmatch(r"include ([a-z0-9-]+) ([A-Za-z0-9]+)", line)
        if not found:
            yield line
            continue
        with open(os.path.join(STEPS, found[1] + ".steps"), encoding="utf-8") as f:
            yield from f.read().replace("{}", found[2]).splitlines()


def main(path, number=None):
    with open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    if number == "expand":
        try:
            print("\n".join(expand(lines)))
        except FileNotFoundError as e:
            print(f"no {e.filename} to include")
            return 1
        return 0
    if number is not None:
        sys.stdout.write("".join(w + "\0" for w in words_of(lines[int(number) - 1])))
        return 0
    bad = 0
    for n, line in enumerate(lines, 1):
        try:
            words_of(line)
        except ValueError as e:
            bad += 1
            print(f"step {n}: {line}\n  {e}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
