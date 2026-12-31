"""What a failed test's app drew again around its last touches (Ensydo/RedrawLog.swift), into the job's
log. Who did it is in the file saved beside the video. Only named: the test stays red."""

import json
import sys


def tell(touches, drawn):
    """Both by the device's clock."""
    for touch in touches[-3:]:
        down = touch["down"]
        over = max(touch.get(what) or down for what in ("up", "lifted", "carried"))
        near = [one for one in drawn if down - 1 <= one["at"] <= over + 1]
        if not near:
            yield "around this touch: nothing drawn again"
        # The first ones and the last: a busy page draws on and on.
        for one in near if len(near) <= 12 else near[:8] + near[-4:]:
            often = f" ({one['times']} times)" if one["times"] > 1 else ""
            yield f"{one['at'] - down:+.2f} s from when it went down: {one['what']}{often}"


if __name__ == "__main__":
    name = sys.argv[1]
    logs = sys.argv[2:] or ["/tmp/ensydo-touches.json", "/tmp/ensydo-redraws.json"]
    try:
        touches, drawn = (json.load(open(log)) for log in logs)
    except (OSError, ValueError):
        print(f" | redraw: {name}: the app kept no log")
        sys.exit()
    for line in tell(touches, drawn):
        print(f" | redraw: {name}: {line}")
