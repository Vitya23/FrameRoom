# Share the desktop assets. The linked account remains a separate view.
param([Parameter(Mandatory)][string]$Web,[Parameter(Mandatory)][string]$Version)
$ErrorActionPreference='Stop'
$app=(Resolve-Path "$PSScriptRoot/../app").Path
$dst="$Web/stream"
[void][IO.Directory]::CreateDirectory("$dst/assets")
$doc=[IO.File]::ReadAllText("$app/index.html")
& "$PSScriptRoot/../scripts/BundleLumo.ps1" -AndroidCss "$dst/lumo-v3.css"
$files=@('voice-model.js','LICENSE-rnnoise.txt','fr-document.js','fr-document-worker.js','LICENSE-pdfjs.txt','NOTICE-pdfjs.txt','frames.js','pcm.js','airplay.js','watch.css','LICENSE-vdoninja.txt','LICENSE-qr.txt')
foreach($match in [regex]::Matches($doc,'(?:src|href)="stream/([a-zA-Z0-9_.-]+\.(?:js|css|svg))[\?"]')){
    $files+=$match.Groups[1].Value
}
foreach($name in ($files|Sort-Object -Unique)){
    Copy-Item -LiteralPath "$app/stream/$name" -Destination "$dst/$name"
}
foreach($name in @('lumo.svg','pattern.svg','race.webp','film.webp','form.webp','night.webp','Onest-cyrillic.woff2','Onest-latin.woff2','Lucide.txt','Onest.txt',
        'Manrope.ttf','Manrope.txt','avatar-guide.svg','skin-arcade.svg','skin-base.svg',
        'skin-coast.svg','skin-dawn.svg','skin-discord.svg','skin-orbit.svg','skin-pines.svg',
        'skin-winter.svg','wear-blossom.svg','wear-bolt.svg','wear-cat.svg','wear-crown.svg',
        'wear-fern.svg','wear-flowers.svg','wear-frost.svg','wear-glint.svg','wear-halo.svg',
        'wear-holly.svg','wear-knit.svg','wear-laser.svg','wear-leaves.svg','wear-lights.svg',
        'wear-petals.svg','wear-planet.svg','wear-sailor.svg','wear-santa.svg','wear-silver.svg',
        'wear-snow.svg','wear-sprout.svg','wear-stars.svg','wear-surf.svg','wear-wave.svg')+(0..15|ForEach-Object{"face-$_.webp"})){
    Copy-Item -LiteralPath "$app/stream/assets/$name" -Destination "$dst/assets/$name"
}
$utf8=[Text.UTF8Encoding]::new($false)
$linked=[IO.File]::ReadAllText("$Web/index.html")
$linked=$linked.Replace('<script src="/companion-port.js"></script>','<script src="/linked-mode.js"></script><script src="/companion-port.js"></script>')
[IO.File]::WriteAllText("$Web/linked.html",$linked,$utf8)
[IO.File]::WriteAllText("$Web/linked-mode.js","window.frameRoomLinkedPanel=true;try{localStorage.setItem('fr-mobile-account','pc');}catch{}", $utf8)
$doc=$doc.Replace(" file:","").Replace('<title>FrameRoom · Комнаты</title>','<title>FrameRoom</title><script src="/android-port.js"></script>')
if(!$doc.Contains('src="/android-port.js"') -or !$doc.Contains('stream/lumo-v3.js') -or !$doc.Contains('stream/friend-paths.js')){throw 'Invalid full Android entry point'}
$port="window.frameRoomHybrid=true;"+[char]10+"window.frameRoomFriends=true;window.frameRoomAndroid=true;window.frameRoomFullMedia=true;window.frameRoomApkVersion='$Version';"+[char]10
[IO.File]::WriteAllText("$Web/android-port.js",$port+[IO.File]::ReadAllText("$PSScriptRoot/android-port.js"),$utf8)
[IO.File]::WriteAllText("$Web/index.html",$doc,$utf8)
foreach($name in 'mesh-vdo.js','friend-network.js','friend-paths.js','lumo-v3.js','voice.js','panel.js','call-security.js'){
    if(!(Test-Path -LiteralPath "$dst/$name")){throw "Missing $name"}
}