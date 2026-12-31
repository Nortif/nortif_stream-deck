#!/bin/bash
# Takes the guide's raw pictures in the test machine (see vm.sh for its environment), on the fake Nortif Control.
# The machine must hold a Stream Deck profile signed in with the fake's test token; guest/profile.ps1 lays out its keys.
#
#   capture.sh LANG...     languages en de es fr ja (Italian and Portuguese use the English pictures)
#
# Per language, page main: keys-moving and keys-target (the keys while the Drive turns to Europe and once it is there),
# overview (the window with the actions list) and the settings of preset, bearing, turn, parking, stop and position;
# page keypad: keys-keypad and the settings of a Go key (keypad).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
vm() { bash "$here/vm.sh" "$@"; }
# A key's centre in screen points at 2560 x 1600 (5 x 3 keys), and the actions search field.
key() { echo "$((727 + 141 * $1)) $((312 + 141 * $2))"; }
SEARCH='2200 132'

start() {
  vm run profile "$1"
  vm desk start; sleep 18
  printf 'max\nwait 500\nkey esc\n' | vm input
}
settings() { printf 'click %s\n' "$(key "$2" "$3")" | WAIT=3 vm input "$1.$lang"; }

vm copy
vm run update
for lang in "$@"; do
  case $lang in en) tag=en-US ;; de) tag=de-DE ;; es) tag=es-ES ;; fr) tag=fr-FR ;; ja) tag=ja-JP ;; *) echo "unknown $lang"; exit 1 ;; esac
  vm run language "$tag"
  start main
  # The fake starts at 120°: Europe (45°) is 5 s away at its 15°/s.
  vm run move p1; sleep 1; vm shot "keys-moving.$lang"
  sleep 8; vm shot "keys-target.$lang"
  printf 'click %s\nwait 500\nclick %s\nwait 300\ntype Rotator\n' "$(key 0 0)" "$SEARCH" | WAIT=3 vm input "overview.$lang"
  settings preset 0 0
  settings bearing 1 1
  settings turn 4 2
  settings parking 3 0
  settings stop 4 0
  settings position 4 1
  printf 'click %s\nwait 300\nkey ctrla\nkey del\n' "$SEARCH" | vm input
  start keypad
  vm shot "keys-keypad.$lang"
  settings keypad 4 1
done
