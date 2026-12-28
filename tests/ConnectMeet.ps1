#Requires -Version 7.2
# Standalone UDP transport tests. No phone, account, or external connection.
param([Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$stage=[IO.Directory]::CreateDirectory((Join-Path $OutDir ([guid]::NewGuid().ToString('N')))).FullName
foreach($mode in 'production','mesh','loopback','mesh-loopback'){
    $opts=@('/nologo','/optimize+','/warnaserror+','/codepage:65001','/platform:x64',"/out:$stage\$mode.exe")
    if($mode.StartsWith('mesh')){$opts+='/define:FRAMEROOM_MESH_ONLY'}
    if($mode.EndsWith('loopback')){$opts+='/define:FRAMEROOM_DIAL_TEST'}
    & $compiler @opts "$repo\mesh\windows\Protocol.cs" "$repo\src\ConnectHost.cs" "$repo\src\ConnectDial.cs" "$repo\src\ConnectPaths.cs" "$repo\src\ConnectMeet.cs" "$PSScriptRoot\ConnectMeet.cs"
    if($LASTEXITCODE){throw "Compile failed ($mode)"}
    & "$stage\$mode.exe"
    if($LASTEXITCODE){throw "Test failed ($mode)"}
}
