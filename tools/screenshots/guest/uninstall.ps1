# Stops Stream Deck and the fake and removes the installed plugin, so the next install starts from nothing.
Get-Process StreamDeck, node -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$plugin = Join-Path $env:APPDATA 'Elgato\StreamDeck\Plugins\com.nortif.rotator.sdPlugin'
Remove-Item -Recurse -Force $plugin -ErrorAction SilentlyContinue
"plugin installed: $(Test-Path $plugin)"
