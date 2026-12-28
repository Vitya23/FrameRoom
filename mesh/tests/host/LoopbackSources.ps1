# Emit isolated test sources, excluding every non-loopback address.
# These sources are only used by the JVM and app_process test harnesses.
param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][string]$Stage)
$ErrorActionPreference='Stop'
$ticket=[IO.File]::ReadAllText("$Root/mesh/android/src/Ticket.java")
$paths=[IO.File]::ReadAllText("$Root/mobile-android/src/RoomPaths.java")
$meet=[IO.File]::ReadAllText("$Root/mobile-android/src/RoomMeet.java")
if(!$ticket.Contains('private Ticket(') -or !$ticket.Contains('host.isLoopbackAddress()') -or
   !$paths.Contains('!ip.isLoopbackAddress()') -or !$meet.Contains('!ip.isLoopbackAddress()') -or
   !$ticket.Contains('cellular&&!global(ip)')){throw 'Review the loopback-only path fixture.'}
$ticket=$ticket.Replace('private Ticket(','Ticket(').Replace('host.isLoopbackAddress()','!host.isLoopbackAddress()')
$ticket=$ticket.Replace('cellular&&!global(ip)','cellular&&!host.isLoopbackAddress()')
$paths=$paths.Replace('!ip.isLoopbackAddress()','ip.isLoopbackAddress()')
$meet=$meet.Replace('!ip.isLoopbackAddress()','ip.isLoopbackAddress()')
[IO.File]::WriteAllText("$Stage/RoomMeet.java",$meet,[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText("$Stage/Ticket.java",$ticket,[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText("$Stage/RoomPaths.java",$paths,[Text.UTF8Encoding]::new($false))
