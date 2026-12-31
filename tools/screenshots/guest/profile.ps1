# profile.ps1 PAGE: stops Stream Deck and lays out the keys of the guide's pictures on the current page of the first
# profile, all on the fake's station Home and Drive Tower. Pages (15 keys, 5 x 3, as in the guide):
#   main    presets Europe, Japan and USA, Parking, Stop; the eight bearings, Position and Turn
#   keypad  digits 0 to 9, decimal and Delete, Stream Deck's Previous Page key, Go for the azimuth and Position
#   both    main on the profile's first page and keypad on its second (a real Stream Deck: every action)
# Start Stream Deck again afterwards (start.ps1).
param([string]$page = 'main')
$ErrorActionPreference = 'Stop'
Get-Process StreamDeck -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$station = '11111111-1111-4111-8111-111111111111'
$drive = '22222222-2222-4222-8222-222222222222'
$version = (Get-Content C:\plugin-repo\com.nortif.rotator.sdPlugin\manifest.json -Raw | ConvertFrom-Json).Version
function New-Key($action, $name, $settings) {
  $settings.station = $station; $settings.drive = $drive
  [ordered]@{
    ActionID = [guid]::NewGuid().ToString(); LinkedTitle = $true; Name = $name
    Plugin = [ordered]@{ Name = 'Antenna Rotator'; UUID = 'com.nortif.rotator'; Version = $version }
    Resources = $null; Settings = $settings; State = 0; States = @(@{}); UUID = "com.nortif.rotator.$action"
  }
}
# Stream Deck's own page keys (its Pages plugin): the keypad page needs no Stop key, as Go stops its own move.
function New-PageKey($dir) {
  [ordered]@{
    ActionID = [guid]::NewGuid().ToString(); LinkedTitle = $true; Name = ''
    Plugin = [ordered]@{ Name = 'Pages'; UUID = 'com.elgato.streamdeck.page'; Version = '1.0' }
    Resources = $null; Settings = @{}; State = 0; States = @(@{}); UUID = "com.elgato.streamdeck.page.$dir"
  }
}
function Get-Keys($page) {
  $keys = [ordered]@{}
  function Set-Key($col, $row, $action, $name, $settings) { $keys["$col,$row"] = New-Key $action $name $settings }
  if ($page -eq 'main') {
    Set-Key 0 0 preset Preset @{ preset = 'p1' }
    Set-Key 1 0 preset Preset @{ preset = 'p4' }
    Set-Key 2 0 preset Preset @{ preset = 'p2' }
    Set-Key 3 0 parking Parking @{}
    Set-Key 4 0 stop Stop @{}
    $i = 0
    foreach ($deg in 0, 45, 90, 135, 180, 225, 270, 315) {
      $col = $i % 4; $row = 1 + [math]::Floor($i / 4); $i++
      Set-Key $col $row bearing Bearing @{ bearing = "$deg" }
    }
    Set-Key 4 1 position Position @{}
    Set-Key 4 2 turn Turn @{ direction = 'right'; step = '10' }
  } else {
    $digits = @(@('7', '8', '9'), @('4', '5', '6'), @('1', '2', '3'))
    for ($row = 0; $row -lt 3; $row++) { for ($col = 0; $col -lt 3; $col++) { Set-Key $col $row keypad Keypad @{ key = $digits[$row][$col] } } }
    Set-Key 3 0 keypad Keypad @{ key = 'delete' }
    Set-Key 3 1 keypad Keypad @{ key = 'decimal' }
    Set-Key 3 2 keypad Keypad @{ key = '0' }
    $keys['4,0'] = New-PageKey previous
    Set-Key 4 1 keypad Keypad @{ key = 'go'; axis = 'azimuth' }
    Set-Key 4 2 position Position @{}
  }
  , $keys  # the comma keeps PowerShell from unrolling the dictionary
}
$root = Join-Path $env:APPDATA 'Elgato\StreamDeck\ProfilesV3'
$profile = Get-ChildItem $root -Directory -Filter *.sdProfile | Select-Object -First 1
# The profile is named after the Drive: a name Stream Deck gave it would be in the language it had then.
$top = Join-Path $profile.FullName manifest.json
$manifest = Get-Content $top -Raw -Encoding UTF8 | ConvertFrom-Json
$manifest.Name = 'Tower'
[IO.File]::WriteAllText($top, ($manifest | ConvertTo-Json -Depth 8 -Compress), (New-Object Text.UTF8Encoding $false))
# A list of (layout, page id) pairs; an ArrayList, as PowerShell unrolls a one-item array returned by an if.
$pages = New-Object System.Collections.ArrayList
if ($page -eq 'both') {
  [void]$pages.Add(@('main', $manifest.Pages.Pages[0])); [void]$pages.Add(@('keypad', $manifest.Pages.Pages[1]))
} else {
  [void]$pages.Add(@($page, $manifest.Pages.Current))
}
foreach ($p in $pages) {
  if (-not $p[1]) { throw 'the profile needs a second page: add one in Stream Deck first' }
  $keys = Get-Keys $p[0]
  $file = Join-Path $profile.FullName "Profiles\$($p[1].ToUpper())\manifest.json"
  New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
  $json = [ordered]@{ Controllers = @([ordered]@{ Actions = $keys; Type = 'Keypad' }); Icon = ''; Name = '' } | ConvertTo-Json -Depth 8 -Compress
  [IO.File]::WriteAllText($file, $json, (New-Object Text.UTF8Encoding $false))
  "page $($p[0]): $($keys.Count) keys in $file"
}
