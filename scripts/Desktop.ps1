# Bundle the pinned SDK, its redistribution notices and the x64 encoder
# in FrameRoom.exe. The build intermediates never need to be distributed.
$wv = '1.0.4402.50'
$digest = 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
$cache = [IO.Directory]::CreateDirectory((Join-Path $root "dist/webview2/$wv")).FullName
$pkg = "microsoft.web.webview2.$wv.nupkg"
$archive = Join-Path $cache $pkg
if (!(Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$wv/$pkg" -OutFile $archive
}
if ((Get-FileHash -LiteralPath $archive).Hash -cne $digest) { throw 'Unexpected WebView2 SDK' }
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($file in 'lib/net462/Microsoft.Web.WebView2.Core.dll',
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll',
        'LICENSE.txt','NOTICE.txt') {
        $name = Split-Path $file -Leaf
        if ($file.EndsWith('.txt')) { $name = "WebView2-$name" }
        $target = Join-Path $native $name
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($file),$target,$true)
        if ($file.StartsWith('lib/')) { $opts += "/r:$target" }
        if ($file.EndsWith('.txt')) { $opts += "/resource:$target,stream/$name" }
        else { $opts += "/resource:$target,$name" }
    }
} finally { $zip.Dispose() }
$opts = @($opts | Where-Object { $_ -ne '/platform:anycpu' })
$opts += '/platform:x64','/define:DESKTOP','/unsafe+','src\DesktopWindow.cs','src\HevcBridge.cs','src\CaptureBridge.cs','src\DesktopRuntime.cs','src\ChannelDownload.cs'
$opts += 'src\WindowsIntegration.cs','/resource:src\FrameRoom.ico,FrameRoom.ico','/win32manifest:src\FrameRoom.manifest'
$opts += 'src\ChatPoster.cs','/resource:src\ChatPoster.rules,ChatPoster.rules'
$opts += 'src\ChatVideo.cs','/resource:src\ChatVideo.html,ChatVideo.html','/resource:src\ChatVideo.rules,ChatVideo.rules','/resource:src\ChatVideoControls.html,ChatVideoControls.html'
$opts += 'src\DesktopPanels.cs','/resource:src\DesktopPanel.html,DesktopPanel.html'
$opts += '/resource:app\lumo\noticeCards.css,noticeCards.css','/resource:app\lumo\noticeCards.js,noticeCards.js'
$opts += '/resource:src\Tray\actions.png,Tray/actions.png'
foreach($state in 'normal','news','live'){
    foreach($pixels in 16,20,24,32,40,48,64,96,128,256){
        $opts += "/resource:src\Tray\$state$pixels.png,Tray/$state$pixels.png"
    }
}
if($pushOrigin){
    # Pin the public origin and optional project at build time.
    $pushSource=Join-Path $folder 'PushConfig.cs'
    $mediaField=''
    if($MediaProject){
        $opts+='/define:FR_DIRECT_MEDIA'
        $mediaField='internal const string MediaProject="'+$MediaProject+'";'
    }
    [IO.File]::WriteAllText($pushSource,('internal static class PushConfig { internal const string Endpoint="'+$pushOrigin+'"; '+$mediaField+' }'))
    $opts+='/define:FRAMEROOM_PUSH','/r:System.Net.Http.dll','src\PushBridge.cs',$pushSource
}
# Windows chooses a hardware encoder from the local Media Foundation catalog.
& "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /LD /guard:cf /DUNICODE /D_UNICODE /permissive- @inc "/Fo$native\" src\Hevc.cpp src\HevcConvert.cpp /link @libs /DYNAMICBASE /NXCOMPAT /guard:cf "/IMPLIB:$native\Hevc.lib" "/OUT:$native\Hevc.dll" mfplat.lib mfuuid.lib ole32.lib oleaut32.lib strmiids.lib uuid.lib wmcodecdspuuid.lib d3d11.lib dxgi.lib
if ($LASTEXITCODE) { throw 'HEVC component compilation failed' }
$opts += "/resource:$native\Hevc.dll,Hevc.dll"
& "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /LD /guard:cf /DUNICODE /D_UNICODE /permissive- @inc "/Fo$native\Player.obj" src\Player.cpp /link @libs /DYNAMICBASE /NXCOMPAT /guard:cf "/IMPLIB:$native\Player.lib" "/OUT:$native\Player.dll" mfplat.lib mfuuid.lib ole32.lib oleaut32.lib strmiids.lib uuid.lib d3d11.lib dxgi.lib user32.lib
if ($LASTEXITCODE) { throw 'D3D11 player compilation failed' }
$opts += 'src\PlayerBridge.cs','src\PreviewBridge.cs',"/resource:$native\Player.dll,Player.dll"
