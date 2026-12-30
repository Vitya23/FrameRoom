#Requires -Version 7.2
# Local preview only. Keep OutDir private and reuse it to update the same Android installation.
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$WebRoot,
    [Parameter(Mandatory)][string]$OutDir,
    [switch]$MeshOnly,
    [switch]$Compact,
    [switch]$Hybrid,
    [string]$FirebaseConfig,
    [string]$PushEndpoint,
    [string]$FirebaseTools,
    [switch]$FirebaseOffline,
    [switch]$DirectMedia
)
$ErrorActionPreference='Stop'
if($Compact -and ($MeshOnly -or $Hybrid)){throw 'Choose a single client.'}
if($MeshOnly -and $Hybrid){throw 'Choose only one network mode.'}
$firebase=$PSBoundParameters.ContainsKey('FirebaseConfig') -or $PSBoundParameters.ContainsKey('PushEndpoint')
if($firebase -and (!$FirebaseConfig -or !$PushEndpoint -or $MeshOnly -or $Hybrid -or $Compact)){
    throw 'Firebase needs both -FirebaseConfig and -PushEndpoint in a full Android build.'
}
if(!$firebase -and ($FirebaseOffline -or $FirebaseTools -or $DirectMedia)){throw 'Specify -FirebaseConfig and -PushEndpoint to enable Firebase.'}
if(!$IsWindows){throw 'Local preview signing requires Windows DPAPI.'}
$Sdk=(Resolve-Path -LiteralPath $Sdk).Path
$WebRoot=(Resolve-Path -LiteralPath $WebRoot).Path
$output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$jdk=Join-Path $Sdk 'corretto/jdk17.0.21_1/bin'
$bt=Join-Path $Sdk 'tools/android-15'
$platform=Join-Path $Sdk 'platform/android-35/android.jar'
$qr=Join-Path $Sdk 'core-3.5.3.jar'
if((Get-FileHash -LiteralPath $qr).Hash -ne '8D8064C1636FDAEF7189DD9055C7D59950A8940A12F2293956446EC3C109FD82'){
    throw 'Expected ZXing Core 3.5.3'
}
function Invoke-CompanionTool($program) {
    & $program @args
    if($LASTEXITCODE){throw "Build failed at $program"}
}
function Test-WithinDirectory($root,$target){
    $relative=[IO.Path]::GetRelativePath($root,$target)
    return !([IO.Path]::IsPathRooted($relative) -or $relative -match '^\.\.(?:\\|/|$)')
}
if((Test-WithinDirectory (Split-Path $PSScriptRoot -Parent) $output) -or
   (Test-WithinDirectory $WebRoot $output) -or (Test-WithinDirectory $output $WebRoot)){
    throw 'Choose a private OutDir outside the checkout and separate from WebRoot.'
}
if(!(Test-Path -LiteralPath "$WebRoot/index.html" -PathType Leaf)){throw 'WebRoot must contain index.html'}
$stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
foreach($folder in 'classes','dex','assets/web'){[void][IO.Directory]::CreateDirectory("$stage/$folder")}
Copy-Item -LiteralPath "$PSScriptRoot/../android/ZXing-LICENSE.txt" -Destination "$stage/assets/"
# Only built client assets may enter the package. No source maps, symlinks or dot files.
$entries=Get-ChildItem -LiteralPath $WebRoot -Recurse -Force
foreach($item in $entries){
    $name=[IO.Path]::GetRelativePath($WebRoot,$item.FullName).Replace('\','/')
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unsupported link in WebRoot: $name"}
    if($item.PSIsContainer){continue}
    if($name -cne 'index.html' -and $name -cnotmatch '^(?:assets/(?:[a-zA-Z0-9_-]+/)*)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:css|js|svg|webp|png|woff2|ttf|txt|webmanifest)$'){
        throw "Unexpected file in WebRoot: $name"
    }
    if($MeshOnly -and $name -in 'vdoninja-sdk.js','mesh-vdo.js'){continue}
    $destination=Join-Path "$stage/assets/web" $name
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
    Copy-Item -LiteralPath $item.FullName -Destination $destination
}

# Install the top-frame message channel before application scripts, only in the APK.
$web="$stage/assets/web"
if(Test-Path -LiteralPath "$web/companion-port.js"){throw 'companion-port.js is reserved for the Android bridge'}
Copy-Item -LiteralPath "$PSScriptRoot/companion-port.js" -Destination "$web/companion-port.js"
$html=[IO.File]::ReadAllText("$web/index.html")
if($MeshOnly){
    $html=$html.Replace("connect-src 'self' wss://wss.vdo.ninja https://turnservers.vdo.ninja","connect-src 'self'").Replace('<script defer src="vdoninja-sdk.js"></script>','')
    if($html.Contains("vdo.ninja") -or $html.Contains("vdoninja-sdk")){throw 'Unexpected external signalling source'}
}
if(!$MeshOnly){
    $tag='<script defer src="mesh-meet.js"></script>'
    if(!$html.Contains($tag) -or !$html.Contains('vdoninja-sdk.js') -or !(Test-Path "$web/mesh-vdo.js") -or !(Test-Path "$web/vdoninja-sdk.js")){
        throw 'Incomplete hybrid client'
    }
    $html=$html.Replace($tag,'<script defer src="mesh-vdo.js"></script>'+$tag)
}
$mode=if($MeshOnly){'frameRoomMeshOnly'}else{'frameRoomHybrid'}
$mainFlag=if(!$MeshOnly -and !$Hybrid){"window.frameRoomFriends=true;`n"}else{''}
$bridge=[IO.File]::ReadAllText("$web/companion-port.js")
$manifest=[xml][IO.File]::ReadAllText("$PSScriptRoot/AndroidManifest.xml")
$displayVersion=$manifest.manifest.GetAttribute("versionName","http://schemas.android.com/apk/res/android")
if($displayVersion -notmatch '^\d+\.\d+\.\d+$'){throw 'Expected a numeric Android version'}
[IO.File]::WriteAllText("$web/companion-port.js","window.$mode=true;`n${mainFlag}window.frameRoomApkVersion='$displayVersion';`n"+$bridge,[Text.UTF8Encoding]::new($false))
$before=[regex]::Match($html,'(?i)<script\b|</head\s*>|<body\b')
if(!$before.Success){throw 'Expected a client index.html with a head, script or body.'}
$html=$html.Insert($before.Index,'<script src="/companion-port.js"></script>')
[IO.File]::WriteAllText("$web/index.html",$html,[Text.UTF8Encoding]::new($false))

if(!$MeshOnly -and !$Hybrid -and !$Compact){
    & "$PSScriptRoot/StageFull.ps1" -Web $web -Version $displayVersion
    foreach($file in 'ChatPoster.rules','ChatVideo.html','ChatVideo.rules','ChatVideoControls.html'){
        Copy-Item -LiteralPath "$PSScriptRoot/../src/$file" -Destination "$stage/assets/$file"
    }
}

$files=@((Get-ChildItem -LiteralPath "$PSScriptRoot/src" -Filter '*.java' -File).FullName)
# Same local Wi-Fi screen sender as the standalone Android companion.
# Its QR parser and one-way, pinned TLS transport are shared verbatim.
foreach($shared in 'Pair','Mirror'){
    $files+=(Resolve-Path -LiteralPath "$PSScriptRoot/../android/src/$shared.java").Path
}
# Reuse the same pinned TLS transport and route validation as the Mesh diagnostics APK.
foreach($shared in 'CellularRoute','MeshLink','Ticket','VpnRoute','Nat64','SystemClat'){
    $files+=(Resolve-Path -LiteralPath "$PSScriptRoot/../mesh/android/src/$shared.java").Path
}
if($firebase){
    if(!$FirebaseTools){$FirebaseTools=Join-Path $output 'firebase-tools'}
    $toolsPath=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($FirebaseTools)
    if((Test-WithinDirectory (Split-Path $PSScriptRoot -Parent) $toolsPath) -or (Test-WithinDirectory $WebRoot $toolsPath)){
        throw 'Keep the Gradle cache outside the checkout and web assets.'
    }
    $options=@{Sdk=$Sdk;Stage=$stage;Tools=$toolsPath;Sources=$files;FirebaseConfig=$FirebaseConfig;PushEndpoint=$PushEndpoint;Offline=$FirebaseOffline;DirectMedia=$DirectMedia}
    & "$PSScriptRoot/firebase-build/BuildFirebase.ps1" @options
}else{
    Invoke-CompanionTool "$bt/aapt2.exe" compile --dir "$PSScriptRoot/res" -o "$stage/res.zip"
    Invoke-CompanionTool "$bt/aapt2.exe" link -o "$stage/app.apk" -I $platform --manifest "$PSScriptRoot/AndroidManifest.xml" --java $stage "$stage/res.zip"
    Invoke-CompanionTool "$jdk/javac.exe" -encoding UTF-8 --release 11 '-g:none' -d "$stage/classes" -classpath "$platform;$qr" "$stage/app/frameroom/companion/R.java" @files
    Invoke-CompanionTool "$jdk/jar.exe" cf "$stage/classes.jar" -C "$stage/classes" .
    Invoke-CompanionTool "$jdk/java.exe" -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib $platform --output "$stage/dex" "$stage/classes.jar" $qr
    # aapt2 -A on Windows can emit literal backslashes for nested asset paths.
    # jar normalizes directory separators for Android AssetManager.
    Invoke-CompanionTool "$jdk/jar.exe" uf "$stage/app.apk" -C "$stage/dex" classes.dex -C $stage assets
    Invoke-CompanionTool "$bt/zipalign.exe" -f 4 "$stage/app.apk" "$stage/aligned.apk"
}

$key="$output/companion-preview.p12"
$secret="$output/companion-preview.dpapi"
if((Test-Path -LiteralPath $key) -and !(Test-Path -LiteralPath $secret)){throw 'Missing preview key password.'}
if(!(Test-Path -LiteralPath $secret)){
    $password=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secret
    $password=$null
}
$secure=Get-Content -LiteralPath $secret | ConvertTo-SecureString
try{
    $env:FR_COMPANION_PREVIEW=[Net.NetworkCredential]::new('preview',$secure).Password
    if(!(Test-Path -LiteralPath $key)){
        Invoke-CompanionTool "$jdk/keytool.exe" -genkeypair -storetype PKCS12 -keystore $key -alias companion '-storepass:env' FR_COMPANION_PREVIEW '-keypass:env' FR_COMPANION_PREVIEW -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=FrameRoom Companion Local Preview'
    }
    Invoke-CompanionTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" sign --ks $key --ks-key-alias companion --ks-pass env:FR_COMPANION_PREVIEW --out "$stage/signed.apk" "$stage/aligned.apk"
}finally{
    $env:FR_COMPANION_PREVIEW=$null
    $secure.Dispose()
}
Invoke-CompanionTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" verify --verbose "$stage/signed.apk"
Invoke-CompanionTool "$bt/zipalign.exe" -c 4 "$stage/signed.apk"
if($firebase){& "$PSScriptRoot/firebase-build/Verify.ps1" -Sdk $Sdk -Apk "$stage/signed.apk" -DirectMedia:$DirectMedia}
$archive=[IO.Compression.ZipFile]::OpenRead("$stage/signed.apk")
try{
    foreach($asset in (Get-ChildItem -LiteralPath "$stage/assets" -File -Recurse)){
        $entry=[IO.Path]::GetRelativePath($stage,$asset.FullName).Replace('\','/')
        if(!$archive.GetEntry($entry)){throw "Missing APK resource: $entry"}
    }
}finally{$archive.Dispose()}
Copy-Item -LiteralPath "$stage/signed.apk" -Destination "$output/FrameRoom-Mobile.apk"
Get-FileHash -LiteralPath "$output/FrameRoom-Mobile.apk"
