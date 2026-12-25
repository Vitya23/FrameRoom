#Requires -Version 7.2
[CmdletBinding()]
param([switch]$TestHost, [string]$TestVersion, [string]$TestPublicKey)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
Push-Location $root
try {
    $version = (Get-Content -Raw VERSION).Trim()
    $output = 'dist'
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
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
"@ | Set-Content $meta -Encoding utf8BOM
    . ./scripts/Capture.ps1
    $addon = Join-Path $folder 'FrameRoom-tabs.zip'
    Compress-Archive -LiteralPath 'extension/manifest.json','extension/tabs.js' -DestinationPath $addon -Force
    $opts = @("/resource:$addon,stream/FrameRoom-tabs.zip","/resource:$native\Capture.dll,Capture.dll",'/r:System.Drawing.dll','/nologo','/codepage:65001','/optimize+','/platform:anycpu','/warnaserror+','/win32icon:src\FrameRoom.ico',
        '/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll',
        "/out:$exe","/resource:$key,public.xml",'/resource:app/index.html,index.html',
        '/resource:app/player.html,player.html','/resource:app/help.txt,help.txt')
    foreach ($file in 'icon.svg','panel.css','gallery.css','gallery.js','tabs.js','frames.js','mixer.css','mixer.js','pcm.js','lumo.css','desk.css','desk.js','panel.js','watch.js','watch.css','circle.js',
        'security.js','security.css','room-media.js','updates.js','updates.css','vdoninja-sdk.js','LICENSE-vdoninja.txt') {
        $opts += "/resource:app/stream/$file,stream/$file"
    }
    $assets = @('race.webp','film.webp','form.webp','night.webp','Onest-cyrillic.woff2',
        'Onest-latin.woff2','Lucide.txt','Onest.txt') + (0..15 | ForEach-Object { "face-$_.webp" })
    foreach ($file in $assets) {
        $opts += "/resource:app/stream/assets/$file,stream/assets/$file"
    }
    if ($TestHost) { $opts += '/target:winexe','/define:TEST','tests\TestFeed.cs' }
    else { $opts += '/target:winexe' }
    & $compiler @opts $meta 'src\PanelHost.cs' 'src\CaptureHost.cs' 'src\ProcessAudio.cs' 'src\ScreenAudio.cs' 'src\Updates.cs'
    if ($LASTEXITCODE) { throw 'Compilation failed' }
    Write-Host "FrameRoom $version  $exe"
} finally { Pop-Location }
