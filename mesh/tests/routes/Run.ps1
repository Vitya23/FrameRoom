#Requires -Version 7.2
# Offline tests. Pass the same SDK directory used by mobile-android/Build.ps1.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot/../../..").Path
$jdk=Join-Path (Resolve-Path -LiteralPath $Sdk).Path 'corretto/jdk17.0.21_1/bin'
$output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
$files=@("$repo/mobile-android/src/LocalVpnLan.java","$repo/mobile-android/src/RoomTransport.java","$repo/mobile-android/src/IncomingNetwork.java")
$files+=@("$repo/mobile-android/src/RoomMeet.java","$repo/mobile-android/src/MeetNetwork.java")
foreach($name in 'CellularRoute','Nat64','Ticket','VpnRoute'){
    $files+="$repo/mesh/android/src/$name.java"
}
foreach($dir in 'fixtures','checks'){
    $files+=@(Get-ChildItem -LiteralPath "$PSScriptRoot/$dir" -File -Filter '*.java' | Select-Object -ExpandProperty FullName)
}
& "$jdk/javac.exe" -encoding UTF-8 --release 11 -d $stage @files
if($LASTEXITCODE){throw 'Offline Android route tests failed to compile.'}
foreach($suite in 'RoomChecks','CellChecks','VpnChecks','TranslationChecks','IncomingChecks','LocalLanChecks','CombinedChecks','MeetNetworkChecks'){
    & "$jdk/java.exe" -cp $stage "app.frameroom.mesh.$suite"
    if($LASTEXITCODE){throw "$suite failed."}
}
