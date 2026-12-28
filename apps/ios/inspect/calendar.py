"""A calendar with this week's events for the screens that show them (shared.txt), written to the
path given. The times are the phone's own, whatever its zone is.

    python3 apps/ios/inspect/calendar.py <file.ics>
"""

import sys
from datetime import date, timedelta

today = date.today()


def day(n: int) -> str:
    return (today + timedelta(days=n)).strftime("%Y%m%d")


def event(uid: str, title: str, *lines: str) -> list[str]:
    return [
        "BEGIN:VEVENT",
        f"UID:{uid}@example.test",
        f"DTSTAMP:{day(0)}T000000Z",
        f"SUMMARY:{title}",
        *lines,
        "END:VEVENT",
    ]


def timed(n: int, start: str, end: str) -> tuple[str, str]:
    return f"DTSTART:{day(n)}T{start}00", f"DTEND:{day(n)}T{end}00"


lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ensydo//inspect//EN",
    "X-WR-CALNAME:Team",
    *event(
        "kitchen",
        "Kitchen plans",
        *timed(0, "2200", "2300"),
        "LOCATION:Gendarmenmarkt\\, Berlin",
        "URL:https://example.test/kitchen",
        "DESCRIPTION:We go through the drawings: https://example.test/drawings\\n\\n"
        "Join: https://meet.google.com/abc-defg-hij",
        "ORGANIZER;CN=Mara Lind:mailto:mara@example.test",
        "ATTENDEE;CN=Mara Lind;PARTSTAT=ACCEPTED:mailto:mara@example.test",
        "ATTENDEE;CN=Ben Okafor;PARTSTAT=TENTATIVE:mailto:ben@example.test",
        "ATTENDEE;CN=Jo Park;PARTSTAT=ACCEPTED:mailto:jo@example.test",
        "ATTACH;FMTTYPE=application/pdf;FILENAME=Plan.pdf:https://example.test/plan.pdf",
    ),
    *event(
        "fair", "Design fair", f"DTSTART;VALUE=DATE:{day(0)}", f"DTEND;VALUE=DATE:{day(3)}"
    ),
    *event("lunch", "Lunch with Jo", *timed(1, "1230", "1330"), "STATUS:TENTATIVE"),
    *event("review", "Review", *timed(2, "1500", "1545")),
    "END:VCALENDAR",
]
with open(sys.argv[1], "w", encoding="utf-8", newline="") as file:
    file.write("\r\n".join(lines) + "\r\n")
