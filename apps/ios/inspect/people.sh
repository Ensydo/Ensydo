# shellcheck shell=bash
# Other people, for the screens they show up on (shared.txt): Mara and the inspected account share
# Groceries, both write on a task of it, she ticks something off, has the account look at a list of
# her own (TZUZD20X) and invites it to another; Ben, who is to look only, hasn't answered yet. After screens.txt's pictures: Android's have none of it.
# inspect.sh sources this. Needs its `cli`, `url` and `email`, `out`, `server` and INSPECT.
mara=mara@example.test
ben=ben@example.test

# as <name> <arguments>: that person's CLI, with a home of its own.
as() {
  local home=$server/cli-$1
  shift
  mkdir -p "$home"
  XDG_CONFIG_HOME=$home "${cli[@]}" "$@"
}
# task <title>: its id, from `ls --json` on stdin.
task() { python3 "$INSPECT/task-id.py" "$1"; }

people() {
  local id files=$server/files-to-attach
  ENSYDO_PASSWORD="Mara$RANDOM$RANDOM$RANDOM" as mara signup "$url" "$mara" </dev/null >/dev/null || return 1
  ENSYDO_PASSWORD="Ben$RANDOM$RANDOM$RANDOM" as ben signup "$url" "$ben" </dev/null >/dev/null || return 1

  mkdir -p "$files"
  python3 "$root/apps/ios/inspect/picture.py" "$files/The lake.png" 0.05 || return 1
  python3 "$root/apps/ios/inspect/picture.py" "$files/The other shore.png" 0.3 || return 1
  cp "$root/apps/android/native/smoke/words/scan.pdf" "$files/Recipe.pdf"
  printf 'Flour\nEggs\nPlums\n' >"$files/shopping.txt"

  "${cli[@]}" add "Bake the plum cake" --list "Groceries" --start today || return 1
  id=$("${cli[@]}" ls "Groceries" --json | task "Bake the plum cake") || return 1
  "${cli[@]}" attach "$id" "$files/The other shore.png" "$files/Recipe.pdf" "$files/shopping.txt" || return 1
  "${cli[@]}" comment "$id" "Who has the big tin?" || return 1
  "${cli[@]}" share "Groceries" "$mara" || return 1
  "${cli[@]}" share "Groceries" "$ben" --look || return 1

  as mara accept "$(as mara invites | awk '/^[^ ]/ { print $1; exit }')" || return 1
  as mara comment "$id" "I do! I'll bring it on **Saturday**, on the way from here:" --attach "$files/The lake.png" || return 1
  id=$(as mara ls "Groceries" --json | task "Coffee beans") || return 1
  as mara "done" "$id" || return 1
  as mara add "Whipped cream" --list "Groceries" --section "Fridge" --assign me || return 1
  # Rows with a face: hers and the account's.
  id=$(as mara ls "Groceries" --json | task "Bake the plum cake") || return 1
  as mara edit "$id" --assign "$email" || return 1
  as mara list add "Garden plans" || return 1
  as mara add "Sow the carrots" --list "Garden plans" --start today || return 1
  as mara add "Prune the apple tree" --list "Garden plans" || return 1
  as mara share "Garden plans" "$email" --look || return 1
  "${cli[@]}" accept "$("${cli[@]}" invites | awk '/^[^ ]/ { print $1; exit }')" || return 1
  as mara list add "Summer at the lake" || return 1
  as mara add "Book the cabin" --list "Summer at the lake" --start "in 5 days" || return 1
  as mara share "Summer at the lake" "$email" || return 1
}
