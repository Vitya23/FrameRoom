# Uses the desktop build's WebView2 assemblies, without loading a web profile.
param([Parameter(Mandatory)][string]$Native,[Parameter(Mandatory)][string]$Work,[switch]$BuildOnly,[switch]$Notices)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$fixture=if($Notices){'DesktopNotices'}else{'DesktopCaption'}
$folder=[IO.Directory]::CreateDirectory($Work).FullName
foreach($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'){
    Copy-Item -LiteralPath "$Native\$dll" -Destination $folder -Force
}
$opts=@('/nologo','/unsafe+','/platform:x64','/warnaserror+','/codepage:65001','/main:DesktopWindow',
    '/define:DESKTOP;FRAMEROOM_FRIENDS;FRAMEROOM_HYBRID','/r:System.Security.dll','/r:System.Web.Extensions.dll',
    '/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$folder\Microsoft.Web.WebView2.Core.dll",
    "/r:$folder\Microsoft.Web.WebView2.WinForms.dll","/out:$folder\$fixture.exe",
    "/win32manifest:$root\src\FrameRoom.manifest","/resource:$root\src\Tray\actions.png,Tray/actions.png",
    "/resource:$root\app\stream\assets\Manrope.ttf,stream/assets/Manrope.ttf")
if($Notices){
    Copy-Item -LiteralPath "$Native\WebView2Loader.dll" -Destination $folder -Force
    $opts+="/resource:$root\src\DesktopPanel.html,DesktopPanel.html"
    $opts+="/resource:$root\app\lumo\noticeCards.css,noticeCards.css","/resource:$root\app\lumo\noticeCards.js,noticeCards.js"
}
$sources=Get-ChildItem -LiteralPath "$root\src" -Filter '*.cs' -File | Where-Object Name -ne 'PushBridge.cs'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @opts $sources.FullName "$root\mesh\windows\Protocol.cs" "$PSScriptRoot\$fixture.cs"
if($LASTEXITCODE){throw "$fixture did not compile"}
if(!$BuildOnly){
    & "$folder\$fixture.exe"
    if($LASTEXITCODE){throw "$fixture checks failed"}
}
