#Requires -Version 7.2
# Offline JVM tests. Use the same Corretto SDK as the Android build.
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
# The interop shim only resolves the Android parser symbol. These tests call
# the real Ticket.global and Ticket.vpnHost predicates on raw address bytes.
& "$jdk/javac.exe" -encoding UTF-8 --release 11 -d $stage "$mesh/android/src/Ticket.java" "$mesh/android/src/Nat64.java" "$mesh/tests/interop/InetAddresses.java" "$PSScriptRoot/Nat64Test.java"
if($LASTEXITCODE){throw 'NAT64 test compilation failed.'}
& "$jdk/java.exe" -cp $stage app.frameroom.mesh.Nat64Test
if($LASTEXITCODE){throw 'NAT64 tests failed.'}
