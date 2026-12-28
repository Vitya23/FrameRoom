#Requires -Version 7.2
# Production parsing is tested without sockets. Transport tests bind loopback only.
param([Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$stage=[IO.Directory]::CreateDirectory((Join-Path $OutDir ([guid]::NewGuid().ToString('N')))).FullName
foreach($mode in 'production','loopback'){
    $opts=@('/nologo','/optimize+','/warnaserror+','/codepage:65001','/platform:x64',"/out:$stage\$mode.exe")
    if($mode -eq 'loopback'){$opts+='/define:FRAMEROOM_DIAL_TEST'}
    & $compiler @opts "$repo\mesh\windows\Protocol.cs" "$repo\src\ConnectHost.cs" "$repo\src\ConnectDial.cs" "$repo\src\ConnectPaths.cs" "$PSScriptRoot\ConnectDial.cs" "$PSScriptRoot\ConnectPaths.cs"
    if($LASTEXITCODE){throw "Compile failed ($mode)"}
    & "$stage\$mode.exe"
    if($LASTEXITCODE){throw "Test failed ($mode)"}
}
