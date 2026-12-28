#Requires -Version 7.2
# Offline test. It never launches the UI or opens a listener beyond IPv4/IPv6 loopback.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
$mesh=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$jdk=Join-Path (Resolve-Path -LiteralPath $Sdk).Path 'corretto/jdk17.0.21_1/bin'
$csc="$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
$output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$relative=[IO.Path]::GetRelativePath((Split-Path -Parent $mesh),$output)
if(!$IsWindows -or !([IO.Path]::IsPathRooted($relative) -or $relative -match '^\.\.(?:\\|/|$)')){
    throw 'Run on Windows with a private OutDir outside the repository.'
}
foreach($tool in "$jdk/java.exe","$jdk/javac.exe",$csc){
    if(!(Test-Path -LiteralPath $tool -PathType Leaf)){throw "Missing compiler or runtime: $tool"}
}
$stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
# Android normally rejects loopback. Narrow the JVM test copy of Ticket to only
# 127.0.0.1 and ::1, with an independent numeric-only address shim enforcing the same rule.
$parser=[IO.File]::ReadAllText("$mesh/android/src/Ticket.java")
$guard='host.isLoopbackAddress()'
if(!$parser.Contains($guard) -or $parser.IndexOf($guard) -ne $parser.LastIndexOf($guard)){
    throw 'Ticket.java changed. Review the loopback-only test adapter.'
}
$parser=$parser.Replace($guard,'!host.isLoopbackAddress()')
# Only the test adapters may use a loopback-only FRM2 or FRM3 invitation. The production
# socket transports, framing, confirmation token and pin checks are unchanged.
$vpnGuard="if(vpn&&!vpnHost(ip))return null;"
if(!$parser.Contains($vpnGuard)){throw 'Review VPN destination guard'}
$parser=$parser.Replace($vpnGuard,'if(vpn&&!host.isLoopbackAddress())return null;')
$mobileGuard="if(cellular&&!global(ip))return null;"
if(!$parser.Contains($mobileGuard)){throw 'Review mobile destination guard'}
$parser=$parser.Replace($mobileGuard,'if(!host.isLoopbackAddress())return null;')
$parser=$parser.Replace('if(ip.length!=16||((ip[0]&0xe0)!=0x20&&(ip[0]&0xfe)!=0xfc))return null;', 'if((!cellular&&!vpn)||!"::1".equals(address))return null;')
[IO.File]::WriteAllText("$stage/Ticket.java",$parser,[Text.UTF8Encoding]::new($false))
$protocol=[IO.File]::ReadAllText("$mesh/windows/Protocol.cs")
$vpnListener='return !IPAddress.IsLoopback(ip)&&new Snapshot().Vpn(ip);'
if(!$protocol.Contains($vpnListener)){throw 'Review VPN listener guard'}
$protocol=$protocol.Replace($vpnListener,'return ip.Equals(IPAddress.Loopback)||ip.Equals(IPAddress.IPv6Loopback);')
$winGuard='return Kind(ip)=="public"&&new Snapshot().Mobile(ip);'
if(!$protocol.Contains($winGuard)){throw 'Review mobile listener guard'}
$protocol=$protocol.Replace($winGuard,'return ip.Equals(IPAddress.Loopback)||ip.Equals(IPAddress.IPv6Loopback);')
$protocol=$protocol.Replace('if(ip.Equals(IPAddress.Loopback))return "loopback";','if(IPAddress.IsLoopback(ip))return "loopback";')
[IO.File]::WriteAllText("$stage/Protocol.cs",$protocol,[Text.UTF8Encoding]::new($false))
& "$jdk/javac.exe" -encoding UTF-8 --release 11 '-g:none' -d $stage "$stage/Ticket.java" "$PSScriptRoot/InetAddresses.java" "$mesh/android/src/MeshLink.java" "$PSScriptRoot/InteropClient.java"
if($LASTEXITCODE){throw 'Interop client compilation failed.'}
& $csc /nologo /codepage:65001 /optimize+ /warnaserror+ /target:exe /platform:x64 "/out:$stage\InteropHost.exe" "$stage\Protocol.cs" "$mesh\windows\Mesh.cs" "$PSScriptRoot\InteropHost.cs"
if($LASTEXITCODE){throw 'Interop host compilation failed.'}
& "$stage/InteropHost.exe" "$jdk/java.exe"
if($LASTEXITCODE){throw 'Mesh interoperability test failed.'}
