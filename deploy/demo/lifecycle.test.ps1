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
$fixtureState=@{mode='fresh';copied=$false;checks=0}
function Get-NetTCPConnection { if ($fixtureState.mode -eq 'busy') { return 1 } }
function Set-Clipboard { $fixtureState.copied=$true; throw 'Clipboard should not be reached' }
function docker {
 $global:LASTEXITCODE=0
 switch ($args[0]) {
  'context' { 'npipe:////./pipe/docker_engine' }
  'ps' { if ($fixtureState.mode -eq 'foreign') { $root } }
  'volume' { if ($fixtureState.mode -eq 'orphaned') { 'existing-data' } }
  'compose' {}
  default { throw 'Unexpected Docker call' }
 }
}
function Start-Process {
 if ($env:MYSQL_DSN -notmatch '\?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai$') {
   throw 'Original local connection was not restored before starting the API'
 }
 throw 'sentinel before starting any process'
}
function go {
 $global:LASTEXITCODE=0
 if ($env:CLIENTS_ENVIRONMENT -or $env:KINDERGARTEN_MINIAPP_PROFILE) { throw 'Unexpected caller profile' }
 if ($args[-1] -ne 'check' -and $env:MYSQL_DSN -match 'interpolateParams') {throw 'Unexpected check option'}
 switch ($args[-1]) {
   'guard' { if ($fixtureState.mode -eq 'fresh') { 'empty' } else { 'enrolled' } }
   'up' {}
   'check' {
     if ($args -notcontains 'demo') {throw 'Missing rehearsal build tag'}
     $fixtureState.checks++
     $options=($env:MYSQL_DSN -split '\?',2)[1] -split '&'
     if ($fixtureState.mode -eq 'legacy') {
       if ($options -match '^interpolateParams=') {throw 'Legacy connection changed'}
     } elseif ($options -cnotcontains 'charset=utf8mb4' -or
               @($options -match '^interpolateParams=').Count -ne 1 -or
               $options -cnotcontains 'interpolateParams=true') {
       throw 'Expected one driver option for V1 check'
     }
     if ($fixtureState.mode -eq 'check-failure') {$global:LASTEXITCODE=23}
   }
   './cmd/api' {
     if ($args[0] -ne 'build' -or $args -notcontains 'demo' -or $args[-3] -ne '-o') {throw 'Wrong API build'}
     'current' | Set-Content -LiteralPath $args[-2] -NoNewline
     if ($fixtureState.mode -eq 'compile-failure') {throw 'Simulated compile failure'}
   }
   'init' { throw 'Simulated enrollment failure' }
   default {throw 'Unexpected Go call'}
 }
}
function Assert-ReadCheck([hashtable]$options) {
 $before=$fixtureState.checks
 & $launcher Check -Template portrait @options
 if ($fixtureState.checks -ne ($before+1) -or $env:MYSQL_DSN -ne 'outer-shell') {
   throw 'Check or environment restoration failed'
 }
}
function Assert-Refusal([string]$action,[string]$expected,[string]$trial='') {
 $msg=''
 $options=@{}
 if ($trial) { $options.Instance=$trial }
 try { & $launcher $action -Template portrait -V1 @options } catch { $msg=$_.Exception.Message }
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
 Assert-ReadCheck @{V1=$true}
 $fixtureState.mode='check-failure'
 Assert-Refusal Check '执行失败 (23)'
 Assert-Refusal Start '执行失败 (23)'
 'previous' | Set-Content -LiteralPath "$fixture/api.exe" -NoNewline
 $fixtureState.mode='compile-failure'
 Assert-Refusal Start 'Simulated compile failure'
 if ([IO.File]::ReadAllText("$fixture/api.exe") -cne 'previous' -or (Get-ChildItem $fixture -Filter 'api-*.exe')) {
   throw 'Failed build did not preserve the previous API'
 }
 $fixtureState.mode='refresh'
 Assert-Refusal Start 'sentinel before starting any process'
 if ([IO.File]::ReadAllText("$fixture/api.exe") -cne 'current') {throw 'Would start outdated API'}
 if ($fixtureState.copied) { throw 'Incomplete password copied' }
 $fixtureState.mode='registered'
 Remove-Item -LiteralPath "$fixture/principal.xml"
 Assert-Refusal Install '缺少本机加密登录文件'
 if (Test-Path -LiteralPath "$fixture/principal.xml") {throw 'Missing password was silently replaced'}
 $fixtureState.mode='foreign'
 Assert-Refusal Stop '归属于其他工作树'
 # A refused installation may not copy even a valid logo to an older
 # unbranded school. The original source files below are simple sentinels.
 $orphan="$fixture-lost"
 [void](New-Item -ItemType Directory -Path "$orphan/media" -Force)
 'untouched' | Set-Content -LiteralPath "$orphan/media/class.png" -NoNewline
 [void](New-Item -ItemType Directory -Path "$fixture/media" -Force)
 $pictures=@('class.png','parents.png','R1.png') + @(2..13 | ForEach-Object { 'D{0:d2}.png' -f $_ })
 foreach ($name in $pictures) { 'incoming' | Set-Content -LiteralPath "$fixture/media/$name" -NoNewline }
 'brand' | Set-Content -LiteralPath "$fixture/brand.webp" -NoNewline
 function Assert-OriginalPackage {
   if ([IO.File]::ReadAllText("$orphan/media/class.png") -cne 'untouched' -or
       (Get-ChildItem "$orphan/media" -Force).Count -ne 1 -or (Test-Path -LiteralPath "$orphan/brand.webp") -or
       (Test-Path -LiteralPath "$orphan/database.xml")) {throw 'Rejected installation altered previous artwork'}
 }
 Assert-Refusal Install '归属于其他工作树' lost
 Assert-OriginalPackage
 $fixtureState.mode='orphaned'
 Assert-Refusal Install '缺少本机密钥' lost
 Assert-OriginalPackage
 $fixtureState.mode='busy'
 Assert-Refusal Install '已占用' lost
 Assert-OriginalPackage
 $fixtureState.mode='fresh'
 Assert-Refusal Install '已有同名目录' lost
 Assert-OriginalPackage
 Assert-Refusal Install 'Simulated enrollment failure' copy01
 Assert-ReadCheck @{V1=$true;Instance='copy01'}
 $fixtureState.mode='legacy'
 Copy-Item -LiteralPath $fixture -Destination "$root/_verify/demo-portrait" -Recurse
 Assert-ReadCheck @{}
 if ((Get-ChildItem "$fixture-copy01/media" -File).Count -ne 15 -or
     [IO.File]::ReadAllText("$fixture-copy01/brand.webp") -cne 'brand') {throw 'Incomplete fresh copy'}
 $web=Join-Path $root '_verify/demo-another'
 [void](New-Item -ItemType Directory -Path $web)
 @{id=$PID;started=(Get-Process -Id $PID).StartTime.Ticks} | ConvertTo-Json | Set-Content -LiteralPath "$web/web.json"
 Assert-Refusal Install '仍有演示使用管理端'
 Write-Output 'PASS enrollment, missing login, environment, ownership, artwork preservation, fresh copy, shared builds and portrait API refresh'
} finally {
 $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
 $resolved=(Resolve-Path -LiteralPath $root).Path
 if ((Split-Path -Parent $resolved) -eq $temp -and (Split-Path -Leaf $resolved) -cmatch '^demo-check-[a-f0-9]{32}$') {
   Remove-Item -LiteralPath $resolved -Recurse -Force
 }
}
