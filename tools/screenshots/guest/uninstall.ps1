# Stops Stream Deck and the fake and removes the installed plugin, so the next install starts from nothing.
#   uninstall.ps1 fresh   also moves Stream Deck's settings (profiles, plugins, global settings) aside to
#                         C:\work\streamdeck-<time>, so Stream Deck starts as on first use
param([string]$mode = '')
Get-Process StreamDeck, node -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$data = Join-Path $env:APPDATA 'Elgato\StreamDeck'
$plugin = Join-Path $data 'Plugins\com.nortif.rotator.sdPlugin'
Remove-Item -Recurse -Force $plugin -ErrorAction SilentlyContinue
if ($mode -eq 'fresh' -and (Test-Path $data)) {
  $backup = "C:\work\streamdeck-$(Get-Date -Format yyyyMMdd-HHmmss)"
  Move-Item $data $backup
  "settings moved to $backup"
}
"plugin installed: $(Test-Path $plugin); settings present: $(Test-Path $data)"
