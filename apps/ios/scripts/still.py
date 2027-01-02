"""What a failed test's app stood still at during its last touches (Ensydo/StillLog.swift), into the
job's log. All the stacks are in the file saved beside the video. Only named: the test stays red."""

import json
import sys
from collections import Counter


def at_what(looks):
    """What at least half of the looks share, the innermost first."""
    seen = Counter(name for look in looks for name in set(look["stack"]))
    longest = max((look["stack"] for look in looks), key=len, default=[])
    shared = dict.fromkeys(name for name in longest if seen[name] * 2 >= len(looks))
    return [name[:120] for name in shared if not name.startswith("AttributeGraph ")][:6]


def unseen(stills, down):
    """How long a standstill around `down` can have been without being in the log any more: it keeps
    the ten longest and the last thirty others (StillLog.swift). None when nothing was dropped."""
    if len(stills) < 40:
        return None
    longest = sorted(stills, key=lambda one: one["from"] - one["to"])[:10]
    others = [one for one in stills if one not in longest]
    if others and down < others[0]["from"]:
        return longest[-1]["to"] - longest[-1]["from"]
    return None


def tell(touches, stills):
    """Both by the device's clock."""
    for touch in touches[-3:]:
        down = touch["down"]
        over = max(touch.get(what) or down for what in ("up", "lifted", "carried"))
        near = [one for one in stills if one["to"] > down and one["from"] < over + 1]
        shorter = unseen(stills, down)
        if shorter is not None:
            yield f"around this touch: standstills under {shorter:.2f} s aren't in the log any more"
        elif not near:
            yield "around this touch: the app never stood still"
        for one in near[:8]:
            yield (
                f"from {one['from'] - down:+.2f} to {one['to'] - down:+.2f} s after it went down,"
                f" {one['computed']:.2f} s of it computing, at:"
            )
            for name in at_what(one["looks"]):
                yield f"  {name}"


if __name__ == "__main__":
    name = sys.argv[1]
    logs = sys.argv[2:] or ["/tmp/ensydo-touches.json", "/tmp/ensydo-still.json"]
    try:
        touches, stills = (json.load(open(log)) for log in logs)
    except (OSError, ValueError):
        # It's only written once the app has stood still.
        print(f" | still: {name}: no standstill noted")
        sys.exit()
    for line in tell(touches, stills):
        print(f" | still: {name}: {line}")
