# Stops Stream Deck and the fake, copies the repository again and installs its plugin folder.
Get-Process StreamDeck, node -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
robocopy '\\vmware-host\Shared Folders\repo' C:\plugin-repo /MIR /XD node_modules dist .git logs /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
$target = Join-Path $env:APPDATA 'Elgato\StreamDeck\Plugins\com.nortif.rotator.sdPlugin'
robocopy C:\plugin-repo\com.nortif.rotator.sdPlugin $target /MIR /XD logs /NFL /NDL /NJH /NJS | Out-Null
"plugin: $(Test-Path (Join-Path $target 'bin\plugin.js'))"
