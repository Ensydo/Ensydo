# Sourced by dev/dev-check.sh. is_whole_suite <specs> <repeat> [playwright's extra docker args…]:
# whether an e2e run is the WHOLE suite the way e2e-main runs it (52ycVFh9): no spec list, no
# repeat-each, and the service worker not blocked (the landing check blocks it, e2e-main keeps it
# on: such a pass must not stand in for main's own run).
is_whole_suite() {
  local specs=$1 repeat=$2
  shift 2
  [ -z "$specs" ] && [ "$repeat" = 1 ] || return 1
  case " $* " in *E2E_SERVICE_WORKERS=block*) return 1 ;; esac
  return 0
}
