# Run after ChatVideoPlayer.ps1 created the local silent movie.
param([Parameter(Mandatory)][string]$Native,[Parameter(Mandatory)][string]$Work,[switch]$BuildOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$folder=[IO.Directory]::CreateDirectory($Work).FullName
if(!(Test-Path "$folder\movie.webm")){throw 'Run ChatVideoPlayer.ps1 first'}
foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
    Copy-Item -LiteralPath "$Native\$dll" -Destination $folder -Force
}
$opts=@('/nologo','/platform:x64','/warnaserror+','/codepage:65001','/r:System.Web.Extensions.dll',
    '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$folder\Microsoft.Web.WebView2.Core.dll",
    "/r:$folder\Microsoft.Web.WebView2.WinForms.dll","/out:$folder\ChatVideoDesktop.exe")
foreach($name in 'ChatPoster.rules','ChatVideo.html','ChatVideoControls.html','ChatVideo.rules'){$opts+="/resource:$root\src\$name,$name"}
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @opts "$root\src\ChatPoster.cs" "$root\src\ChatVideo.cs" "$PSScriptRoot\ChatVideoDesktop.cs"
if($LASTEXITCODE){throw 'Player fixture did not compile'}
if(!$BuildOnly){
    & "$folder\ChatVideoDesktop.exe"
    if($LASTEXITCODE){throw 'WebView2 video fixture failed'}
}
