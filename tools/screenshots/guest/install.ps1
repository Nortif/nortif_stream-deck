# Starts the fake Nortif Control and Stream Deck, then opens the packed plugin file from the repository share, as a
# user double-clicking it would (run it on the desktop: vm.sh desk install).
& (Join-Path $PSScriptRoot 'start.ps1')
Start-Sleep -Seconds 15
Copy-Item '\\vmware-host\Shared Folders\repo\dist\com.nortif.rotator.streamDeckPlugin' C:\work\ -Force
Start-Process -FilePath C:\work\com.nortif.rotator.streamDeckPlugin
