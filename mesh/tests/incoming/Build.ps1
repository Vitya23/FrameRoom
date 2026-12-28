#Requires -Version 7.2
# Build two isolated test clients. No installation, phone access, or network.
param([Parameter(Mandatory)][string]$Sdk,[Parameter(Mandatory)][string]$OutDir,[switch]$DeviceChecks)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath "$PSScriptRoot/../../..").Path
$sdkPath=(Resolve-Path -LiteralPath $Sdk).Path
$stage=[IO.Directory]::CreateDirectory((Join-Path $OutDir ([Guid]::NewGuid().ToString('N')))).FullName
$jdk="$sdkPath/corretto/jdk17.0.21_1/bin"
$platform="$sdkPath/platform/android-35/android.jar"
foreach($dir in 'classes','dex'){[void][IO.Directory]::CreateDirectory("$stage/$dir")}
$files=foreach($name in 'RoomHost','IncomingNetwork','RoomTransport','LocalVpnLan','MeetNetwork'){"$root/mobile-android/src/$name.java"}
if($DeviceChecks){
    & "$PSScriptRoot/../host/LoopbackSources.ps1" -Root $root -Stage $stage
    $files+=@("$stage/Ticket.java","$stage/RoomPaths.java","$stage/RoomMeet.java","$PSScriptRoot/../host/HostChecks.java",
        "$PSScriptRoot/../host/PathChecks.java","$PSScriptRoot/../host/MeetChecks.java")
}else{
    $files+=@("$root/mesh/android/src/Ticket.java","$root/mobile-android/src/RoomPaths.java","$root/mobile-android/src/RoomMeet.java",
        "$PSScriptRoot/UsbHost.java")
}
foreach($name in 'MeshLink','Nat64','CellularRoute','SystemClat','VpnRoute'){$files+="$root/mesh/android/src/$name.java"}
& "$jdk/javac.exe" -encoding UTF-8 --release 11 '-g:none' -d "$stage/classes" -classpath $platform @files
if($LASTEXITCODE){throw 'Compile Android test'}
& "$jdk/jar.exe" cf "$stage/checks.jar" -C "$stage/classes" .
if($LASTEXITCODE){throw 'Package Android test'}
& "$jdk/java.exe" -cp "$sdkPath/tools/android-15/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib $platform --output "$stage/dex" "$stage/checks.jar"
if($LASTEXITCODE){throw 'Prepare Android test DEX'}
if($DeviceChecks){Write-Output $stage;return}
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /codepage:65001 /optimize+ /warnaserror+ /target:exe /platform:x64 /define:FRAMEROOM_DIAL_TEST "/out:$stage\UsbDial.exe" "$root\mesh\windows\Protocol.cs" "$root\src\ConnectDial.cs" "$root\src\ConnectHost.cs" "$root\src\ConnectPaths.cs" "$PSScriptRoot\UsbDial.cs"
if($LASTEXITCODE){throw 'Compile loopback-only Windows test'}
Write-Output $stage
