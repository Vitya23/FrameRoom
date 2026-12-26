# Run from a checkout after a desktop build. Synthetic NV12 only.
param([switch]$Video)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $folder=[IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output/capture-bench')).FullName
    $native='dist/desktop/native'
    foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
        Copy-Item -LiteralPath (Join-Path $native $dll) -Destination $folder -Force
    }
    $argsList=@('/nologo','/unsafe+','/codepage:65001','/warnaserror+','/optimize+','/platform:x64',
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$folder/Microsoft.Web.WebView2.Core.dll",
        "/r:$folder/Microsoft.Web.WebView2.WinForms.dll","/out:$folder/SharedCapture.exe")
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @argsList src\CaptureBridge.cs tests\SharedCapture.cs
    if($LASTEXITCODE){throw 'Shared capture harness did not build'}
    if($Video){& "$folder/SharedCapture.exe" --video}
    else{& "$folder/SharedCapture.exe"}
    if($LASTEXITCODE){throw 'Shared capture harness failed'}
} finally {Pop-Location}
