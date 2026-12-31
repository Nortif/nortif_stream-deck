# Starts the fake Nortif Control (port 8787, made-up station Home, N0CALL, Drive Tower) and Stream Deck on the desktop.
# Run it in the signed-in session (vmrun runProgramInGuest -interactive).
# OneDrive's notices would cover the actions list.
Get-Process OneDrive -ErrorAction SilentlyContinue | Stop-Process -Force
$env:NORTIF_API_URL = 'http://127.0.0.1:8787'
$env:NORTIF_DEMO_LOG = 'C:\work\commands.log'  # the commands the fake receives (key presses on a real Stream Deck)
Start-Process -FilePath C:\node\node.exe -ArgumentList 'C:\plugin-repo\tools\demo-control.ts 8787' -WorkingDirectory C:\plugin-repo -WindowStyle Hidden
Start-Sleep -Seconds 2
Start-Process -FilePath 'C:\Program Files\Elgato\StreamDeck\StreamDeck.exe'
