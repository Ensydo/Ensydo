"""Prints the visible texts and testTags of a UI Automator dump (argv[1]), one per line: what the
screen showed when a smoke step failed, for the job's log."""
import html
import re
import sys

xml = open(sys.argv[1], encoding="utf-8").read()
for m in re.finditer(r"<node [^>]*>", xml):
    attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    shown = [v for v in (attrs.get("text"), attrs.get("content-desc")) if v]
    tag = attrs.get("resource-id", "")
    if shown or tag.startswith(("signin-", "signup-", "reset-", "forgot-", "task-")):
        print("  " + html.unescape(" | ".join(shown + ([f"#{tag}"] if tag else []))))
