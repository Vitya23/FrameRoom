#Requires -Version 7.2
# Local preview only. Keep OutDir private and reuse it to update the same Android installation.
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$WebRoot,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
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
function Invoke-MeshTool($program) {
    & $program @args
    if($LASTEXITCODE){throw "Build failed at $program"}
}
function Test-WithinDirectory($root,$target){
    $relative=[IO.Path]::GetRelativePath($root,$target)
    return !([IO.Path]::IsPathRooted($relative) -or $relative -match '^\.\.(?:\\|/|$)')
}
if((Test-WithinDirectory (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) $output) -or
   (Test-WithinDirectory $WebRoot $output) -or (Test-WithinDirectory $output $WebRoot)){
    throw 'Choose a private OutDir outside the checkout and separate from WebRoot.'
}
if(!(Test-Path -LiteralPath "$WebRoot/index.html" -PathType Leaf)){throw 'WebRoot must contain index.html'}
$stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
foreach($folder in 'classes','dex','assets/web'){[void][IO.Directory]::CreateDirectory("$stage/$folder")}
Copy-Item -LiteralPath "$PSScriptRoot/../../android/ZXing-LICENSE.txt" -Destination "$stage/assets/"
# Only built client assets may enter the package. No source maps, symlinks or dot files.
$entries=Get-ChildItem -LiteralPath $WebRoot -Recurse -Force
foreach($item in $entries){
    $name=[IO.Path]::GetRelativePath($WebRoot,$item.FullName).Replace('\','/')
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unsupported link in WebRoot: $name"}
    if($item.PSIsContainer){continue}
    if($name -cne 'index.html' -and $name -cnotmatch '^(?:assets/(?:[a-zA-Z0-9_-]+/)*)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:css|js|svg|webp|png|woff2|txt|webmanifest)$'){
        throw "Unexpected file in WebRoot: $name"
    }
    $destination=Join-Path "$stage/assets/web" $name
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
    Copy-Item -LiteralPath $item.FullName -Destination $destination
}

# Only the private APK copy gets the Android WebMessagePort facade.
$web="$stage/assets/web"
if(Test-Path -LiteralPath "$web/mesh-port.js"){throw 'mesh-port.js is reserved for the Android bridge'}
Copy-Item -LiteralPath "$PSScriptRoot/mesh-port.js" -Destination "$web/mesh-port.js"
$html=[IO.File]::ReadAllText("$web/index.html")
$before=[regex]::Match($html,'(?i)<script\b|</head\s*>|<body\b')
if(!$before.Success){throw 'Expected a client index.html with a head, script or body.'}
$html=$html.Insert($before.Index,'<script src="/mesh-port.js"></script>')
[IO.File]::WriteAllText("$web/index.html",$html,[Text.UTF8Encoding]::new($false))

Invoke-MeshTool "$bt/aapt2.exe" compile --dir "$PSScriptRoot/res" -o "$stage/res.zip"
Invoke-MeshTool "$bt/aapt2.exe" link -o "$stage/app.apk" -I $platform --manifest "$PSScriptRoot/AndroidManifest.xml" --java $stage "$stage/res.zip"
$files=(Get-ChildItem -LiteralPath "$PSScriptRoot/src" -Filter '*.java' -File).FullName
Invoke-MeshTool "$jdk/javac.exe" -encoding UTF-8 --release 11 '-g:none' -d "$stage/classes" -classpath "$platform;$qr" "$stage/app/frameroom/mesh/R.java" @files
Invoke-MeshTool "$jdk/jar.exe" cf "$stage/classes.jar" -C "$stage/classes" .
Invoke-MeshTool "$jdk/java.exe" -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib $platform --output "$stage/dex" "$stage/classes.jar" $qr
# aapt2 -A on Windows can emit literal backslashes for nested asset paths.
# jar normalizes directory separators for Android AssetManager.
Invoke-MeshTool "$jdk/jar.exe" uf "$stage/app.apk" -C "$stage/dex" classes.dex -C $stage assets
Invoke-MeshTool "$bt/zipalign.exe" -f 4 "$stage/app.apk" "$stage/aligned.apk"

$key="$output/mesh-preview.p12"
$secret="$output/mesh-preview.dpapi"
if((Test-Path -LiteralPath $key) -and !(Test-Path -LiteralPath $secret)){throw 'Missing preview key password.'}
if(!(Test-Path -LiteralPath $secret)){
    $password=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secret
    $password=$null
}
$secure=Get-Content -LiteralPath $secret | ConvertTo-SecureString
try{
    $env:FR_MESH_PREVIEW=[Net.NetworkCredential]::new('preview',$secure).Password
    if(!(Test-Path -LiteralPath $key)){
        Invoke-MeshTool "$jdk/keytool.exe" -genkeypair -storetype PKCS12 -keystore $key -alias mesh '-storepass:env' FR_MESH_PREVIEW '-keypass:env' FR_MESH_PREVIEW -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=FrameRoom Mesh Local Preview'
    }
    Invoke-MeshTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" sign --ks $key --ks-key-alias mesh --ks-pass env:FR_MESH_PREVIEW --out "$stage/signed.apk" "$stage/aligned.apk"
}finally{
    $env:FR_MESH_PREVIEW=$null
    $secure.Dispose()
}
Invoke-MeshTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" verify --verbose "$stage/signed.apk"
Invoke-MeshTool "$bt/zipalign.exe" -c 4 "$stage/signed.apk"
$archive=[IO.Compression.ZipFile]::OpenRead("$stage/signed.apk")
try{
    foreach($asset in (Get-ChildItem -LiteralPath "$stage/assets" -File -Recurse)){
        $entry=[IO.Path]::GetRelativePath($stage,$asset.FullName).Replace('\','/')
        if(!$archive.GetEntry($entry)){throw "Missing APK resource: $entry"}
    }
}finally{$archive.Dispose()}
Copy-Item -LiteralPath "$stage/signed.apk" -Destination "$output/FrameRoom-Mesh.apk"
Get-FileHash -LiteralPath "$output/FrameRoom-Mesh.apk"
