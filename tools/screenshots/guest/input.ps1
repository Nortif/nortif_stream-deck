# Mouse and keyboard input on the desktop, one command a line from C:\work\input.txt (run it in the signed-in session):
#   max | click X Y | drag X1 Y1 X2 Y2 | scroll X Y DELTA | type TEXT | key NAME (enter, tab, esc, bksp, del, up, down, ctrla) | wait MS
Add-Type -Namespace W -Name I -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, System.IntPtr e);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, System.IntPtr e);
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint s);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
'@
[void][W.I]::SetProcessDPIAware()  # coordinates in physical pixels, as in the screenshots
Add-Type -AssemblyName System.Windows.Forms
[void][W.I]::SetThreadExecutionState(0x80000002)
function Move-To($x, $y) { [void][W.I]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 80 }
function Send-Button($down, $up) { [W.I]::mouse_event($down, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60; [W.I]::mouse_event($up, 0, 0, 0, [IntPtr]::Zero) }
$vk = @{ enter = 0x0D; tab = 0x09; esc = 0x1B; bksp = 0x08; del = 0x2E; up = 0x26; down = 0x28 }
foreach ($line in Get-Content C:\work\input.txt) {
  $a = $line -split ' ', 2; $p = if ($a.Count -gt 1) { $a[1] } else { '' }; $n = $p -split ' ' | ForEach-Object { $_ -as [int] }
  switch ($a[0]) {
    'click'  { Move-To $n[0] $n[1]; Send-Button 2 4 }
    'rclick' { Move-To $n[0] $n[1]; Send-Button 8 16 }
    'dclick' { Move-To $n[0] $n[1]; Send-Button 2 4; Start-Sleep -Milliseconds 80; Send-Button 2 4 }
    'drag'   { Move-To $n[0] $n[1]; [W.I]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 200
               for ($i = 1; $i -le 20; $i++) { Move-To ([int]($n[0] + ($n[2] - $n[0]) * $i / 20)) ([int]($n[1] + ($n[3] - $n[1]) * $i / 20)) }
               Start-Sleep -Milliseconds 300; [W.I]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero) }
    'type'   { [System.Windows.Forms.SendKeys]::SendWait(($p -replace '([+^%~(){}\[\]])', '{$1}')) }
    'key'    { if ($p -eq 'ctrla') { [System.Windows.Forms.SendKeys]::SendWait('^a') } else { [W.I]::keybd_event($vk[$p], 0, 0, [IntPtr]::Zero); [W.I]::keybd_event($vk[$p], 0, 2, [IntPtr]::Zero) } }
    'max'    { $h = (Get-Process StreamDeck | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1).MainWindowHandle; [void][W.I]::ShowWindow($h, 3); [void][W.I]::SetForegroundWindow($h) }
    'scroll' { Move-To $n[0] $n[1]; [W.I]::mouse_event(0x800, 0, 0, [uint32][int]$n[2], [IntPtr]::Zero) }
    'wait'   { Start-Sleep -Milliseconds $n[0] }
  }
  Start-Sleep -Milliseconds 250
}
