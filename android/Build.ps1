#Requires -Version 7.2
# Local preview only. Use the same user-bound test key to update a previous preview.
param([Parameter(Mandatory)][string]$Sdk)
$ErrorActionPreference='Stop'
$Sdk=(Resolve-Path -LiteralPath $Sdk).Path
$jdk=Join-Path $Sdk 'corretto/jdk17.0.21_1/bin'
$bt=Join-Path $Sdk 'tools/android-15'
$platform=Join-Path $Sdk 'platform/android-35/android.jar'
$qr=Join-Path $Sdk 'core-3.5.3.jar'
if((Get-FileHash $qr).Hash -ne '8D8064C1636FDAEF7189DD9055C7D59950A8940A12F2293956446EC3C109FD82'){throw 'Expected ZXing Core 3.5.3'}
function Invoke-MobileTool($program) {
    & $program @args
    if($LASTEXITCODE){throw "Build failed at $program"}
}
Push-Location $PSScriptRoot
try{
    $output=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot 'build')).FullName
    $stage=[IO.Directory]::CreateDirectory((Join-Path $output ([Guid]::NewGuid().ToString('N')))).FullName
    foreach($folder in 'classes','dex','assets'){[IO.Directory]::CreateDirectory("$stage/$folder")|Out-Null}
    Copy-Item -LiteralPath 'ZXing-LICENSE.txt' -Destination "$stage/assets/"
    Invoke-MobileTool "$bt/aapt2.exe" compile --dir res -o "$stage/res.zip"
    Invoke-MobileTool "$bt/aapt2.exe" link -o "$stage/app.apk" -I $platform --manifest AndroidManifest.xml --java $stage -A "$stage/assets" "$stage/res.zip"
    $files=(Get-ChildItem src/*.java).FullName
    Invoke-MobileTool "$jdk/javac.exe" -encoding UTF-8 --release 11 '-g:none' -d "$stage/classes" -classpath "$platform;$qr" "$stage/app/frameroom/mobile/R.java" @files
    Invoke-MobileTool "$jdk/jar.exe" cf "$stage/classes.jar" -C "$stage/classes" .
    Invoke-MobileTool "$jdk/java.exe" -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib $platform --output "$stage/dex" "$stage/classes.jar" $qr
    Invoke-MobileTool "$jdk/jar.exe" uf "$stage/app.apk" -C "$stage/dex" classes.dex
    Invoke-MobileTool "$bt/zipalign.exe" -f 4 "$stage/app.apk" "$stage/aligned.apk"
    $key="$output/preview.jks"
    $secret="$output/preview.dpapi"
    if(!(Test-Path $secret)){
        $pwdText=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        ConvertTo-SecureString $pwdText -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $secret
    }
    $secure=Get-Content $secret | ConvertTo-SecureString
    $env:FR_LOCAL_KEY=[Net.NetworkCredential]::new('preview',$secure).Password
    if(!(Test-Path $key)){
        Invoke-MobileTool "$jdk/keytool.exe" -genkeypair -storetype PKCS12 -keystore $key -alias preview '-storepass:env' FR_LOCAL_KEY '-keypass:env' FR_LOCAL_KEY -keyalg RSA -keysize 3072 -validity 3650 -dname "CN=FrameRoom Local Preview"
    }
    Invoke-MobileTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" sign --ks $key --ks-pass env:FR_LOCAL_KEY --out "$output/FrameRoom.apk" "$stage/aligned.apk"
    Invoke-MobileTool "$jdk/java.exe" -jar "$bt/lib/apksigner.jar" verify --verbose "$output/FrameRoom.apk"
    Invoke-MobileTool "$bt/zipalign.exe" -c 4 "$output/FrameRoom.apk"
    Get-FileHash "$output/FrameRoom.apk"
}finally{
    $env:FR_LOCAL_KEY=$null
    Pop-Location
}
