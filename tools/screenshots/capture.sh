#!/bin/bash
# Takes the guide's raw pictures in the test machine (see vm.sh for its environment), on the fake Nortif Control.
# The machine must have the plugin installed from its packed file with the Nortif profile (Stream Deck offers it on
# install), a Stream Deck with 15 keys, the screen at 2560 x 1600 (guest/display.ps1) and the fake's test token pasted
# once in a key's settings: every key uses the fake's only Drive, Tower.
#
#   capture.sh LANG...     languages en de es fr ja (Italian and Portuguese use the English pictures)
#
# Per language, on the Nortif profile: keys-moving and keys-target (the Overview page while the Drive turns to 45° and
# once it is there), keys-presets and keys-keypad (the other two pages), overview (the window with the actions list)
# and the settings of the Next page key (page), a bearing, preset, parking, stop, turn, position and Go (keypad) key.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
vm() { bash "$here/vm.sh" "$@"; }
# A key's centre in screen pixels at 2560 x 1600 (5 x 3 keys), the page buttons under the keys, the actions search
# field, the profile list and its first entry (Nortif comes before the user's own profiles, A to Z).
key() { echo "$((727 + 141 * $1)) $((312 + 141 * $2))"; }
page() { echo "$((913 + 51 * $1)) 716"; }
SEARCH='2200 132'
PROFILES='150 142'
NORTIF='163 207'

start() {
  vm desk start; sleep 18
  printf 'max\nwait 500\nkey esc\nclick %s\nwait 800\nclick %s\nwait 1500\nclick %s\nwait 1500\n' \
    "$PROFILES" "$NORTIF" "$(page 1)" | vm input
}
settings() { printf 'click %s\n' "$(key "$2" "$3")" | WAIT=3 vm input "$1.$lang"; }
to_page() { printf 'click %s\nwait 1500\n' "$(page "$1")" | WAIT=2 vm input "${2:-}"; }

vm copy
vm run update
for lang in "$@"; do
  case $lang in en) tag=en-US ;; de) tag=de-DE ;; es) tag=es-ES ;; fr) tag=fr-FR ;; ja) tag=ja-JP ;; *) echo "unknown $lang"; exit 1 ;; esac
  vm run language "$tag"
  start
  # The fake starts at 120°: Europe (45°) is 5 s away at its 15°/s; the Overview's 45° key shows the move.
  vm run move p1; sleep 1; vm shot "keys-moving.$lang"
  sleep 8; vm shot "keys-target.$lang"
  printf 'click %s\nwait 500\nclick %s\nwait 300\ntype Nortif\n' "$(key 2 0)" "$SEARCH" | WAIT=3 vm input "overview.$lang"
  printf 'click %s\nwait 300\nkey ctrla\nkey del\n' "$SEARCH" | vm input
  settings bearing 2 0
  settings page 4 0
  to_page 2 "keys-presets.$lang"
  settings preset 0 2
  settings parking 1 0
  settings stop 0 0
  settings turn 1 1
  settings position 2 1
  to_page 3 "keys-keypad.$lang"
  settings keypad 4 1
done
# Leave the machine in English (Stream Deck follows the Windows display language).
vm run language en-US
