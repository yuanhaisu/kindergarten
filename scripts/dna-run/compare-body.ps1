param([Parameter(Mandatory)][string]$Before,[Parameter(Mandatory)][string]$After,[switch]$IgnoreClock)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
function Read-ScreenBody($imgPath,$digest){
  $path=(Resolve-Path -LiteralPath $imgPath).Path
  if ($digest -and (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $digest) {throw 'SHA mismatch'}
  $bmp=[System.Drawing.Bitmap]::new($path)
  try{
    if($bmp.Width -ne 390 -or $bmp.Height -ne 844){throw 'invalid viewport'}
    $data=$bmp.LockBits([System.Drawing.Rectangle]::new(0,0,390,844),[System.Drawing.Imaging.ImageLockMode]::ReadOnly,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    if($data.Stride -ne 1560){throw 'invalid stride'}
    $buf=[byte[]]::new(1560*844)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0,$buf,0,$buf.Length)
    $bmp.UnlockBits($data)
    # Compare all pixels except the simulated status-bar clock.
    if($IgnoreClock){foreach($y in 13..29){[Array]::Clear($buf,1560*$y+4*6,4*45)}}
    return [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($buf))
  }finally{$bmp.Dispose()}
}

$left=Read-ScreenBody $Before $null
$right=Read-ScreenBody $After $null
Write-Output "samePixels=$($left -eq $right) ignoreClock=$IgnoreClock"
if($left -ne $right){exit 1}
