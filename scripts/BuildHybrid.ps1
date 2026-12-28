#Requires -Version 7.2
# Isolated Mesh + VDO.Ninja preview. Run from the FrameRoom checkout. No installer, signing, launch or publish.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$WorkDir,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$repo=(Get-Location).Path
$work=[IO.Path]::GetFullPath($WorkDir,(Get-Location).Path)
if(!$IsWindows -or !(Test-Path -LiteralPath "$repo/scripts/Build.ps1" -PathType Leaf) -or
   !(Test-Path -LiteralPath "$repo/src/PanelHost.cs" -PathType Leaf)){
    throw 'Run from the Windows FrameRoom repository root.'
}
if([IO.Path]::GetRelativePath($repo,$work) -notmatch '^\.\.[\\/]'){
    throw 'The private work directory must be outside the repository.'
}
$cache='dist/webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg'
if((Get-FileHash -LiteralPath "$repo/$cache").Hash -cne 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'){
    throw 'Missing or unexpected pinned WebView2 SDK in the local cache.'
}
# Build the replacement map in memory first. Changes in expected code stop this script
# before a compiler can inadvertently use the installed application identity.
$edits=@{}
function Edit-PreviewSource([string]$File,[string]$From,[string]$To){
    if(!$edits.ContainsKey($File)){$edits[$File]=[IO.File]::ReadAllText("$repo/$File")}
    $value=$edits[$File]
    if(!$value.Contains($From)){throw "Unexpected source in $File. Review the preview patch before building."}
    $edits[$File]=$value.Replace($From,$To)
}
function Assert-PreviewScript([string]$File,[string]$Source){
    $parseErrors=$null
    [void][Management.Automation.Language.Parser]::ParseInput($Source,[ref]$null,[ref]$parseErrors)
    if($parseErrors.Count){throw "Invalid staged script $File $parseErrors"}
}

$build='scripts/Build.ps1'
Edit-PreviewSource $build ",'/define:FRAMEROOM_FRIENDS'" ''
Edit-PreviewSource $build "'FrameRoom.exe'" "'FrameRoom-Hybrid.exe'"
Edit-PreviewSource $build 'AssemblyTitle("FrameRoom")' 'AssemblyTitle("FrameRoom Mesh + VDO.Ninja")'
Edit-PreviewSource $build 'AssemblyProduct("FrameRoom")' 'AssemblyProduct("FrameRoom Mesh + VDO.Ninja")'
Edit-PreviewSource $build '& ./receiver/Build.ps1' '# No AirPlay in this preview.'
Edit-PreviewSource $build "'/resource:receiver\target\release\frameroom-air.exe,FrameRoom-Air.exe'," ''
Edit-PreviewSource $build "'src\AndroidHost.cs' 'src\ScrcpyHost.cs' 'src\WirelessDiscovery.cs' 'src\AndroidDns.cs'" ''
Edit-PreviewSource $build '. ./scripts/Scrcpy.ps1' '# No ADB or scrcpy in this preview.'
Edit-PreviewSource 'scripts/Desktop.ps1' 'Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$wv/$pkg" -OutFile $archive' "throw 'No WebView2 SDK in preview stage.'"
foreach($part in 'mesh\windows\Protocol.cs','src\ConnectHost.cs','src\ConnectDial.cs','src\ConnectPaths.cs','src\ConnectMeet.cs','src\ConnectBridge.cs'){
    if(!$edits[$build].Contains($part)){throw "Missing native transport in the build: $part"}
}
foreach($script in 'connect.js','connect-ui.js','connect-audio.js','mesh-routes.js','mesh-meet.js'){
    $file="app/stream/$script"
    if((Test-Path -LiteralPath "$repo/$file" -PathType Leaf) -and
       [IO.File]::ReadAllText("$repo/$file").Contains('127.0.0.1:57861')){
        Edit-PreviewSource $file '127.0.0.1:57861' '127.0.0.1:57864'
    }
}
foreach($script in $build,'scripts/Desktop.ps1'){Assert-PreviewScript $script $edits[$script]}

# The loopback port is also the durable WebView origin. Keep releases and the
# preview separate, including the strict checks on media and backup downloads.
Edit-PreviewSource 'src/PanelHost.cs' 'port=57861;' 'port=57864;'
Edit-PreviewSource 'src/PanelHost.cs' 'static void Run(string[] args){' 'static void Run(string[] args){ if(args.Length!=0)return;'
Edit-PreviewSource 'src/PanelHost.cs' 'ok[i]=RegisterHotKey(IntPtr.Zero,371+i,0x4006,(uint)(0x77+i));' 'ok[i]=false;'
Edit-PreviewSource 'src/PanelHost.cs' 'form.Text="FrameRoom";' 'form.Text="FrameRoom · Mesh + VDO.Ninja";'
Edit-PreviewSource 'src/PanelHost.cs' 'Закройте прежнее окно FrameRoom и повторите запуск через несколько секунд. Локальный порт приложения занят.' 'Локальный порт 57864 тестовой сборки занят. Закрывать основную версию не нужно.'
Edit-PreviewSource 'src/DesktopWindow.cs' 'window.frameRoomHevc=true;' 'window.frameRoomHybrid=true;window.frameRoomHevc=true;'
Edit-PreviewSource 'src/DesktopWindow.cs' '127.0.0.1:57861' '127.0.0.1:57864'
Edit-PreviewSource 'src/DesktopWindow.cs' 'Text="FrameRoom";Icon=icon;' 'Text="FrameRoom · Mesh + VDO.Ninja";Icon=icon;'
Edit-PreviewSource 'src/DesktopWindow.cs' '"Открыть FrameRoom"' '"Открыть FrameRoom Connect"'
Edit-PreviewSource 'src/DesktopWindow.cs' 'talkRegistered=RegisterHotKey(Handle,TalkShortcut,0x4002,0x20);' 'talkRegistered=false;'
Edit-PreviewSource 'src/DesktopWindow.cs' '"FrameRoom","WebView2"' '"FrameRoomConnectPreview","WebView2"'
Edit-PreviewSource 'src/DesktopRuntime.cs' '"FrameRoom","runtime"' '"FrameRoomConnectPreview","runtime"'
Edit-PreviewSource 'src/CaptureHost.cs' '"FrameRoom","graphics"' '"FrameRoomConnectPreview","graphics"'
Edit-PreviewSource 'src/FrameRoom.manifest' 'FrameRoom.Desktop' 'FrameRoom.ConnectPreview'
Edit-PreviewSource 'src/FrameRoom.manifest' '<description>FrameRoom</description>' '<description>FrameRoom Mesh + VDO.Ninja</description>'
Edit-PreviewSource 'src/DesktopWindow.cs' 'var environment=await CoreWebView2Environment.CreateAsync(null,profile);' @'
if(!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER"))||
                   !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")))
                    throw new InvalidOperationException();
                string parent=Path.GetDirectoryName(profile);
                if((Directory.Exists(parent)&&(File.GetAttributes(parent)&FileAttributes.ReparsePoint)!=0)||
                   (Directory.Exists(profile)&&(File.GetAttributes(profile)&FileAttributes.ReparsePoint)!=0))
                    throw new InvalidOperationException();
                var environment=await CoreWebView2Environment.CreateAsync(null,profile);
                if(!String.Equals(Path.GetFullPath(environment.UserDataFolder).TrimEnd('\\'),
                                  Path.GetFullPath(profile).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException();
'@

# Keep a distinct process and window AppUserModelID. Remove the registry code.
Edit-PreviewSource 'src/WindowsIntegration.cs' 'FrameRoom.Desktop' 'FrameRoom.ConnectPreview'
Edit-PreviewSource 'src/WindowsIntegration.cs' 'using Microsoft.Win32;' ''
Edit-PreviewSource 'src/WindowsIntegration.cs' 'const string Uninstall=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\"+AppId+"_is1";' ''
$boundary=$edits['src/WindowsIntegration.cs'].IndexOf('// An in-app update replaces', [StringComparison]::Ordinal)
if($boundary -lt 0){throw 'Review Windows integration.'}
$edits['src/WindowsIntegration.cs']=$edits['src/WindowsIntegration.cs'].Substring(0,$boundary)+'internal static void RefreshInstalledVersion(){} }'

# Keep the preview profile, origin, mutex and narrow CSP. Bundle the SDK
# locally. Neither the app nor this build downloads executable code.
$doc=[IO.File]::ReadAllText("$repo/app/index.html")
if(!$doc.Contains("connect-src 'self' wss://wss.vdo.ninja https://turnservers.vdo.ninja;") -or
    !$doc.Contains('stream/vdoninja-sdk.js') -or !$doc.Contains('stream/mesh-vdo.js')){
    throw 'Unexpected desktop signalling permissions'
}
$desktop=$edits['src/DesktopWindow.cs']
if(!$desktop.Contains('window.frameRoomHybrid=true;') -or
   !$desktop.Contains('"FrameRoomConnectPreview","WebView2"') -or
   !$desktop.Contains('http://127.0.0.1:57864') -or !$edits['src/PanelHost.cs'].Contains('port=57864;') -or
   !$edits['src/WindowsIntegration.cs'].Contains('FrameRoom.ConnectPreview.Running') -or
   $edits[$build].Contains('FRAMEROOM_DIAL_TEST')){
   throw 'Mesh preview identity or build flags changed'
}
if(![IO.File]::ReadAllText("$repo/app/stream/connect.js").Contains('e.canJoin===true') -or
   ![IO.File]::ReadAllText("$repo/app/stream/connect-ui.js").Contains('canJoin')){
   throw 'Incoming call UI is not ready'
}
# No updater, executable replacement, download/restart path or Android host in the EXE.
$edits['src/Updates.cs']=@'
using System;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Web.Script.Serialization;

internal static class Updates {
    internal const int MaxResumeSize=0;
    internal static byte[] Resource(string key){
        using(var file=Assembly.GetExecutingAssembly().GetManifestResourceStream(key))
        using(var data=new MemoryStream()){
            if(file==null)throw new FileNotFoundException(key);
            file.CopyTo(data);
            return data.ToArray();
        }
    }
    internal static string Request(string action,string target,string prefix,int port,Func<bool> idle,byte[] state,out bool restart){
        restart=false;
        if(action!="version")return "{\"error\":\"disabled\"}";
        var current=Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        return new JavaScriptSerializer().Serialize(new {current=current,recoverable=false});
    }
    internal static Socket Resume(ref string prefix,ref int port){return null;}
    internal static void Cleanup(){}
    internal static void Handoff(Socket server){throw new NotSupportedException();}
}
'@
$edits['src/PhoneHost.cs']=@'
using System;
using System.Net.Sockets;
using System.Text;
internal static class PhoneHost {
    internal static bool Running {get{return false;}}
    internal static byte[] Options(){return Encoding.UTF8.GetBytes("[]");}
    internal static byte[] AndroidAction(string key,Func<bool> alive){throw new NotSupportedException();}
    internal static void Receive(Socket socket,NetworkStream output,string request,Func<bool> alive){throw new NotSupportedException();}
}
'@
$edits['app/stream/updates.js']="'use strict'; window.setupUpdates=()=>{};"
foreach($file in 'hevc.js','native-player.js','native-preview.js','panel.js'){
    Edit-PreviewSource "app/stream/$file" '127.0.0.1:57861' '127.0.0.1:57864'
}
Edit-PreviewSource 'app/stream/panel.js' 'phoneAvailable:hasHost,' 'phoneAvailable:false,'
Edit-PreviewSource 'app/stream/desk.js' "show('showPhone',location.hostname==='127.0.0.1'&&!live&&!player&&!inRoom);" "show('showPhone',false);"

# Allow only source, notices and the pinned SDK package. No build directories, profile
# data, test scripts, signing keys, receiver binaries or published EXEs are copied.
$inputs=@(
    'VERSION','scripts/Build.ps1','scripts/Desktop.ps1','scripts/Capture.ps1','scripts/BundleLumo.ps1',
    'receiver/LICENSE.txt','mesh/windows/Protocol.cs','app/index.html','app/help.txt','app/player.html',$cache
)
$exclude='AndroidHost.cs','ScrcpyHost.cs','WirelessDiscovery.cs','AndroidDns.cs'
$inputs+=foreach($item in (Get-ChildItem -LiteralPath "$repo/src" -File)){
    if($item.Name -notin $exclude -and $item.Extension -in '.cs','.cpp','.h','.hlsl','.manifest','.ico','.xml'){
        "src/$($item.Name)"
    }
}
foreach($folder in 'app/stream','app/lumo'){
    $inputs+=foreach($item in (Get-ChildItem -LiteralPath "$repo/$folder" -File -Recurse)){

        if($item.Extension -in '.css','.js','.txt','.svg','.woff2','.webp'){
            [IO.Path]::GetRelativePath($repo,$item.FullName).Replace('\','/')
        }
    }
}
foreach($name in $edits.Keys){if($name -notin $inputs){throw "Missing staged input $name"}}
foreach($name in $inputs){
    $item=Get-Item -LiteralPath "$repo/$name"
    if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
        throw "Unsupported source link or directory: $name"
    }
    if($item.Extension -in '.cs','.js','.html','.manifest','.ps1'){
        $body=if($edits.ContainsKey($name)){$edits[$name]}else{[IO.File]::ReadAllText($item.FullName)}
        if($body -match '57861|57863|FrameRoom\.Desktop|FrameRoomDevicesPreview|FrameRoom\.DevicesPreview|Registry\.CurrentUser|Invoke-WebRequest|"FrameRoom","(?:runtime|graphics|WebView2|Android|AirPlay)"'){
            throw "Unexpected production reference in staged $name"
        }
        if($item.Extension -eq '.ps1'){Assert-PreviewScript $name $body}
    }
}
if($CheckOnly){
    Write-Host "Preview source checks passed for $($inputs.Count) inputs. No files written, build skipped."
    return
}

$stage=Join-Path $work ('hybrid-'+[Guid]::NewGuid().ToString('N').Substring(0,10))
if(Test-Path -LiteralPath $stage){throw 'Preview stage already exists.'}
[void][IO.Directory]::CreateDirectory($stage)
foreach($name in $inputs){
    $dest=Join-Path $stage $name
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
    if($edits.ContainsKey($name)){
        [IO.File]::WriteAllText($dest,$edits[$name],[Text.UTF8Encoding]::new($false))
    }else{
        Copy-Item -LiteralPath "$repo/$name" -Destination $dest
    }
}
Write-Host "Preview stage $stage"
& "$stage/scripts/Build.ps1" -Desktop
$exe=Join-Path $stage 'dist/desktop/FrameRoom-Hybrid.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'No preview EXE was built.'}
Write-Host "Preview only. Copy just the EXE. No installer was generated and nothing was launched."
Write-Output $exe
