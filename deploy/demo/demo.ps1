#requires -Version 7.2
param(
  [ValidateSet('Install','Start','Check','Test','Stop','CopyOperator','CopyPrincipal')][string]$Action='Check',
  [ValidateSet('standard','link')][string]$Template='standard',
  [switch]$ReuseAdminBuild
)
$ErrorActionPreference='Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$dir = Join-Path $root "_verify/demo-$Template"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$offset = [int]($Template -eq 'link')
$env:DEMO_DB_PORT = 34319+$offset
$env:DEMO_CACHE_PORT = 36319+$offset
$env:PORT = 30319+$offset
$env:HOST='127.0.0.1'
$env:HTTP_ADDR="127.0.0.1:$(18319+$offset)"
$env:DEMO_API_ORIGIN="http://$env:HTTP_ADDR"
$env:CORS_ORIGINS="http://127.0.0.1:$env:PORT"
$env:NUXT_PUBLIC_API_BASE="$env:DEMO_API_ORIGIN/api/v1"
$env:NUXT_PUBLIC_DEMO_CENTER='on'
$project="sunflower-$Template"
$compose=@('compose','-p',$project,'-f',"$PSScriptRoot/compose.yaml")
function Assert-NativeSuccess {
 if ($LASTEXITCODE -ne 0) { throw "执行失败 ($LASTEXITCODE)，请检查上方日志。" }
}
function Read-LocalSecret([string]$name) {
 $path="$dir/$name.xml"
 if (!(Test-Path $path)) {
   if ($Action -ne 'Install') { throw '请先在当前 Windows 账号执行 Install' }
   $value=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(20))+'a7Z'
   ConvertTo-SecureString -String $value -AsPlainText -Force | Export-Clixml $path
 }
 return [Net.NetworkCredential]::new('',(Import-Clixml $path)).Password
}
if (!$IsWindows) {throw '此入口依赖 Windows DPAPI'}
if ($Action -in 'CopyOperator','CopyPrincipal') {
 $name=if ($Action -eq 'CopyOperator') {'operator'} else {'principal'}
 Set-Clipboard -Value (Read-LocalSecret $name)
 Write-Host '初始密码已复制，粘贴后请清空剪贴板。'
 return
}
$env:DEMO_DB_PASSWORD=Read-LocalSecret 'database'
$env:MYSQL_DSN = '{0}:{1}@tcp(127.0.0.1:{2})/kindergarten_demo?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai' -f 'demo_runner', $env:DEMO_DB_PASSWORD, $env:DEMO_DB_PORT
$env:REDIS_ADDR="127.0.0.1:$env:DEMO_CACHE_PORT"
$env:REDIS_PASSWORD=$null
$env:JWT_SECRET=Read-LocalSecret 'tenant'
$env:JWT_PLATFORM_SECRET=Read-LocalSecret 'platform'
$env:WECHAT_TEACHER_APP_ID="demo_teacher_$Template"
$env:WECHAT_PARENT_APP_ID="demo_parent_$Template"
foreach ($key in 'WECHAT_TEACHER_SECRET','WECHAT_PARENT_SECRET','WECHAT_APP_ID','WECHAT_SECRET','OSS_ACCESS_KEY_ID','OSS_ACCESS_KEY_SECRET','OSS_BUCKET','OSS_ENDPOINT') {
 [Environment]::SetEnvironmentVariable($key,$null)
}
$env:CONFIG_PATH="$dir/demo.ini"
$env:GIN_MODE='release'
Set-Location "$root/server"
(Get-Content -Raw configs/app.ini.example).Replace('password = CHANGE_ME','password =') | Set-Content -Encoding utf8NoBOM $env:CONFIG_PATH
if ($Action -eq 'Stop') {
 foreach ($kind in 'web','api') {
  if (Test-Path "$dir/$kind.json") {
   $saved=Get-Content -Raw "$dir/$kind.json" | ConvertFrom-Json
   $proc=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
   if ($proc -and $proc.StartTime.Ticks -eq $saved.started) { Stop-Process -InputObject $proc }
  }
 }
 docker @compose stop
 Assert-NativeSuccess
 return
}
if ($Action -in 'Install','Start') {
 docker @compose up -d --wait
 Assert-NativeSuccess
}
if ($Action -eq 'Install') {
 if (Get-NetTCPConnection -LocalPort (18319+$offset) -State Listen -ErrorAction SilentlyContinue) { throw '请先停止本演示服务再更新' }
 go run ./cmd/demo guard
 Assert-NativeSuccess
 go run ./cmd/migrate up
 Assert-NativeSuccess
 $env:DEMO_ADMIN_PASSWORD=Read-LocalSecret 'operator'
 $env:DEMO_PRINCIPAL_PASSWORD=Read-LocalSecret 'principal'
 go run ./cmd/demo -template $Template init
 Assert-NativeSuccess
 $env:DEMO_ADMIN_PASSWORD=$null
 $env:DEMO_PRINCIPAL_PASSWORD=$null
 go run ./cmd/seedbase
 Assert-NativeSuccess
 go run ./cmd/demo prepare
 Assert-NativeSuccess
 go build -tags demo -o "$dir/api.exe" ./cmd/api
 Assert-NativeSuccess
 if ($ReuseAdminBuild) {
   if (!(Test-Path "$root/admin/.output/server/index.mjs")) {throw '请先执行一次完整安装'}
   return
 }
 Set-Location "$root/shared-design-tokens"
 npm.cmd ci --no-fund --no-audit --prefer-offline
 Assert-NativeSuccess
 Set-Location "$root/admin"
 npm.cmd ci --no-fund --no-audit --prefer-offline
 Assert-NativeSuccess
 npm.cmd run build
 Assert-NativeSuccess
 Write-Host '安装完成，请执行 Start'
 return
}
if ($Action -eq 'Test') {
 $env:DEMO_TEST_DSN=$env:MYSQL_DSN
 go test -count=1 -v ./internal/demo
 Assert-NativeSuccess
 return
}
go run ./cmd/demo check
Assert-NativeSuccess
if ($Action -eq 'Check') {return}
foreach ($port in (18319+$offset),(30319+$offset)) {
 if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "端口 $port 已占用" }
}
$api=Start-Process -FilePath "$dir/api.exe" -WindowStyle Hidden -WorkingDirectory "$root/server" -RedirectStandardOutput "$dir/api.log" -RedirectStandardError "$dir/api.err" -PassThru
@{id=$api.Id;started=$api.StartTime.Ticks} | ConvertTo-Json | Set-Content "$dir/api.json"
foreach ($key in 'MYSQL_DSN','DEMO_DB_PASSWORD','JWT_SECRET','JWT_PLATFORM_SECRET') { [Environment]::SetEnvironmentVariable($key,$null) }
$web=Start-Process -FilePath node -ArgumentList '.output/server/index.mjs' -WindowStyle Hidden -WorkingDirectory "$root/admin" -RedirectStandardOutput "$dir/web.log" -RedirectStandardError "$dir/web.err" -PassThru
@{id=$web.Id;started=$web.StartTime.Ticks} | ConvertTo-Json | Set-Content "$dir/web.json"
Start-Sleep 3
Invoke-RestMethod "$env:DEMO_API_ORIGIN/ready"
Write-Host "$env:CORS_ORIGINS/platform/login"
