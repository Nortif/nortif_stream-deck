# Installs Stream Deck, the plugin and Node.js in a clean Windows test machine, from the VMware shared folders:
#   work  the Stream Deck MSI (and the Visual C++ redistributable) in installer\
#   repo  this repository, built (pnpm build), read-only
#   node  a Node.js 24 folder (node.exe), read-only
# The plugin reads Nortif Control from the fake (tools/demo-control.ts) through NORTIF_API_URL.
$ErrorActionPreference = 'Continue'
$share = '\\vmware-host\Shared Folders'
New-Item -ItemType Directory -Force C:\work | Out-Null
[Environment]::SetEnvironmentVariable('NORTIF_API_URL', 'http://127.0.0.1:8787', 'User')
robocopy "$share\node" C:\node /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
$vc = Get-ChildItem "$share\work\installer\Dependencies\*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($vc) { Start-Process -FilePath $vc.FullName -ArgumentList '/install /quiet /norestart' -Wait }
$msi = Get-ChildItem "$share\work\installer\*.msi" | Select-Object -First 1
Copy-Item $msi.FullName C:\work\StreamDeck.msi -Force
$p = Start-Process -FilePath msiexec.exe -ArgumentList '/i C:\work\StreamDeck.msi /qn /norestart' -Wait -PassThru
"msiexec exit $($p.ExitCode)"
& (Join-Path $PSScriptRoot 'update.ps1')
