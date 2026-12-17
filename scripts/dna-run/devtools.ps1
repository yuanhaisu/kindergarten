param(
 [Parameter(Mandatory)][ValidateSet('teacher','parent')][string]$Side,
 [ValidateSet('status','maximize','open','restart')][string]$Action='status',
 [string]$Cli=$env:WECHAT_DEVTOOLS_CLI
)
$ErrorActionPreference='Stop'
if(!$Cli){throw 'Set WECHAT_DEVTOOLS_CLI to cli.bat'}
$Cli=(Resolve-Path -LiteralPath $Cli).Path
if((Split-Path $Cli -Leaf) -ne 'cli.bat'){throw 'Expected cli.bat'}
$exe=(Resolve-Path -LiteralPath (Join-Path (Split-Path $Cli) '微信开发者工具.exe')).Path
$project=(Resolve-Path -LiteralPath "$PSScriptRoot/../../$Side/dist/build/mp-weixin").Path
$port=if($Side -eq 'teacher'){9432}else{9460}
foreach($drive in @('C',(Get-Item -LiteralPath $project).PSDrive.Name) | Sort-Object -Unique){
 $free=(Get-PSDrive -Name $drive).Free
 Write-Output "$drive free GiB $([Math]::Round($free/1GB,2))"
 if($free -lt 1GB){Write-Warning "Low disk space $drive"}
}
if($Action -in 'open','restart'){
 & node "$PSScriptRoot/test-build.mjs" $Side --check-only
 if($LASTEXITCODE){throw 'build check failed'}
 if($Action -eq 'restart'){
   & $Cli close --project $project
   if($LASTEXITCODE){throw 'close failed'}
 }
 & $Cli auto --project $project --auto-port $port
 if($LASTEXITCODE){throw 'auto failed'}
}
if(!('DnaProjectWindows' -as [type])){
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DnaProjectWindows {
 public delegate bool WindowCallback(IntPtr h,IntPtr param);
 [DllImport("user32.dll")] public static extern bool EnumWindows(WindowCallback callback, IntPtr param);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder text,int count);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint processId);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int mode);
}
"@
}
$targetTitle=if($Side -eq 'teacher'){'幼儿园老师端'}else{'幼儿园家长端'}
$verifiedWindows=[System.Collections.Generic.List[IntPtr]]::new()
$callback=[DnaProjectWindows+WindowCallback]{
 param([IntPtr]$handle,[IntPtr]$data)
 if([DnaProjectWindows]::IsWindowVisible($handle)){
  $title=[Text.StringBuilder]::new(256)
  [void][DnaProjectWindows]::GetWindowText($handle,$title,256)
  if($title.ToString() -ceq $targetTitle){
   [uint32]$processId=0
   [void][DnaProjectWindows]::GetWindowThreadProcessId($handle,[ref]$processId)
   $appProcess=Get-Process -Id $processId -ErrorAction SilentlyContinue
   if($appProcess.Path -eq $exe){$verifiedWindows.Add($handle)}
  }
 }
 return $true
}

$deadline=[DateTime]::UtcNow.AddSeconds(20)
do {
 $verifiedWindows.Clear()
 [void][DnaProjectWindows]::EnumWindows($callback,[IntPtr]::Zero)
 if($verifiedWindows.Count -or $Action -in 'status','maximize'){break}
 Start-Sleep -Milliseconds 500
} while([DateTime]::UtcNow -lt $deadline)
if($verifiedWindows.Count -ne 1){throw "匹配 $targetTitle 的窗口数量为 $($verifiedWindows.Count)，未操作"}
$handle=$verifiedWindows[0]

if($Action -ne 'status' -and ![DnaProjectWindows]::IsZoomed($handle)){
 [void][DnaProjectWindows]::ShowWindow($handle,3)
 Start-Sleep -Milliseconds 800
 if(![DnaProjectWindows]::IsZoomed($handle)){throw 'maximize failed'}
}
Write-Output "$targetTitle port=$port maximized=$([DnaProjectWindows]::IsZoomed($handle))"
