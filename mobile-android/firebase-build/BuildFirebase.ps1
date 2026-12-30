#Requires -Version 7.2
# Stage a standard Android project outside the checkout. AGP combines all of
# the SDK's manifests/resources; signing remains in the original Build.ps1.
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Stage,
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$FirebaseConfig,
    [Parameter(Mandatory)][string]$PushEndpoint,
    [Parameter(Mandatory)][string[]]$Sources,
    [switch]$Offline,
    [switch]$DirectMedia
)
$ErrorActionPreference='Stop'
$mobile=Split-Path -Parent $PSScriptRoot
$android='http://schemas.android.com/apk/res/android'
$manifest=[xml][IO.File]::ReadAllText("$mobile/AndroidManifest.xml")
$package=$manifest.manifest.GetAttribute('package')
if($package -cne 'app.frameroom.companion' -or
   $manifest.manifest.'uses-sdk'.GetAttribute('minSdkVersion',$android) -ne '29' -or
   $manifest.manifest.'uses-sdk'.GetAttribute('targetSdkVersion',$android) -ne '35'){
    throw 'Align the Gradle build with the app manifest before changing package or SDK.'
}
# Extract only the Android client's public configuration. Do not persist
# unrelated keys, a service account, OAuth secrets or verbose parser errors.
try {
    $raw=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $FirebaseConfig).Path)
    if($raw.Length -gt 1048576 -or $raw -match 'private_key|BEGIN .*PRIVATE KEY|service_account'){throw 'credentials'}
    $config=$raw|ConvertFrom-Json
    $clients=@($config.client|Where-Object {$_.client_info.android_client_info.package_name -ceq $package})
    $number=[string]$config.project_info.project_number
    $name=[string]$config.project_info.project_id
    $appId=[string]$clients[0].client_info.mobilesdk_app_id
    $apiKey=[string]$clients[0].api_key[0].current_key
    if($clients.Count -ne 1 -or $number -cnotmatch '^[1-9][0-9]{4,19}$' -or
       $name -cnotmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]$' -or
       $appId -cnotmatch ('^1:'+$number+':android:[0-9a-fA-F]+$') -or $apiKey -cnotmatch '^A[A-Za-z0-9_-]{38}$'){throw 'client'}
} catch {throw "Expected Firebase Android google-services.json for $package. Do not supply service-account credentials."}
$public=@{
    project_info=@{project_number=$number;project_id=$name}
    client=@(@{
        client_info=@{mobilesdk_app_id=$appId;android_client_info=@{package_name=$package}}
        api_key=@(@{current_key=$apiKey})
        oauth_client=@()
    })
    configuration_version='1'
}
$endpoint=$PushEndpoint -creplace '/\z',''
$uri=$null
if($endpoint.Length -gt 512 -or $endpoint -cnotmatch '\Ahttps://[a-z0-9.-]+(:[0-9]{1,5})?\z' -or
   ![Uri]::TryCreate($endpoint,[UriKind]::Absolute,[ref]$uri) -or
   $uri.HostNameType -notin @('Dns','IPv4') -or $uri.Port -le 0 -or $uri.GetLeftPart([UriPartial]::Authority) -cne $endpoint){
    throw 'PushEndpoint must be a canonical HTTPS origin without /v1, credentials, query or fragment.'
}
$src="$mobile/firebase-src"
foreach($required in 'PushService.java','PushOpen.java','PushReject.java','PushWakeJob.java','PushBindingJob.java'){
    if(!(Test-Path -LiteralPath "$src/$required" -PathType Leaf)){throw "Missing $required"}
}
$project="$Stage/fcm"
foreach($dir in "$project/src/main/java","$project/src/release","$project/src/main/res/values"){
    [void][IO.Directory]::CreateDirectory($dir)
}
foreach($name in 'settings.gradle','build.gradle','gradle.properties','runtime.sha256'){
    Copy-Item -LiteralPath "$PSScriptRoot/$name" -Destination $project
}
Copy-Item -LiteralPath "$PSScriptRoot/AndroidManifest.xml" -Destination "$project/src/release/"
Copy-Item -LiteralPath "$Sdk/core-3.5.3.jar" -Destination $project
Copy-Item -Path "$mobile/res/*" -Destination "$project/src/main/res" -Recurse -Force
Copy-Item -LiteralPath $Sources -Destination "$project/src/main/java"
Copy-Item -Path "$src/*.java" -Destination "$project/src/main/java"
$manifest.manifest.RemoveAttribute('package')
$manifest.Save("$project/src/main/AndroidManifest.xml")
[IO.File]::WriteAllText("$project/google-services.json",($public|ConvertTo-Json -Depth 8))
$xml='<resources><string name="push_endpoint" translatable="false" formatted="false">'+$endpoint+'</string>'
if($DirectMedia){$xml+='<string name="push_media_project" translatable="false" formatted="false">'+$public.project_info.project_id+'</string>'}
$xml+='</resources>'
[IO.File]::WriteAllText("$project/src/main/res/values/push.xml",$xml)

# Reuse Android 35 tools, platform and Corretto 17. Keep Gradle isolated
# from both local signing credentials and the system's SDK configuration.
$Tools=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Tools)
[void][IO.Directory]::CreateDirectory($Tools)
$gradle="$Tools/gradle-8.9/bin/gradle.bat"
if(!(Test-Path -LiteralPath $gradle)){
    $zip="$Tools/gradle-8.9-bin.zip"
    $sha='D725D707BFABD4DFDC958C624003B3C80ACCC03F7037B5122C4B1D0EF15CECAB'
    if(!(Test-Path -LiteralPath $zip)){
        if($Offline){throw 'Gradle 8.9 has not been cached.'}
        Invoke-WebRequest -Uri 'https://services.gradle.org/distributions/gradle-8.9-bin.zip' -OutFile "$zip.part"
        if((Get-FileHash -LiteralPath "$zip.part").Hash -ne $sha){throw 'Unexpected Gradle archive checksum'}
        Move-Item -LiteralPath "$zip.part" -Destination $zip
    }
    if((Get-FileHash -LiteralPath $zip).Hash -ne $sha){throw 'Unexpected Gradle archive checksum'}
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$Tools)
}
$platform="$Tools/android/platforms/android-35"
$buildTools="$Tools/android/build-tools/35.0.0"
if(!(Test-Path -LiteralPath "$platform/android.jar")){
    [void][IO.Directory]::CreateDirectory($platform)
    Get-ChildItem -LiteralPath "$Sdk/platform/android-35" -File|Copy-Item -Destination $platform
}
if(!(Test-Path -LiteralPath "$buildTools/aapt2.exe")){
    [void][IO.Directory]::CreateDirectory($buildTools)
    Copy-Item -Path "$Sdk/tools/android-15/*" -Destination $buildTools -Recurse -Force
}
$paths=@{
    JAVA_HOME="$Sdk\corretto\jdk17.0.21_1"
    ANDROID_HOME="$Tools\android"
    ANDROID_SDK_ROOT="$Tools\android"
    ANDROID_USER_HOME="$Tools\android-home"
    # An inherited, deprecated ADB home conflicts with the isolated Gradle home.
    ANDROID_SDK_HOME=$null
    GRADLE_USER_HOME="$Tools\g"
}
$before=@{}
$flags=@()
if($Offline){$flags+='--offline'}
try{
    foreach($key in $paths.Keys){
        $before[$key]=[Environment]::GetEnvironmentVariable($key)
        [Environment]::SetEnvironmentVariable($key,$paths[$key])
    }
    $env:ANDROID_SDK_HOME=$null
    & $gradle --console=plain --no-daemon @flags -p $project assembleRelease
    if($LASTEXITCODE){throw 'Firebase SDK build failed.'}
}finally{
    foreach($key in $before.Keys){[Environment]::SetEnvironmentVariable($key,$before[$key])}
}
$apk=@(Get-ChildItem -LiteralPath "$project/build/outputs/apk/release" -File -Filter '*-unsigned.apk')
if($apk.Count -ne 1){throw 'Expected one unsigned Firebase release APK.'}
Copy-Item -LiteralPath $apk[0].FullName -Destination "$Stage/aligned.apk"
