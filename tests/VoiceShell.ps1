# Only call policy helpers in a private assembly copy. No entry point, window,
# microphone, key state, device session, process list or listener is opened.
param([string]$Assembly = (Join-Path $PSScriptRoot '../dist/desktop/FrameRoom.exe'))
$ErrorActionPreference = 'Stop'
$asm = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Assembly).Path))
$flags = [Reflection.BindingFlags]'NonPublic,Static'
$panel = $asm.GetType('PanelHost', $true)
$prefix = $panel.GetField('Prefix', $flags).GetValue($null)
$policy = $panel.GetMethod('DevicePolicy', $flags)
foreach ($suffix in '', 'index.html', 'player.html', '?alias', 'stream/voice.js') {
    $gate = if ($suffix) { '()' } else { '(self)' }
    $actual = $policy.Invoke($null, @($prefix + $suffix))
    if ($actual -cne "microphone=$gate, speaker-selection=$gate, camera=$gate, geolocation=()") {
        throw 'Unexpected HTTP media-device policy'
    }
}
$origin = 'http://127.0.0.1:57861'
$main = $origin + $prefix
$check = $asm.GetType('DesktopWindow', $true).GetMethod('VoiceRequest', $flags)
foreach ($uri in $main, $origin, "$origin/") {
    if (!$check.Invoke($null,@($main,$main,$uri,$true,$false))) {throw 'Microphone gesture rejected'}
    if (!$check.Invoke($null,@($main,$main,$uri,$false,$true))) {throw 'Device change during call rejected'}
    if ($check.Invoke($null,@($main,$main,$uri,$false,$false))) {throw 'Unsolicited microphone request'}
}
foreach ($other in "${main}index.html", "${main}player.html", "$origin/other/", 'https://example.invalid/',
        "http://127.0.0.1:57862$prefix", "http://localhost:57861$prefix", "http://127.0.0.1:57861@example.invalid$prefix") {
    if ($check.Invoke($null,@($main,$main,$other,$true,$true)) -or
        $check.Invoke($null,@($main,$other,$main,$true,$true)) -or
        $check.Invoke($null,@($other,$other,$other,$true,$true))) {throw 'Wrong microphone origin or document'}
}

# A game and its child share a launcher with FrameRoom. A WebView2 audio
# utility may have a separate parent. Neither parent may be captured.
$audio = $asm.GetType('ProcessAudio', $true)
$parents = [Collections.Generic.Dictionary[int,int]]::new()
$parents[7001]=0; $parents[$PID]=7001; $parents[7002]=$PID; $parents[7003]=7002
$parents[7007]=7001; $parents[7005]=7007
$parents[7010]=0; $parents[7011]=7010; $parents[7015]=7011; $parents[7013]=7010
$playing = [Collections.Generic.HashSet[int]]::new($parents.Keys)
$denied = [Collections.Generic.HashSet[int]]::new()
$audio.GetMethod('ProtectWebView',$flags).Invoke($null,(,[int[]](7002,7011)))
$audio.GetMethod('ProtectHosts',$flags).Invoke($null,(,$denied))
$manual = $audio.GetMethod('Eligible',$flags).Invoke($null,@($playing,$parents,$denied))
$screen = $audio.GetMethod('SelectRoots',$flags).Invoke($null,@($playing,$parents,$denied))
if (!$manual.SetEquals([int[]](7007,7005,7013))) {throw 'Unexpected manual mixer choices'}
if (!$screen.SetEquals([int[]](7007,7013))) {throw 'Unexpected monitor audio sources'}
Write-Host 'Voice shell OK: main-document permissions, device switch and process-tree isolation.'
