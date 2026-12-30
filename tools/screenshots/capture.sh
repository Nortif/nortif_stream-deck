#!/bin/bash
# Takes the guide's raw pictures in the test machine (see vm.sh for its environment), on the fake Nortif Control.
# The machine must already hold a profile with, on the first three keys, Preset (Europe), Bearing (200, 30) and Stop,
# all on station Home and Drive Tower, signed in with the fake's test token.
#
#   capture.sh LANG...     languages en de es fr ja (Italian and Portuguese use the English pictures)
#
# Per language: overview, bearing and stop (the window and the key settings), keys-moving and keys-target (the keys
# while the Drive turns to Europe and once it is there; the rose's north letter follows the language).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
vm() { bash "$here/vm.sh" "$@"; }
# Screen points at 2560 x 1600: the first three keys, an empty key, the actions search field, a notification's close.
PRESET='727 310'; BEARING='868 310'; STOP='1009 310'; EMPTY='1009 590'; SEARCH='2200 132'

start() {
  vm desk start; sleep 15
  printf 'max\nwait 500\nkey esc\n' | vm input
}

vm copy
vm run update
for lang in "$@"; do
  case $lang in en) tag=en-US ;; de) tag=de-DE ;; es) tag=es-ES ;; fr) tag=fr-FR ;; ja) tag=ja-JP ;; *) echo "unknown $lang"; exit 1 ;; esac
  vm run language "$tag"; start
  # The fake starts at 120°: Europe (45°) is 5 s away at its 15°/s.
  printf 'click %s\n' "$EMPTY" | vm input
  vm run move p1; sleep 1; vm shot "keys-moving.$lang"
  sleep 8; vm shot "keys-target.$lang"
  printf 'click %s\nwait 500\nclick %s\nwait 300\ntype Rotator\n' "$PRESET" "$SEARCH" | WAIT=3 vm input "overview.$lang"
  printf 'click %s\n' "$BEARING" | WAIT=3 vm input "bearing.$lang"
  printf 'click %s\n' "$STOP" | WAIT=3 vm input "stop.$lang"
  printf 'click %s\nwait 300\nkey ctrla\nkey del\n' "$SEARCH" | vm input
done
