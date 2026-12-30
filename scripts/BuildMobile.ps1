#Requires -Version 7.2
# Use a dedicated directory. Only companion resources are included.
param([Parameter(Mandatory)][string]$WebRoot)
$ErrorActionPreference='Stop'
$src=Join-Path $PSScriptRoot '../app'
$WebRoot=[IO.Path]::GetFullPath($WebRoot,(Get-Location).Path)
$assets=Join-Path $WebRoot 'assets'
[void][IO.Directory]::CreateDirectory($assets)
$files=@{
    'mobile'=@('index.html','mobile.js','mobile.css','client.js','local-profile.js')
    'mobile/vendor'=@('jsQR.js','LICENSE-jsQR.txt')
    'stream'=@('vdoninja-sdk.js','LICENSE-vdoninja.txt','call-security.js','device-link.js','profile-backup.js','profile.js','friend-network.js','friend-paths.js','mesh-routes.js','mesh-meet.js','mesh-vdo.js','voice-audio.js','voice-model.js','LICENSE-rnnoise.txt','connect-audio.js','connect.js','connect-ui.js','connect.css','qrcode.js','LICENSE-qr.txt')
    'stream/assets'=@('lumo.svg','pattern.svg','Onest-cyrillic.woff2','Onest-latin.woff2','Onest.txt','Lucide.txt') + @(0..15 | ForEach-Object { "face-$_.webp" })
}
$manifest=[Collections.Generic.List[string]]::new()
foreach($dir in $files.Keys){
    $dest=if($dir -eq 'stream/assets'){$assets}else{$WebRoot}
    foreach($name in $files[$dir]){
        $manifest.Add((Join-Path $dest $name))
    }
}
foreach($item in Get-ChildItem -LiteralPath $WebRoot -Force -Recurse){
    if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($item.FullName -ne $assets -and !$manifest.Contains($item.FullName))){
        throw 'Use a dedicated mobile web output directory'
    }
}
foreach($dir in $files.Keys){
    $dest=if($dir -eq 'stream/assets'){$assets}else{$WebRoot}
    foreach($name in $files[$dir]){
        Copy-Item -LiteralPath (Join-Path $src $dir $name) -Destination $dest
    }
}
Write-Host "FrameRoom Mobile ($($manifest.Count) files) $WebRoot"
