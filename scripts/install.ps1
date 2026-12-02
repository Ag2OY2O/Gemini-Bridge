[CmdletBinding()]
param([string[]]$ChromeId = @(), [switch]$Web)
$ErrorActionPreference = 'Stop'
function Run([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}
$repo = Split-Path $PSScriptRoot
$install = if ($env:GEMINI_BRIDGE_INSTALL_DIR) { $env:GEMINI_BRIDGE_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'GeminiBridge\install' }
$venv = Join-Path $install 'venv'
$bin = Join-Path $venv 'Scripts'
$python = Join-Path $bin 'python.exe'
if (!(Test-Path $python)) {
    if (Get-Command py -ErrorAction SilentlyContinue) { Run py @('-3', '-m', 'venv', $venv) }
    else { Run python @('-m', 'venv', $venv) }
}
$packages = @((Join-Path $repo 'backend'))
if ($Web) { $packages += Join-Path $repo 'plugins\web' }
Run $python (@('-m','pip','install') + $packages)
if ($Web -and !$env:GEMINI_BRIDGE_WEB_BROWSER_BIN) { Run $python @('-m','playwright','install','chromium','--only-shell') }
$bridge = Join-Path $bin 'gemini-bridge.exe'
Run $bridge @('init')
$arguments = @('install-host')
foreach ($id in ($ChromeId -split ',' | Where-Object { $_ })) { $arguments += @('--chrome-id', $id) }
Run $bridge $arguments
$cliDir = Join-Path $install 'bin'
New-Item -ItemType Directory -Force $cliDir | Out-Null
Copy-Item $bridge (Join-Path $cliDir 'gemini-bridge.exe') -Force
$userPath = [Environment]::GetEnvironmentVariable('Path','User')
if ($cliDir -notin ($userPath -split ';')) {
    [Environment]::SetEnvironmentVariable('Path', (($userPath, $cliDir | Where-Object { $_ }) -join ';'), 'User')
}
Write-Output "Installed $bridge. Open a new terminal to use gemini-bridge."
if (!(Get-Command cloudflared -ErrorAction SilentlyContinue)) {
    Write-Output 'For a free HTTPS tunnel, install cloudflared with winget install Cloudflare.cloudflared.'
}
