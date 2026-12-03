# Opens Social Autopilot on Windows: starts the Node server (src/server.mjs, fixed port 46283) if it is not already running,
# then opens it in a normal tab of the default browser: http://social-autopilot.local/ (shared local-domains started if needed), or the IP link http://<LAN IP>:46283/ when the name does not answer. The server stays running; stop it with stop-app.cmd.
#   start-app.cmd           internal network (0.0.0.0), opened by the machine's IP; login always required
#   start-app.cmd --local   this computer only (127.0.0.1)
#   (--lan is still accepted and means the default)
param([Parameter(ValueFromRemainingArguments = $true)] [string[]]$Rest)
$local = [bool]($Rest | Where-Object { $_ -in @('--local', '-local', '/local') })
if ($local) { $env:SA_LOCAL = '1' }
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

# One click = domain on the shared LAN IP: make sure the .local names run (shared helper ..\local-domains, skipped silently when absent)
# and let the server accept the name. Merged with an existing value; only applied to a server started here.
$ensure = Join-Path (Split-Path $root -Parent) 'local-domains\ensure-local-domains.ps1'
$domain = 'social-autopilot.local'
if (Test-Path -LiteralPath $ensure) { try { & $ensure | Out-Null } catch { } }
$hosts = @(([string]$env:SA_ALLOWED_HOSTS) -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($hosts -notcontains $domain) { $env:SA_ALLOWED_HOSTS = (@($hosts) + $domain) -join ',' }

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
# Primary private IPv4 (192.168.x.x, 10.x.x.x, 172.16-31.x.x) of the interface that has a default gateway; fallback 127.0.0.1 (also when the running server is --local).
function Get-LanIp {
    try {
        foreach ($c in (Get-NetIPConfiguration -ErrorAction Stop | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' })) {
            foreach ($a in $c.IPv4Address) { if ($a.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)') { return $a.IPAddress } }
        }
    } catch { }
    return $null
}
$ip = Get-LanIp
$lanOn = $true
try { $lanOn = [bool](Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/root" -TimeoutSec 2).lan } catch { }
$url = if ($ip -and $lanOn) { "http://$($ip):$port/" } else { "http://127.0.0.1:$port/" }
# Prefer the friendly name (through the port-80 proxy) when it answers within ~8 s; otherwise the IP link.
function Test-Domain {
    try {
        $r = Invoke-RestMethod -Uri 'http://127.0.0.1/api/root' -Headers @{ Host = $domain } -TimeoutSec 2
        return ($r.service -eq 'social-autopilot')
    } catch { return $false }
}
if ($lanOn -and (Test-Path -LiteralPath $ensure)) {
    $deadline = (Get-Date).AddSeconds(8)
    do { $ok = Test-Domain; if (-not $ok) { Start-Sleep -Milliseconds 500 } } while (-not $ok -and (Get-Date) -lt $deadline)
    if ($ok) { $url = "http://$domain/" }
}
Write-Host "Social Autopilot: $url"

# Open in the default browser as a normal tab. The server keeps running in the background (stop it with stop-app.cmd).
Start-Process $url
