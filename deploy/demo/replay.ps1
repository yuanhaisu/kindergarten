#requires -Version 7.2
# Run from a source worktree. A separate input folder may contain the reviewed
# media/ and brand.webp only. No installation or caller database is needed.
param([string]$Assets, [switch]$CheckPhotos)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
if (!$Assets) { $Assets = Join-Path $root '_verify/demo-portrait-v1' }
$source = (Resolve-Path -LiteralPath $Assets).Path
if (!(Test-Path -LiteralPath "$source/media" -PathType Container) -or
    !(Test-Path -LiteralPath "$source/brand.webp" -PathType Leaf)) {
    throw '缺少写实素材目录或园标，请核对本机素材包。'
}
if ($CheckPhotos -and !(Test-Path -LiteralPath "$source/media/D13.png" -PathType Leaf)) {
    throw '照片联动复测需要含 D13 的完整图包。普通回放仍可单独生成。'
}
# Limit all changes to the child. Never echo service logs, SQL or local inputs.
$process = [Diagnostics.ProcessStartInfo]::new()
$process.FileName = (Get-Command go -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$process.WorkingDirectory = Join-Path $root 'server'
$process.UseShellExecute = $false
$process.RedirectStandardOutput = $true
$process.RedirectStandardError = $true
$process.Environment.Clear()
foreach ($key in 'PATH','SystemRoot','USERPROFILE','LOCALAPPDATA','APPDATA','HOME','TEMP','TMP','TMPDIR','GOPATH','GOCACHE','GOTMPDIR','GOROOT') {
    $value = [Environment]::GetEnvironmentVariable($key)
    if ($value) { $process.Environment[$key] = $value }
}
$process.Environment['GOPROXY'] = 'off'
$process.Environment['GOENV'] = 'off'
# Permit the Go 1.25 toolchain already cached by an older local launcher.
$process.Environment['GOTOOLCHAIN'] = 'auto'
$process.Environment['GOMAXPROCS'] = '2'
$process.Environment['TAOYUAN_REPLAY'] = '1'
$process.Environment['DEMO_PORTRAIT_DIR'] = Join-Path $source 'media'
$process.Environment['DEMO_PORTRAIT_LOGO'] = Join-Path $source 'brand.webp'
$test = if ($CheckPhotos) { '^TestPortraitFamilyPhotos$' } else { '^TestPortraitFamilyReplay$' }
foreach ($value in 'test','-mod=readonly','-tags','demo','-p','1','-count=1','-timeout','30m','-v','-run',$test,'./internal/demo') {
    $process.ArgumentList.Add($value)
}
Write-Host '正在校验本机图包并创建一次性数据库。请等待自动回收完成。'
$run = [Diagnostics.Process]::Start($process)
try {
    $log = $run.StandardOutput.ReadToEndAsync()
    $errors = $run.StandardError.ReadToEndAsync()
    $run.WaitForExit()
    $text = $log.GetAwaiter().GetResult()
    $diagnostic = $errors.GetAwaiter().GetResult()
    $required = if ($CheckPhotos) { '(?m)^--- PASS: TestPortraitFamilyPhotos ' } else { '(?m)^\s*--- PASS: TestPortraitFamilyReplay/fresh ' }
    if ($run.ExitCode -ne 0 -or $text -notmatch $required -or
        $text -notmatch 'disposable database (removed|absent)' -or
        (!$CheckPhotos -and $text -notmatch '(?m)offline replay (portrait-replay-[A-Z2-7]+)\s*$')) {
        if ($text -match 'could not verify disposable database ownership|disposable database cleanup failed') {
            throw '未能确认临时库已回收，请维护人员核实本次容器归属。不要清理其他实例。'
        }
        if ($diagnostic -match 'go.mod requires|toolchain|GOPROXY=off|module lookup disabled') {
            throw '需要准备 Go 1.25 工具链和本项目 Go 依赖的离线缓存。'
        }
        if ($text -match 'verified portrait logo required|核对写实素材|素材包') {
            throw '写实素材或园标校验未通过。请核对批准的原件。'
        }
        if ($text -match 'local Docker|disposable loopback|start disposable|local database readiness') {
            throw '请检查本机 Docker 引擎、mysql:8.0 镜像和回环地址端口。'
        }
        if ($text -match 'isolated migrate|isolated seedbase|prepare portrait|initialize disposable') {
            throw '临时库未能完成迁移或开园准备。请核对当前代码版本和依赖。'
        }
        if ($CheckPhotos) { throw '照片联动复测未通过，请核对图包、临时库和服务测试。' }
        throw '回放未生成。请检查图包指纹、Go 依赖缓存和本机 Docker，再核对临时库及服务测试结果。'
    }
    if ($CheckPhotos) {
        Write-Host '照片联动复测通过。已核对 4 张合影、2 张单人图及 7 位监护人的列表、详情和相册，临时库已回收。'
        return
    }
    $file = Join-Path $root "_verify/$($Matches[1])/小满的纸筒实验.html"
    if ((Get-Item -LiteralPath $file).Length -le 0) { throw '生成结果为空。' }
    Write-Host '服务验证完成，临时库已回收。仅供内部离线试讲，微信真机仍待验。'
    Write-Output $file
} finally {
    $run.Dispose()
}
