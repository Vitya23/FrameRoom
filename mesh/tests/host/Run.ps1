#Requires -Version 7.2
# Offline test of Android's incoming TLS transport using the same SDK as the APK.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
$mesh=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$jdk=Join-Path (Resolve-Path -LiteralPath $Sdk).Path 'corretto/jdk17.0.21_1/bin'
$output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
& "$PSScriptRoot/LoopbackSources.ps1" -Root "$mesh/.." -Stage $stage
$files=@("$stage/Ticket.java","$mesh/tests/interop/InetAddresses.java",
    "$mesh/tests/routes/fixtures/JSONObject.java","$mesh/tests/routes/fixtures/JSONException.java",
    "$mesh/android/src/MeshLink.java","$mesh/../mobile-android/src/RoomHost.java",
    "$PSScriptRoot/RoomTransport.java","$PSScriptRoot/HostChecks.java","$stage/RoomPaths.java","$PSScriptRoot/PathChecks.java",
    "$stage/RoomMeet.java","$PSScriptRoot/MeetChecks.java")
& "$jdk/javac.exe" -encoding UTF-8 --release 11 -d $stage @files
if($LASTEXITCODE){throw 'RoomHost fixture compilation failed.'}
& "$jdk/java.exe" -cp $stage app.frameroom.mesh.HostChecks
if($LASTEXITCODE){throw 'RoomHost fixture failed.'}
& "$jdk/java.exe" -cp $stage app.frameroom.mesh.PathChecks
if($LASTEXITCODE){throw 'RoomPaths fixture failed.'}
& "$jdk/java.exe" -cp $stage app.frameroom.mesh.MeetChecks timed
if($LASTEXITCODE){throw 'RoomMeet fixture failed.'}
