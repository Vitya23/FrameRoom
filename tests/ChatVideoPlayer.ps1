# Offline player contract tests after a desktop build. Never launch FrameRoom.
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$Work)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=[IO.Directory]::CreateDirectory($Work).FullName
& "$env:JAVA_HOME\bin\javac.exe" --release 11 -encoding UTF-8 -d $box "$root\mobile-android\src\ChatVideoSource.java" "$PSScriptRoot\ChatVideoSourceTest.java"
if($LASTEXITCODE){throw 'Cannot compile ChatVideoSourceTest'}
& "$env:JAVA_HOME\bin\java.exe" -cp $box app.frameroom.companion.ChatVideoSourceTest "$root\src" $box
if($LASTEXITCODE){throw 'Android player contract failed'}
$assembly=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes($Exe))
$source=$assembly.GetType('ChatVideoSource',$true)
$flags=[Reflection.BindingFlags]'NonPublic,Instance'
$ctor=$source.GetConstructors($flags)[0]
$allow=$source.GetMethod('Allows',$flags)
$html=$source.GetMethod('Html',$flags)
$file='https://cdn.discordapp.com/movie.webm?x=1&y=2'
$embed='https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83'
foreach($url in 'http://cdn.discordapp.com/a.mp4','https://127.0.0.1/a.webm','https://evil.cdn.discordapp.com/a.webm',
         'https://cdn.discordapp.com.evil.example/a.webm','https://cdn.discordapp.com/movie.webm#url',($file+'"')){
    try{$null=$ctor.Invoke(@('file',$url))}catch{
        if($_.Exception.GetBaseException() -is [System.ArgumentException]){continue}
        throw
    }
    throw "Invalid source accepted"
}
$direct=$ctor.Invoke(@('file',$file))
$frame=$ctor.Invoke(@('youtube',$embed))
if(!$allow.Invoke($direct,@($file)) -or $allow.Invoke($direct,@($file+'2')) -or $allow.Invoke($direct,@($embed))){throw 'Direct file scope'}
if(!$allow.Invoke($frame,@('https://a.googlevideo.com/a')) -or $allow.Invoke($frame,@('https://notyoutube.com/')) -or
    $allow.Invoke($frame,@('https://youtube.com:99/')) -or $allow.Invoke($frame,@('https://youtube.com.evil.example/'))){throw 'Embedding scope'}
foreach($kind in 'file','embed'){
    $page=if($kind -eq 'file'){$html.Invoke($direct,@())}else{$html.Invoke($frame,@())}
    [IO.File]::WriteAllText("$box\windows-$kind.html",$page)
    $other=[IO.File]::ReadAllText("$box\android-$kind.html")
    # Only the unique nonce and platform line endings can differ.
    if(($page.Replace("`r",'') -creplace '[a-f0-9]{32}','#') -cne ($other.Replace("`r",'') -creplace '[a-f0-9]{32}','#')){throw "Different $kind players"}
}
'PASS Windows player scopes and HTML parity'
node "$PSScriptRoot\ChatVideoPlayer.cjs" $box
if($LASTEXITCODE){throw 'Player integration failed'}
