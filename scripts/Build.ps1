#Requires -Version 7.2
[CmdletBinding()]
param([switch]$TestHost, [string]$TestVersion, [string]$TestPublicKey, [switch]$Desktop, [switch]$Installer, [string]$Iscc = 'ISCC.exe', [string]$PushEndpoint, [string]$MediaProject)
$ErrorActionPreference = 'Stop'
$pushOrigin=$null
if($PSBoundParameters.ContainsKey('PushEndpoint')){
    if($TestHost -or !$Desktop){throw 'Push requires the Windows desktop build.'}
    $endpoint=$PushEndpoint -creplace '/\z',''
    $uri=$null
    if($endpoint.Length -gt 512 -or $endpoint -cnotmatch '\Ahttps://[a-z0-9.-]+(:[0-9]{1,5})?\z' -or
       ![Uri]::TryCreate($endpoint,[UriKind]::Absolute,[ref]$uri) -or
       $uri.HostNameType -notin @('Dns','IPv4') -or $uri.Port -le 0 -or $uri.GetLeftPart([UriPartial]::Authority) -cne $endpoint){
        throw 'PushEndpoint must be a canonical HTTPS origin without /v1, credentials, query or fragment.'
    }
    $pushOrigin=$endpoint
}
if($PSBoundParameters.ContainsKey('MediaProject') -and
   (!$pushOrigin -or $MediaProject -cnotmatch '\A[a-z][a-z0-9-]{4,28}[a-z0-9]\z')){
    throw 'Direct attachment transfers require a pinned Firebase project ID and a push endpoint.'
}
$root = Split-Path $PSScriptRoot
Push-Location $root
try {
    $version = (Get-Content -Raw VERSION).Trim()
    if ($TestHost -and ($Desktop -or $Installer)) { throw 'Select a test host or the desktop build' }
    $output = 'dist/desktop'
    $key = 'src/public.xml'
    if ($TestHost) {
        $output = "test-output/$TestVersion"
        $version = $TestVersion
        $key = $TestPublicKey
    }
    if ($version -cnotmatch '^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$' -or
        [int]$Matches[1] -gt 65534 -or [int]$Matches[2] -gt 65534 -or [int]$Matches[3] -gt 65534) {
        throw 'Use a numeric version MAJOR.MINOR.PATCH'
    }
    $folder = [IO.Directory]::CreateDirectory((Join-Path $root $output)).FullName
    $exe = Join-Path $folder 'FrameRoom.exe'
    $compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if (!(Test-Path $compiler)) { throw 'Microsoft .NET Framework 4.8 is required' }
    $meta = Join-Path $folder 'AssemblyInfo.cs'
    @"
using System.Reflection;
[assembly: AssemblyTitle("FrameRoom")]
[assembly: AssemblyProduct("FrameRoom")]
[assembly: AssemblyCompany("FrameRoom")]
[assembly: AssemblyDescription("FrameRoom — показ экрана и комнаты для друзей")]
[assembly: AssemblyInformationalVersion("$version")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
"@ | Set-Content $meta -Encoding utf8BOM
    & ./scripts/BundleLumo.ps1
    . ./scripts/Capture.ps1
    & ./receiver/Build.ps1
    $opts = @("/resource:$native\Capture.dll,Capture.dll",'/r:System.Drawing.dll','/nologo','/codepage:65001','/optimize+','/platform:anycpu','/warnaserror+','/win32icon:src\FrameRoom.ico',
        '/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll',
        "/out:$exe","/resource:$key,public.xml",'/resource:app/index.html,index.html',
        '/resource:app/player.html,player.html','/resource:app/help.txt,help.txt')
    foreach ($file in 'icon.svg','panel.css','gallery.css','gallery.js','frames.js','mixer.css','mixer.js','pcm.js','lumo.css','desk.css','desk.js','voice-audio.js','voice-model.js','LICENSE-rnnoise.txt','voice-ui.js','voice-health.js','voice.js','voice.css','panel.js','watch.js','watch.css','profile-backup.js','profile.js','device-link.js','device-client.js','linked-devices.js','friend-network.js','friend-paths.js','mesh-routes.js','mesh-vdo.js','mesh-meet.js','connect-audio.js','connect.js','connect-ui.js','connect.css','circle.js',
        'security.js','security.css','room-media.js','hevc.js','native-player.js','native-preview.js','relay-codec.js','relay-plan.js','relay-wire.js','relay-timing.js','relay-rtp.js','relay-media.js','relay-settings.js',
        'avatar-detail.js','fr-document.js','fr-document-worker.js','LICENSE-pdfjs.txt','NOTICE-pdfjs.txt','quality.js','updates.js','updates.css','vdoninja-sdk.js','LICENSE-vdoninja.txt') {
        $opts += "/resource:app/stream/$file,stream/$file"
    }
    $opts += '/resource:app/stream/lumo-v3.js,stream/lumo-v3.js','/resource:app/stream/lumo-v3.css,stream/lumo-v3.css',
        '/resource:app/stream/call-security.js,stream/call-security.js'
    $assets = @('lumo.svg','pattern.svg','race.webp','film.webp','form.webp','night.webp','Onest-cyrillic.woff2',
        'Onest-latin.woff2','Lucide.txt','Onest.txt',
        'Manrope.ttf','Manrope.txt','avatar-guide.svg','skin-arcade.svg','skin-base.svg',
        'skin-coast.svg','skin-dawn.svg','skin-discord.svg','skin-orbit.svg','skin-pines.svg',
        'skin-winter.svg','wear-blossom.svg','wear-bolt.svg','wear-cat.svg','wear-crown.svg',
        'wear-fern.svg','wear-flowers.svg','wear-frost.svg','wear-glint.svg','wear-halo.svg',
        'wear-holly.svg','wear-knit.svg','wear-laser.svg','wear-leaves.svg','wear-lights.svg',
        'wear-petals.svg','wear-planet.svg','wear-sailor.svg','wear-santa.svg','wear-silver.svg',
        'wear-snow.svg','wear-sprout.svg','wear-stars.svg','wear-surf.svg','wear-wave.svg') + (0..15 | ForEach-Object { "face-$_.webp" })
    foreach ($file in $assets) {
        $opts += "/resource:app/stream/assets/$file,stream/assets/$file"
    }
    $opts += '/resource:app\stream\qrcode.js,stream/qrcode.js','/resource:app\stream\LICENSE-qr.txt,stream/LICENSE-qr.txt',
        '/resource:receiver\target\release\frameroom-air.exe,FrameRoom-Air.exe',
        '/resource:receiver\LICENSE.txt,stream/receiver.txt','/resource:app\stream\phone.js,stream/phone.js',
        '/resource:app\stream\airplay.js,stream/airplay.js','/resource:app\stream\phone.css,stream/phone.css'
    if ($TestHost) {
        & $compiler /nologo /optimize+ /warnaserror+ "/out:$folder\TestAdb.exe" 'tests\TestAdb.cs'
        if ($LASTEXITCODE) { throw 'Test bridge compilation failed' }
        $opts += '/target:winexe','/define:TEST','tests\TestFeed.cs'
    }
    else { $opts += '/target:winexe','/define:FRAMEROOM_HYBRID','/define:FRAMEROOM_FRIENDS' }
    if (!$TestHost -and (Test-Path -LiteralPath 'RELEASE.md')) {
        $opts += '/resource:RELEASE.md,release.md'
    }
    if (!$TestHost) { . ./scripts/Desktop.ps1 }
    if (!$TestHost) { $opts += 'mesh\windows\Protocol.cs','src\ConnectHost.cs','src\ConnectDial.cs','src\ConnectPaths.cs','src\ConnectMeet.cs','src\ConnectBridge.cs' }
    . ./scripts/Scrcpy.ps1
    & $compiler @opts $meta /r:System.Security.dll 'src\PanelHost.cs' 'src\CaptureHost.cs' 'src\PhoneHost.cs' 'src\AndroidHost.cs' 'src\ScrcpyHost.cs' 'src\WirelessDiscovery.cs' 'src\AndroidDns.cs' 'src\ProcessAudio.cs' 'src\ScreenAudio.cs' 'src\Updates.cs'
    if ($LASTEXITCODE) { throw 'Compilation failed' }
    Write-Host "FrameRoom $version  $exe"
    if ($Installer) {
        & $Iscc -q scripts/FrameRoom.iss
        if ($LASTEXITCODE) { throw 'Inno Setup compilation failed' }
        Write-Host "FrameRoom $version  $folder\FrameRoomSetup.exe"
    }
} finally { Pop-Location }
