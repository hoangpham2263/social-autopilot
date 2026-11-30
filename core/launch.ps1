# Opens Social Autopilot on Windows: starts the Node server (src/server.mjs, fixed port 46283) if it is not already running,
# then opens it in a normal tab of the default browser. The server stays running; stop it with stop-app.cmd.
#   start-app.cmd           this computer only (127.0.0.1); login always required
#   start-app.cmd --lan     internal network (0.0.0.0); change the default password first
#   start-app.cmd --window  the old WebView2 window (core/launch-window.ps1)
param([Parameter(ValueFromRemainingArguments = $true)] [string[]]$Rest)
if ($Rest | Where-Object { $_ -in @('--window', '-window', '/window') }) { & (Join-Path $PSScriptRoot 'launch-window.ps1'); return }
$lan = [bool]($Rest | Where-Object { $_ -in @('--lan', '-lan', '/lan') })
if ($lan) { $env:SA_HOST = '0.0.0.0' }
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path $PSScriptRoot -Parent
$entry = [IO.Path]::GetFullPath((Join-Path $root 'src/server.mjs'))
$logs = Join-Path $root 'workspace/logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$port = if ($env:SA_PORT) { [int]$env:SA_PORT } else { 46283 }
function Show-Message([string]$Text) { [void][Windows.Forms.MessageBox]::Show($Text, 'Social Autopilot', 'OK', 'Warning') }
function Get-Root([int]$P) {
    try {
        $r = Invoke-RestMethod -Uri "http://127.0.0.1:$P/api/root" -TimeoutSec 2
        if ($r.service -eq 'social-autopilot') { return $r }
    } catch { }
    return $null
}
function Test-PortBusy([int]$P) {
    $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $P)
    try { $l.Start(); return $false } catch { return $true } finally { $l.Stop() }
}

$node = @((Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source), (Join-Path $env:ProgramFiles 'nodejs\node.exe')) |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $node) { Show-Message 'Social Autopilot cần Node.js 22+. Cài Node.js rồi mở lại.'; return }

# Our own server on this folder: reuse it. Another program (or another copy) on the port: say so and stop (fixed port, no fallback).
$r = Get-Root $port
$mine = $false
if ($r -and ([string]$r.root).TrimEnd('\').ToLowerInvariant() -eq $root.TrimEnd('\').ToLowerInvariant()) { $mine = $true }
elseif (-not $r -and -not (Test-PortBusy $port)) {
    $env:SA_PORT = [string]$port
    $out = Join-Path $logs "server-$port.log"; $err = Join-Path $logs "server-$port.err.log"
    $serverProcess = Start-Process $node -ArgumentList @(('"' + $entry + '"')) -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    $deadline = (Get-Date).AddSeconds(15)
    do { Start-Sleep -Milliseconds 250; $r = Get-Root $port } while (-not $r -and -not $serverProcess.HasExited -and (Get-Date) -lt $deadline)
    if ($r) { $mine = $true } elseif (-not $serverProcess.HasExited) { $serverProcess.Kill() }
}
if (-not $mine) { Show-Message "Không mở được Social Autopilot: cổng $port đang bị chương trình khác dùng. Đóng chương trình đó rồi mở lại (cổng cố định, không tự đổi sang cổng khác). Xem $logs"; return }
$ip = $null
if ($lan) { $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress }
$url = if ($ip) { "http://${ip}:$port/" } else { "http://127.0.0.1:$port/" }

# Open in the default browser as a normal tab. The server keeps running in the background (stop it with stop-app.cmd).
Start-Process $url
