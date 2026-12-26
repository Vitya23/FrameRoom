# Run after a desktop build. WebView2 is isolated and can reach only test fixtures.
param([switch]$BuildOnly,[ValidateSet('both','shared','http')]$Mode='both')
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $folder=[IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output/preview-ui')).FullName
    foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
        Copy-Item -LiteralPath "dist/desktop/native/$dll" -Destination $folder -Force
    }
    # A partial class gives the fixture access to the private gallery and
    # native export. Leave production Request, Send and DLL verification intact.
    $source=[IO.File]::ReadAllText((Join-Path (Get-Location) 'src/CaptureHost.cs'))
    $localData='Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)'
    if(!$source.Contains($localData)){throw 'Check isolated CaptureHost cache path'}
    $source=$source.Replace('internal static class CaptureHost','internal static partial class CaptureHost').Replace($localData,'AppDomain.CurrentDomain.BaseDirectory')
    [IO.File]::WriteAllText("$folder\CaptureHost.cs",$source)
    $argsList=@('/nologo','/unsafe+','/codepage:65001','/warnaserror+','/optimize+','/platform:x64','/define:TEST;DESKTOP',
        '/r:System.Web.Extensions.dll','/resource:dist/desktop/native/Capture.dll,Capture.dll',
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$folder/Microsoft.Web.WebView2.Core.dll",
        "/r:$folder/Microsoft.Web.WebView2.WinForms.dll","/out:$folder/DesktopPreview.exe")
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @argsList "$folder\CaptureHost.cs" src\CaptureBridge.cs src\PreviewBridge.cs tests\DesktopPreview.cs
    if($LASTEXITCODE){throw 'Desktop preview harness did not build'}
    if(!$BuildOnly){
        $failed=@()
        foreach($transport in 'shared','http'){
            if($Mode -ne 'both' -and $Mode -ne $transport){continue}
            & "$folder\DesktopPreview.exe" $transport
            if($LASTEXITCODE){$failed+=$transport}
        }
        if($failed.Count){throw "Desktop preview integration failed ($failed)"}
    }
}finally{Pop-Location}
