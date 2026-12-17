param([ValidateRange(1,2147483647)][int]$Transport)
$ErrorActionPreference='Stop'
$rows=@(& adb devices -l | Where-Object {$_ -match '^\S+\s+device\s'})
if($LASTEXITCODE){throw 'adb devices failed'}
if($Transport){$rows=@($rows | Where-Object {$_ -match "transport_id:$Transport(\s|$)"})}
if($rows.Count -ne 1 -or $rows[0] -notmatch 'transport_id:(\d+)'){throw 'Select exactly one authorized device with -Transport'}
$id=$Matches[1]
function Read-DeviceValue([string]$Command,[string]$Pattern){
 $data=& adb -t $id shell $Command
 if($LASTEXITCODE -or (($data -join [Environment]::NewLine) -notmatch $Pattern)){throw "Missing value for $Command"}
 return $Matches[1].Trim()
}
$info=[ordered]@{
 checkedAt=[DateTime]::UtcNow.ToString('o')
 model=Read-DeviceValue 'getprop ro.product.model' '^([^\r\n]+)'
 android=Read-DeviceValue 'getprop ro.build.version.release' '^([\d.]+)'
 wechat=Read-DeviceValue 'dumpsys package com.tencent.mm' 'versionName=([\d.]+)'
 screen=Read-DeviceValue 'wm size' 'Physical size: (\d+x\d+)'
 density=Read-DeviceValue 'wm density' 'Physical density: (\d+)'
 totalKiB=Read-DeviceValue 'cat /proc/meminfo' 'MemTotal:\s+(\d+)'
 availableKiB=Read-DeviceValue 'cat /proc/meminfo' 'MemAvailable:\s+(\d+)'
 freeData=Read-DeviceValue 'df -h /data' '(?m)^\S+\s+\S+\s+\S+\s+(\S+)\s+\d+%'
}
$dir=Join-Path $PSScriptRoot '../../_verify/dna-run'
[void][IO.Directory]::CreateDirectory($dir)
$json=$info | ConvertTo-Json
Set-Content -LiteralPath (Join-Path $dir 'device-preflight.json') -Value $json -Encoding utf8
Write-Output $json
