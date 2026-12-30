# language.ps1 TAG (en-US, de-DE, es-ES, fr-FR, ja-JP): Windows display language list and formats for this user; Stream
# Deck follows them when it starts. Stops Stream Deck and the fake. No language pack is needed: Windows itself stays as
# it is, Stream Deck and its key settings change.
param([string]$tag = 'en-US')
Get-Process StreamDeck, node -ErrorAction SilentlyContinue | Stop-Process -Force
$list = New-WinUserLanguageList $tag
if ($tag -ne 'en-US') { $list.Add('en-US') }
Set-WinUserLanguageList $list -Force -WarningAction SilentlyContinue
Set-Culture $tag
"languages: $((Get-WinUserLanguageList).LanguageTag -join ',')"
