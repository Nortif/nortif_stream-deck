# move.ps1 PRESET: sends the fake's Drive to a preset (p1 Europe, p2 USA, p3 Park), as Nortif Control would.
param([string]$preset = 'p2')
$token = 'nt_test_token_0123456789' # the fake's made-up test token
$body = @{ name = 'goto_preset'; args = @{ preset = $preset } } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8787/v1/devices/22222222-2222-4222-8222-222222222222/commands' `
  -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' -Body $body | Out-Null
