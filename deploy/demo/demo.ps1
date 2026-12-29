#requires -Version 7.2
param(
  [ValidateSet('Install','Start','Check','Test','Stop','CopyOperator','CopyPrincipal','Inventory','Book')][string]$Action='Check',
  [ValidateSet('standard','link','taoyuan','portrait')][string]$Template='standard',
  [switch]$V1,
  [ValidatePattern('^[a-z][a-z0-9-]{0,18}[a-z0-9]$')][string]$Instance,
  [switch]$ReuseAdminBuild
)
$ErrorActionPreference='Stop'
if (!$IsWindows) {throw '此入口依赖 Windows DPAPI'}
$root = (Resolve-Path "$PSScriptRoot/../..").Path
if ($V1 -and $Template -ne 'portrait') {throw 'V1 仅用于独立写实样板'}
$templateName = if ($V1) { 'portrait-v1' } else { $Template }
if ($Instance) {
 if (!$V1 -or $Instance -cnotmatch '^[a-z][a-z0-9-]{0,18}[a-z0-9]$') {throw '重建须使用 -V1 和 2 到 20 位小写独立实例名'}
 $instanceName = "portrait-v1-$Instance"
} else { $instanceName = $templateName }
$dir = Join-Path $root "_verify/demo-$instanceName"
[void][IO.Directory]::CreateDirectory("$root/_verify")
if ($Action -in 'Install','Start','Stop','Test','Check','Inventory','Book') {
 try {
   $gate=[IO.File]::Open("$root/_verify/demo-lifecycle.lock",'OpenOrCreate','ReadWrite','None')
 } catch {throw '此工作树正在执行演示维护。请等待操作完成后再试。'}
}
# A call through & from an existing shell must not leak local configuration
# into the next command, including when a native command or startup fails.
$previousPath=Get-Location
$externalKeys=@('KINDERGARTEN_MINIAPP_PROFILE','CLIENTS_ENVIRONMENT','CLIENTS_RELEASE_DIRECTORY','CLIENTS_DEDICATED_DIRECTORY','WECHAT_CODE_ENV_VERSION','WECHAT_TEACHER_SECRET','WECHAT_PARENT_SECRET','WECHAT_APP_ID','WECHAT_SECRET','OSS_ACCESS_KEY_ID','OSS_ACCESS_KEY_SECRET','OSS_BUCKET','OSS_ENDPOINT','FACE_SECRET_ID','FACE_SECRET_KEY','FACE_ENABLED','FACE_PROVIDER','TENCENT_SECRET_ID','TENCENT_SECRET_KEY')
$previous=@{}
foreach ($key in $externalKeys + @('CONFIG_PATH','CORS_ORIGINS','DEMO_ADMIN_PASSWORD','DEMO_API_ORIGIN','DEMO_CACHE_PORT','DEMO_DB_PASSWORD','DEMO_DB_PORT','DEMO_PORTRAIT_DIR','DEMO_PORTRAIT_LOGO','DEMO_PRINCIPAL_PASSWORD','DEMO_TEST_DSN','DOCKER_HOST','GIN_MODE','HOST','HTTP_ADDR','JWT_PLATFORM_SECRET','JWT_SECRET','MYSQL_DSN','NITRO_HOST','NITRO_PORT','NITRO_SSL_CERT','NITRO_SSL_KEY','NITRO_UNIX_SOCKET','NODE_OPTIONS','NUXT_PUBLIC_API_BASE','NUXT_PUBLIC_DEMO_CENTER','NUXT_TELEMETRY_DISABLED','PORT','REDIS_ADDR','REDIS_PASSWORD','WECHAT_PARENT_APP_ID','WECHAT_TEACHER_APP_ID')) {
 $previous[$key]=[Environment]::GetEnvironmentVariable($key)
}
$globalLease=$null
$leaseHeld=$false
try {
if ($Action -in 'Install','Start','Stop','Test') {
 # Compose project names are shared by all checkouts on this host.
 $globalLease=[Threading.Mutex]::new($false,"Global\Sunflower-demo-$templateName")
 try { $leaseHeld=$globalLease.WaitOne(0) } catch [Threading.AbandonedMutexException] { $leaseHeld=$true }
 if (!$leaseHeld) {throw '另一工作树正在维护相同端口的演示实例，请稍后再试。'}
}
if ($Action -eq 'Install' -and !$ReuseAdminBuild) {
 # The web build belongs to this checkout, even across different templates.
 foreach ($file in (Get-ChildItem -Path "$root/_verify/demo-*/web.json" -File)) {
   $handle=Get-Content -Raw -LiteralPath $file.FullName | ConvertFrom-Json
   $worker=Get-Process -Id $handle.id -ErrorAction SilentlyContinue
   if ($worker -and $worker.StartTime.Ticks -eq $handle.started) {
     throw '同一工作树仍有演示使用管理端，请先停止服务，或核实版本后复用当前构建。'
   }
 }
}
$offset = @{standard=0;link=1;taoyuan=2;portrait=3}[$Template]
if ($V1) { $offset = 23 }
$env:DEMO_DB_PORT = 34319+$offset
$env:DEMO_CACHE_PORT = 36319+$offset
$env:PORT = 30319+$offset
$env:DEMO_PORTRAIT_DIR = if ($Template -eq 'portrait') { Join-Path $dir 'media' } else { $null }
$env:HOST='127.0.0.1'
$env:NITRO_HOST=$env:HOST
$env:NITRO_PORT=$env:PORT
$env:NITRO_UNIX_SOCKET=$null
$env:NITRO_SSL_CERT=$null
$env:NITRO_SSL_KEY=$null
$env:NUXT_TELEMETRY_DISABLED='1'
$env:NODE_OPTIONS=$null
$env:HTTP_ADDR="127.0.0.1:$(18319+$offset)"
$env:DEMO_API_ORIGIN="http://$env:HTTP_ADDR"
$env:CORS_ORIGINS="http://127.0.0.1:$env:PORT"
$env:NUXT_PUBLIC_API_BASE="$env:DEMO_API_ORIGIN/api/v1"
$env:NUXT_PUBLIC_DEMO_CENTER='on'
$project="sunflower-$instanceName"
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
function New-DemoApiBinary {
 # Stage the build beside the executable. A failed build must not launch an
 # older API or replace the last good binary with an incomplete one.
 $target=Join-Path $dir 'api.exe'
 $staged=Join-Path $dir ('api-'+[Guid]::NewGuid().ToString('N')+'.exe')
 try {
   go build -mod=readonly -tags demo -o $staged ./cmd/api
   Assert-NativeSuccess
   $built=Get-Item -LiteralPath $staged -Force
   if ($built.PSIsContainer -or $built.LinkType -or $built.Length -le 0) {throw '本机演示服务构建不完整。'}
   [IO.File]::Move($staged,$target,$true)
 } finally {
   if (Test-Path -LiteralPath $staged -PathType Leaf) {Remove-Item -LiteralPath $staged -Force}
 }
}
function Assert-ProjectOwnership {
 if ($env:DOCKER_HOST -and !$env:DOCKER_HOST.StartsWith('npipe:////./pipe/')) {throw '只允许本机 Docker Desktop。'}
 $endpoint=docker context inspect --format '{{(index .Endpoints "docker").Host}}'
 Assert-NativeSuccess
 if (!$endpoint -or !$endpoint.StartsWith('npipe:////./pipe/')) {throw '请切换到本机 Docker Desktop。'}
 $owners=@(docker ps --all --filter "label=com.docker.compose.project=$project" --format '{{.Label "com.docker.compose.project.working_dir"}}')
 Assert-NativeSuccess
 foreach ($owner in $owners) {
   if (!$owner -or [IO.Path]::GetFullPath($owner) -ne [IO.Path]::GetFullPath($PSScriptRoot)) {
     throw '同名演示项目归属于其他工作树，不启动或停止该项目。'
   }
 }
 $volumes=@(docker volume ls --filter "label=com.docker.compose.project=$project" --format '{{.Name}}')
 Assert-NativeSuccess
 if (($owners.Count -or $volumes.Count) -and !(Test-Path -LiteralPath "$dir/database.xml")) {
   throw '已有同名容器或卷但缺少本机密钥，请核实对应工作树。'
 }
}
if ($Action -in 'Install','Start','Stop') {Assert-ProjectOwnership}
if ((Test-Path -LiteralPath $dir) -and ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
 throw '演示目录不能使用符号链接或目录联接。'
}
if ($Action -in 'Install','Start','Test') {
 foreach ($port in (18319+$offset),(30319+$offset)) {
   if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "端口 $port 已占用，请先停止对应演示服务" }
 }
}
if ($Action -eq 'Install') {
 if ($Instance -and !(Test-Path -LiteralPath "$dir/database.xml" -PathType Leaf)) {
   # A missing database key is not proof of a new instance. Preserve all
   # existing content even when its Compose project has already disappeared.
   if (Test-Path -LiteralPath $dir) {throw '已有同名目录，无法确认实例归属。请恢复原密钥或选择全新实例名。'}
   $source="$root/_verify/demo-portrait-v1"
   $files=@('media/class.png','media/parents.png','media/R1.png') + @(2..12 | ForEach-Object { 'media/D{0:d2}.png' -f $_ })
   foreach ($extra in 'media/D13.png','brand.webp') {
     if (Test-Path -LiteralPath "$source/$extra") { $files+=$extra }
   }
   foreach ($file in $files) {
     if (!(Test-Path -LiteralPath "$source/$file" -PathType Leaf) -or
         ((Get-Item -LiteralPath "$source/$file" -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
       throw '请先核对原实例的素材包。'
     }
   }
   # Create without -Force and refuse overwrite even after a competing write.
   [void](New-Item -ItemType Directory -Path $dir)
   [void](New-Item -ItemType Directory -Path "$dir/media")
   foreach ($file in $files) { [IO.File]::Copy("$source/$file","$dir/$file",$false) }
 } else {
   [void][IO.Directory]::CreateDirectory($dir)
 }
}
$env:DEMO_PORTRAIT_LOGO=if ($V1 -and (Test-Path -LiteralPath "$dir/brand.webp")) {"$dir/brand.webp"} else {$null}
if ($Action -in 'CopyOperator','CopyPrincipal') {
 if (Test-Path -LiteralPath "$dir/enrollment.pending") {throw '首次开园未成功，请先检查并重试安装。'}
 $name=if ($Action -eq 'CopyOperator') {'operator'} else {'principal'}
 Set-Clipboard -Value (Read-LocalSecret $name)
 Write-Host '已复制本机保存的演示密码。手动改密后请以最新密码为准，粘贴后请清空剪贴板。'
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
foreach ($key in $externalKeys) {
 [Environment]::SetEnvironmentVariable($key,$null)
}
$env:CONFIG_PATH="$dir/demo.ini"
$env:GIN_MODE='release'
Set-Location "$root/server"
(Get-Content -Raw configs/app.ini.example).Replace('password = CHANGE_ME','password =').Replace('teacher_secret  = CHANGE_ME','teacher_secret  =').Replace('parent_secret   = CHANGE_ME','parent_secret   =') | Set-Content -Encoding utf8NoBOM $env:CONFIG_PATH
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
 $enrollment=go run -tags demo ./cmd/demo -template $Template guard
 Assert-NativeSuccess
 if ($enrollment -ceq 'enrolled') {
   foreach ($name in 'operator','principal') {
     if (!(Test-Path -LiteralPath "$dir/$name.xml" -PathType Leaf)) {
       throw '已开园，缺少本机加密登录文件。请恢复原文件，不会生成不匹配的密码。'
     }
   }
 } elseif ($enrollment -ceq 'empty') {
   'new' | Set-Content -LiteralPath "$dir/enrollment.pending"
 } else {throw '无法确认当前开园状态。'}
 go run ./cmd/migrate up
 Assert-NativeSuccess
 $env:DEMO_ADMIN_PASSWORD=Read-LocalSecret 'operator'
 $env:DEMO_PRINCIPAL_PASSWORD=Read-LocalSecret 'principal'
 go run -tags demo ./cmd/demo -template $Template init
 Assert-NativeSuccess
 $env:DEMO_ADMIN_PASSWORD=$null
 $env:DEMO_PRINCIPAL_PASSWORD=$null
 if (Test-Path -LiteralPath "$dir/enrollment.pending") {Remove-Item -LiteralPath "$dir/enrollment.pending"}
 if ($env:DEMO_PORTRAIT_LOGO) {
   go run -tags demo ./cmd/demo -template portrait brand
   Assert-NativeSuccess
 }
 go run ./cmd/seedbase
 Assert-NativeSuccess
 go run -tags demo ./cmd/demo -template $Template prepare
 Assert-NativeSuccess
 New-DemoApiBinary
 if ($ReuseAdminBuild) {
   if (!(Test-Path "$root/admin/.output/server/index.mjs")) {throw '请先执行一次完整安装'}
   return
 }
 foreach ($key in 'MYSQL_DSN','DEMO_DB_PASSWORD','JWT_SECRET','JWT_PLATFORM_SECRET') {
   [Environment]::SetEnvironmentVariable($key,$null)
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
if ($Action -eq 'Book') {
 if (!$V1) {throw '离线试讲册仅用于写实样板 V1'}
 $html=go run -tags demo ./cmd/demo -template portrait book
 Assert-NativeSuccess
 $html | Set-Content -Encoding utf8NoBOM "$dir/book.html"
 Write-Host "试讲册已保存到 $dir/book.html，仅供本机内部使用。"
 return
}
if ($Action -eq 'Inventory') {
 if ($Template -ne 'portrait') {throw '仅写实样板提供清单'}
 $inventory = go run -tags demo ./cmd/demo -template portrait inventory
 Assert-NativeSuccess
 $inventory | Set-Content -Encoding utf8NoBOM "$dir/inventory.json"
 Write-Host "清单已保存到 $dir/inventory.json"
 return
}
if ($Action -eq 'Test') {
 go run -tags demo ./cmd/demo -template $Template guard
 Assert-NativeSuccess
 $env:DEMO_TEST_DSN=$env:MYSQL_DSN
 go test -tags demo -count=1 -timeout 30m -v ./internal/demo
 Assert-NativeSuccess
 go test -count=1 -tags demo ./internal/app -run '^TestLocalIsolation'
 Assert-NativeSuccess
 return
}
# Only the read-only V1 report fans out across all 120 households here.
# Restore the original connection before building or launching any process.
$beforeCheck = $env:MYSQL_DSN
try {
 if ($V1) { $env:MYSQL_DSN = $beforeCheck + '&interpolateParams=true' }
 go run -tags demo ./cmd/demo -template $Template check
 Assert-NativeSuccess
} finally {
 $env:MYSQL_DSN = $beforeCheck
}
if ($Action -eq 'Check') {return}
# Health checks run from source. A previous portrait installation may still
# contain an older API, even when the database and reviewed kit are current.
if ($Action -eq 'Start' -and $Template -eq 'portrait') {New-DemoApiBinary}
$api=$null
$web=$null
try {
$api=Start-Process -FilePath "$dir/api.exe" -WindowStyle Hidden -WorkingDirectory "$root/server" -RedirectStandardOutput "$dir/api.log" -RedirectStandardError "$dir/api.err" -PassThru
@{id=$api.Id;started=$api.StartTime.Ticks} | ConvertTo-Json | Set-Content "$dir/api.json"
foreach ($key in 'MYSQL_DSN','DEMO_DB_PASSWORD','JWT_SECRET','JWT_PLATFORM_SECRET') { [Environment]::SetEnvironmentVariable($key,$null) }
$web=Start-Process -FilePath node -ArgumentList '.output/server/index.mjs' -WindowStyle Hidden -WorkingDirectory "$root/admin" -RedirectStandardOutput "$dir/web.log" -RedirectStandardError "$dir/web.err" -PassThru
@{id=$web.Id;started=$web.StartTime.Ticks} | ConvertTo-Json | Set-Content "$dir/web.json"
 $ready = $false
 foreach ($i in 1..30) {
   if ($api.HasExited -or $web.HasExited) {throw '进程提前退出，请查看本机诊断日志'}
   try {
     $null=Invoke-RestMethod "$env:DEMO_API_ORIGIN/ready" -TimeoutSec 2
     $page=Invoke-WebRequest "$env:CORS_ORIGINS/platform/login" -TimeoutSec 2 -MaximumRedirection 0
     if ($page.StatusCode -eq 200 -and !$api.HasExited -and !$web.HasExited) { $ready=$true; break }
   } catch { Start-Sleep 1 }
 }
 if (!$ready) {throw '演示入口未就绪，请核对进程和端口'}
} catch {
 foreach ($proc in $api,$web) { if ($proc -and !$proc.HasExited) { Stop-Process -InputObject $proc } }
 throw
}
Write-Host "$env:CORS_ORIGINS/platform/login"
} finally {
 if ($leaseHeld) { $globalLease.ReleaseMutex() }
 if ($globalLease) { $globalLease.Dispose() }
 if ($gate) { $gate.Dispose() }
 foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key]) }
 Set-Location -LiteralPath $previousPath.Path
}
