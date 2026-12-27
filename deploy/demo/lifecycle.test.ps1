#requires -Version 7.2
# Standalone script. Stub native tools in this process. No network or clipboard.
$ErrorActionPreference='Stop'
if (!$IsWindows) {throw 'Requires Windows DPAPI'}
$root=Join-Path ([IO.Path]::GetTempPath()) ('demo-check-'+[Guid]::NewGuid().ToString('N'))
$launcher=Join-Path $root 'deploy/demo/demo.ps1'
$fixture=Join-Path $root '_verify/demo-portrait-v1'
$startPath=Get-Location
$env:DOCKER_HOST=$null
$env:MYSQL_DSN='outer-shell'
$env:DEMO_ADMIN_PASSWORD='outer-only'
$env:CLIENTS_ENVIRONMENT='outside-test'
$env:KINDERGARTEN_MINIAPP_PROFILE='outside-test'
$fixtureState=@{mode='fresh';copied=$false}
function Get-NetTCPConnection {}
function Set-Clipboard { $fixtureState.copied=$true; throw 'Clipboard should not be reached' }
function docker {
 $global:LASTEXITCODE=0
 switch ($args[0]) {
  'context' { 'npipe:////./pipe/docker_engine' }
  'ps' { if ($fixtureState.mode -eq 'foreign') { $root } }
  'volume' {}
  'compose' {}
  default { throw 'Unexpected Docker call' }
 }
}
function go {
 $global:LASTEXITCODE=0
 if ($env:CLIENTS_ENVIRONMENT -or $env:KINDERGARTEN_MINIAPP_PROFILE) { throw 'Unexpected caller profile' }
 switch ($args[-1]) {
   'guard' { if ($fixtureState.mode -eq 'fresh') { 'empty' } else { 'enrolled' } }
   'up' {}
   'init' { throw 'Simulated enrollment failure' }
   default {throw 'Unexpected Go call'}
 }
}
function Assert-Refusal([string]$action,[string]$expected) {
 $msg=''
 try { & $launcher $action -Template portrait -V1 } catch { $msg=$_.Exception.Message }
 if (!$msg.Contains($expected)) {throw "Expected $expected got $msg"}
 if ((Get-Location).Path -ne $startPath.Path -or $env:MYSQL_DSN -ne 'outer-shell' -or
     $env:DEMO_ADMIN_PASSWORD -ne 'outer-only' -or $env:CLIENTS_ENVIRONMENT -ne 'outside-test' -or
     $env:KINDERGARTEN_MINIAPP_PROFILE -ne 'outside-test') { throw 'Launcher changed the caller' }
}
try {
 foreach ($path in 'deploy/demo','server/configs','_verify/demo-portrait-v1') {
   [void](New-Item -ItemType Directory -Path (Join-Path $root $path) -Force)
 }
 Copy-Item -LiteralPath "$PSScriptRoot/demo.ps1" -Destination $launcher
 'empty' | Set-Content -LiteralPath "$root/server/configs/app.ini.example"
 Assert-Refusal CopyOperator '请先'
 Assert-Refusal Install 'Simulated enrollment failure'
 Assert-Refusal CopyOperator '首次开园未成功'
 Assert-Refusal CopyPrincipal '首次开园未成功'
 if ($fixtureState.copied) { throw 'Incomplete password copied' }
 $fixtureState.mode='registered'
 Remove-Item -LiteralPath "$fixture/principal.xml"
 Assert-Refusal Install '缺少本机加密登录文件'
 if (Test-Path -LiteralPath "$fixture/principal.xml") {throw 'Missing password was silently replaced'}
 $fixtureState.mode='foreign'
 Assert-Refusal Stop '归属于其他工作树'
 $web=Join-Path $root '_verify/demo-another'
 [void](New-Item -ItemType Directory -Path $web)
 @{id=$PID;started=(Get-Process -Id $PID).StartTime.Ticks} | ConvertTo-Json | Set-Content -LiteralPath "$web/web.json"
 Assert-Refusal Install '仍有演示使用管理端'
 Write-Output 'PASS enrollment, missing login, environment, foreign ownership and shared build guards'
} finally {
 $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
 $resolved=(Resolve-Path -LiteralPath $root).Path
 if ((Split-Path -Parent $resolved) -eq $temp -and (Split-Path -Leaf $resolved) -cmatch '^demo-check-[a-f0-9]{32}$') {
   Remove-Item -LiteralPath $resolved -Recurse -Force
 }
}
