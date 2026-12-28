#Requires -Version 7.2
# Assemble only the two-device lab, without the profile, friends or VDO.Ninja SDK.
param([Parameter(Mandatory)][string]$WebRoot)
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot 'web'
$stream=Join-Path $PSScriptRoot '../app/stream'
$target=[IO.Path]::GetFullPath($WebRoot,(Get-Location).Path)
$dirs=@{
    $source=@('index.html','style.css','ui.js')
    $stream=@('call-security.js','qrcode.js','LICENSE-qr.txt')
    (Join-Path $stream 'assets')=@('lumo.svg','pattern.svg','Onest-cyrillic.woff2','Onest-latin.woff2','Onest.txt','Lucide.txt')
}
$allow=@('assets','mesh.js')
foreach($dir in $dirs.Keys){
    foreach($name in $dirs[$dir]){
        $rel=if((Split-Path $dir -Leaf) -eq 'assets'){"assets/$name"}else{$name}
        $allow+=$rel
        if(!(Test-Path -LiteralPath (Join-Path $dir $name) -PathType Leaf)){ throw "Missing resource $name" }
    }
}
if(Test-Path -LiteralPath $target){
    foreach($item in @(Get-Item -LiteralPath $target -Force)+@(Get-ChildItem -LiteralPath $target -Recurse -Force)){
        $path=[IO.Path]::GetRelativePath($target,$item.FullName).Replace('\','/')
        if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($path -ne '.' -and $path -cnotin $allow)){
            throw 'Provide a dedicated Mesh output directory'
        }
    }
}
$assets=[IO.Directory]::CreateDirectory((Join-Path $target 'assets')).FullName
foreach($dir in $dirs.Keys){
    $dest=if((Split-Path $dir -Leaf) -eq 'assets'){$assets}else{$target}
    foreach($name in $dirs[$dir]){Copy-Item -LiteralPath (Join-Path $dir $name) -Destination $dest}
}
$parts=@(
    [IO.File]::ReadAllText((Join-Path $stream 'mesh-routes.js'))
    foreach($name in 'link','probes','lab','mesh'){
        [IO.File]::ReadAllText((Join-Path $source "$name.js"))
    }
)
$bundle="(()=>{`n'use strict';`n" + ($parts -join "`n") + "`n})();`n"
[IO.File]::WriteAllText((Join-Path $target 'mesh.js'),$bundle,[Text.UTF8Encoding]::new($false))
Write-Host "FrameRoom Mesh web resources: $target"
