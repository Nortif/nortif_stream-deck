#!/bin/bash
# Drives the Windows test machine (VMware Workstation) that the guide's pictures are taken in. Environment:
#   VMX          path of the machine's .vmx file
#   VM_USER      the signed-in Windows user (auto sign-in, 150 % scaling)
#   VM_PASSWORD  its password
#   VMWARE       VMware Workstation folder (default: C:/Program Files (x86)/VMware/VMware Workstation)
# Shared folders of the machine: repo (this repository, built), node (Node.js 24), work (the Stream Deck installer).
#
#   vm.sh copy                       copies guest/*.ps1 to C:\work in the machine
#   vm.sh run SCRIPT [ARGS...]       runs guest/SCRIPT.ps1 in the background session and prints its output
#   vm.sh desk SCRIPT [ARGS...]      runs it on the desktop (programs that show windows), without waiting
#   vm.sh input [NAME] < commands    sends input commands (see guest/input.ps1), then saves pictures/raw/NAME.png
#   vm.sh shot NAME                  saves the screen as pictures/raw/NAME.png
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tools=${VMWARE:-"C:/Program Files (x86)/VMware/VMware Workstation"}
: "${VMX:?set VMX}" "${VM_USER:?set VM_USER}" "${VM_PASSWORD:?set VM_PASSWORD}"
vmrun() { "$tools/vmrun.exe" -T ws -gu "$VM_USER" -gp "$VM_PASSWORD" "$@"; }
raw="$here/pictures/raw"; mkdir -p "$raw"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

# Writes C:\work\call.cmd, without arguments: vmrun drops the quotes in the arguments it passes on.
prepare() {
  local script=$1; shift
  printf '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File C:\\work\\%s.ps1 %s > C:\\work\\call.out 2>&1\r\n' \
    "$script" "$*" > "$tmp/call.cmd"
  vmrun copyFileFromHostToGuest "$VMX" "$(cygpath -w "$tmp/call.cmd")" 'C:\work\call.cmd'
}
call() { vmrun runProgramInGuest "$VMX" "$@" 'C:\Windows\System32\cmd.exe' '/c C:\work\call.cmd' || true; }
output() { vmrun copyFileFromGuestToHost "$VMX" 'C:\work\call.out' "$(cygpath -w "$tmp/call.out")" && tr -d '\r' < "$tmp/call.out"; }
shot() { "$tools/vmcli.exe" "$VMX" MKS captureScreenshot "$(cygpath -w "$raw/$1.png")" > /dev/null && echo "$raw/$1.png"; }

case "${1:-}" in
  copy)
    vmrun createDirectoryInGuest "$VMX" 'C:\work' > /dev/null 2>&1 || true
    for f in "$here"/guest/*.ps1; do vmrun copyFileFromHostToGuest "$VMX" "$(cygpath -w "$f")" "C:\\work\\$(basename "$f")"; done ;;
  run) shift; prepare "$@"; call; output ;;
  desk) shift; prepare "$@"; call -interactive -noWait ;;
  input)
    sed 's/$/\r/' > "$tmp/input.txt"
    vmrun copyFileFromHostToGuest "$VMX" "$(cygpath -w "$tmp/input.txt")" 'C:\work\input.txt'
    prepare input; call -interactive
    sleep "${WAIT:-2}"; if [ -n "${2:-}" ]; then shot "$2"; fi ;;
  shot) shot "$2" ;;
  *) sed -n '2,15p' "$0"; exit 1 ;;
esac
