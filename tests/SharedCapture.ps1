# Run from a checkout after a desktop build. Synthetic NV12 only.
param([switch]$Video,[switch]$Direct,[switch]$Hevc,[switch]$Jitter,[switch]$NativePlayer,[switch]$Long,
    [ValidateSet(2700,14000)][int]$RecoveryRate,[switch]$Adaptive,[switch]$RepairPair,[switch]$LiveProfile)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    if($RecoveryRate -and (!$NativePlayer -or $Hevc -or $Direct)){throw 'Use -RecoveryRate with -NativePlayer and H.264'}
    if($Adaptive -and (!$NativePlayer -or $Hevc -or $Direct -or $RecoveryRate)){throw 'Use -Adaptive with -NativePlayer and H.264'}
    if($RepairPair -and (!$NativePlayer -or !$Hevc -or $Direct)){throw 'Use -RepairPair with -NativePlayer -Hevc'}
    if($LiveProfile -and (!$NativePlayer -or $Direct -or $Adaptive -or $RecoveryRate -or $RepairPair)){throw 'Use -LiveProfile with -NativePlayer and optionally -Hevc'}
    $folder=[IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output/capture-bench')).FullName
    $native='dist/desktop/native'
    foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
        Copy-Item -LiteralPath (Join-Path $native $dll) -Destination $folder -Force
    }
    if($Hevc){Copy-Item -LiteralPath (Join-Path $native 'Hevc.dll') -Destination $folder -Force}
    $argsList=@('/nologo','/unsafe+','/codepage:65001','/warnaserror+','/optimize+','/platform:x64',
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$folder/Microsoft.Web.WebView2.Core.dll",
        "/r:$folder/Microsoft.Web.WebView2.WinForms.dll","/out:$folder/SharedCapture.exe")
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @argsList src\CaptureBridge.cs src\HevcBridge.cs src\PlayerBridge.cs tests\SharedCapture.cs
    if($LASTEXITCODE){throw 'Shared capture harness did not build'}
    if($NativePlayer){
        Copy-Item -LiteralPath (Join-Path $native 'Player.dll') -Destination $folder -Force
        $flags=@('--video','--player')
        if($RecoveryRate){$flags+="--recovery-$RecoveryRate"}
        if($Adaptive){$flags+='--adaptive'}
        if($RepairPair){$flags+='--repair-pair'}
        if($LiveProfile){$flags+='--live-profile'}
        if($Long){$flags+='--long'}
        if($Hevc){$flags+='--hevc'}
        if($Jitter){$flags+='--jitter'}
        & "$folder/SharedCapture.exe" @flags
    }
    elseif($Hevc -and $Jitter){& "$folder/SharedCapture.exe" --video --hevc --jitter}
    elseif($Hevc){& "$folder/SharedCapture.exe" --video --hevc}
    elseif($Direct){& "$folder/SharedCapture.exe" --video --direct}
    elseif($Video){& "$folder/SharedCapture.exe" --video}
    else{& "$folder/SharedCapture.exe"}
    if($LASTEXITCODE){throw 'Shared capture harness failed'}
} finally {Pop-Location}
