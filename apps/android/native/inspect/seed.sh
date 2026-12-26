# shellcheck shell=bash
# The inspected account's data, written by the CLI as another device of it (inspect.sh sources
# this): every row kind, long titles, German and emoji, two areas, a list long enough to scroll.
# Dates are relative to today, so Today and Upcoming always have something. `Seeded` is added last, at
# the Inbox's top: inspect.sh waits for it.
# INSPECT_TASKS=n: n more tasks (apps/cli/dev/seed.ts), half of them in one list ("Load n"), the rest
# in 39 more, in 12 areas; a quarter have a date around today, a fifth are done.
# Needs lib.sh's `cli`.
# $1 more tasks in $2 lists, a third as many areas (at most 12).
bulk() {
  local areas=$((($2 + 2) / 3))
  SESSION=1 LISTS=$2 AREAS=$((areas < 12 ? areas : 12)) FIRST=0.5 DONE=0.2 \
    "${cli[@]/ensydo.mjs/seed.mjs}" "$host_server" "$email" "$1" "$XDG_CONFIG_HOME/ensydo"
}
# The account of somebody who has used Ensydo for years: 5,000 tasks (one in twenty with long notes) in 60
# lists with sections, in 12 areas, 12 routines with 300 check-ins, 300 files, and two lists another person
# shares with it ("Load 150", "Load 120"): `guest_edits` works on those meanwhile.
heavy() {
  SECTIONS=4 NOTES=0.05 ROUTINES=12 CHECKINS=300 FILES=300 FILE="$SMOKE/../app/screenshots/trash-light.png" bulk 5000 60 || return 1
  (
    # Said at each step: inspect.sh calls this where `set -e` is off.
    guest="guest-$(date +%s)-$RANDOM@example.test"
    as_guest
    mkdir -p "$XDG_CONFIG_HOME"
    ENSYDO_PASSWORD="Guest$RANDOM$RANDOM$RANDOM" "${cli[@]}" signup "$host_server" "$guest" < /dev/null || exit 1
    for n in 150 120; do
      bulk "$n" 1 && "${cli[@]}" share "Load $n" "$email" || exit 1
    done
  ) || return 1
  local invite
  for invite in $("${cli[@]}" invites | awk '/^[^ ]/ { print $1 }'); do "${cli[@]}" accept "$invite" || return 1; done
}
# The person who shares lists with the account: their CLI, in a home of its own (in a subshell).
as_guest() {
  export XDG_CONFIG_HOME="$OUT/cli-home/guest"
  [ -z "${guest_cli[*]:-}" ] || cli=("${guest_cli[@]}")
}
# That person at work in both lists, a change every few seconds, until it's killed.
guest_edits() {
  local n=0
  as_guest
  while :; do
    n=$((n + 1))
    "${cli[@]}" add "Meanwhile $n" --list "Load 150" || true
    "${cli[@]}" add "Also meanwhile $n" --list "Load 120" --start today || true
  done
}
seed() {
  local add=("${cli[@]}" add) i id
  [ "${INSPECT_TASKS:-0}" -eq 0 ] || bulk "$INSPECT_TASKS" 40
  "${cli[@]}" area add "Home"
  "${cli[@]}" area add "Studio Nordlicht"
  "${cli[@]}" list add "Groceries" --area "Home"
  "${cli[@]}" list add "Wohnungsrenovierung und Umzugsvorbereitungen" --area "Home"
  "${cli[@]}" list add "Website relaunch" --area "Studio Nordlicht"
  "${cli[@]}" list add "Empty list" --area "Studio Nordlicht"

  "${add[@]}" "Call the dentist" --start today --priority high
  "${add[@]}" "Water the plants" --start today --repeat "every 3 days"
  "${add[@]}" "Pay the electricity bill" --start yesterday --deadline tomorrow --priority medium
  "${add[@]}" "Team lunch" --start "tomorrow 12:30" --remind 15
  "${add[@]}" "Book the train to Hamburg" --start "in 3 days" --tag travel
  "${add[@]}" "Renew passport" --deadline "in 10 days" --tag travel --tag paperwork
  "${add[@]}" "A title that goes on for so long that it has to wrap onto a second and even a third line on a phone, to see where the row's date, tags and check box end up" --start today --tag paperwork
  "${add[@]}" "Donaudampfschifffahrtsgesellschaftskapitänsmütze abholen" --priority low

  "${add[@]}" "Oat milk" --list "Groceries" --section "Fridge"
  "${add[@]}" "Butter" --list "Groceries" --section "Fridge"
  "${add[@]}" "Bread 🍞" --list "Groceries" --section "Bakery"
  "${add[@]}" "Coffee beans" --list "Groceries"

  "${add[@]}" "Kostenvoranschläge für die Badezimmerfliesen vergleichen" \
    --list "Wohnungsrenovierung und Umzugsvorbereitungen" --section "Badezimmer" --start tomorrow
  "${add[@]}" "Umzugskartons bestellen" \
    --list "Wohnungsrenovierung und Umzugsvorbereitungen" --deadline "in 5 days"

  "${add[@]}" "Write the launch announcement" --list "Website relaunch" --section "Content" \
    --start tomorrow --priority high --tag launch --body "## Draft

Two paragraphs, **plain words**, one picture. See [the brief](https://example.com/brief).

- what changed
- why now
- where to try it

> Keep it short."
  "${add[@]}" "Check the contrast of every button" --list "Website relaunch" --section "Design"
  "${add[@]}" "Pick the header picture" --list "Website relaunch" --section "Design" --priority low
  "${add[@]}" "Set up redirects" --list "Website relaunch" --section "Launch day"
  for i in $(seq 1 14); do
    "${add[@]}" "Page $i: proofread" --list "Website relaunch" --section "Content"
  done

  # The ids as `ls --json` has them: a task's subtasks and comment.
  id=$("${cli[@]}" ls "Website relaunch" --json | python3 "$INSPECT/task-id.py" "Write the launch announcement")
  "${add[@]}" "Ask Mara for the numbers" --list "Website relaunch" --parent "$id"
  "${add[@]}" "Send it to the translators" --list "Website relaunch" --parent "$id"
  "${cli[@]}" comment "$id" "The second paragraph is too long, I'd cut it in half."
  id=$("${cli[@]}" ls "Groceries" --json | python3 "$INSPECT/task-id.py" "Butter")
  "${cli[@]}" "done" "$id"
  "${add[@]}" "Seeded" --top
}
