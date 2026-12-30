#Requires -Version 7.2
# Check the final binary manifest and resources. Do not print resource values.
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Apk,
    [switch]$WithoutFirebase,
    [switch]$DirectMedia
)
$ErrorActionPreference='Stop'
$bt="$Sdk/tools/android-15"
$xml=(& "$bt/aapt2.exe" dump xmltree $Apk --file AndroidManifest.xml) -join [char]10
if($LASTEXITCODE){throw 'Cannot read the APK manifest.'}
$values=(& "$bt/aapt2.exe" dump resources $Apk) -join [char]10
if($LASTEXITCODE){throw 'Cannot read APK resources.'}
if(($DirectMedia -and ($WithoutFirebase -or $values -cnotmatch 'string/push_media_project\b')) -or
   ($WithoutFirebase -and $values -cmatch 'string/push_media_project\b')){
    throw 'Check direct Firestore attachment build configuration.'
}
foreach($name in 'QuickReply','QuickReply$Open'){
    $component='="(?:app\.frameroom\.companion)?\.'+[regex]::Escape($name)+'"[^\n]*\n[^\n]*:exported\(\w+\)=false'
    if($xml -cnotmatch $component){throw "Missing or exported Android component $name"}
}
foreach($id in 1..3){
    if($values -cnotmatch ("raw/fr_cue"+$id+'\b')){throw "Missing local notification cue $id"}
}
foreach($resource in 'notice','fr_launcher_foreground'){
    if($values -cnotmatch ("drawable/"+$resource+'\b')){throw "Missing Android notification artwork $resource"}
}
Write-Host 'PASS private reply components, notification icons and three packaged notification sounds'
if($WithoutFirebase){
    if($xml -match 'com\.google\.firebase|firebase_messaging|\.Push(Service|WakeJob|BindingJob)' -or $values -match 'string/(google_app_id|push_endpoint)'){
        throw 'Unexpected Firebase dependency in the standalone app.'
    }
    Write-Host 'PASS standalone APK, no Firebase components or identifiers'
    return
}
foreach($name in 'app.frameroom.companion.PushService','app.frameroom.companion.PushReject',
        'app.frameroom.companion.PushOpen','com.google.firebase.provider.FirebaseInitProvider'){
    if($xml -cnotmatch ('="'+[regex]::Escape($name)+'"[^\n]*\n[^\n]*:exported\(\w+\)=false')){
        throw "Missing or exported Android component $name"
    }
}
foreach($name in 'PushWakeJob','PushBindingJob'){
    $block=@($xml -split '\n\s*E: ' | Where-Object {$_ -cmatch '^service\b' -and $_.Contains('"app.frameroom.companion.'+$name+'"')})
    if($block.Count -ne 1 -or $block[0] -cnotmatch ':permission\(\w+\)="android\.permission\.BIND_JOB_SERVICE"' -or
        $block[0] -cnotmatch ':exported\(\w+\)=true'){
        throw "Invalid JobScheduler service $name"
    }
}
if($xml -cnotmatch 'PushService"[^\n]*\n[^\n]*\n\s*E: intent-filter[^\n]*\n\s*E: action[^\n]*\n[^\n]*"com\.google\.firebase\.MESSAGING_EVENT"'){
    throw 'Missing push delivery action.'
}
foreach($flag in 'firebase_messaging_auto_init_enabled','firebase_analytics_collection_enabled','firebase_data_collection_default_enabled'){
    if($xml -cnotmatch ('="'+$flag+'"[^\n]*\n[^\n]*:value\(\w+\)=false')){
        throw "Unexpected default for $flag"
    }
}
foreach($name in 'google_app_id','google_api_key','gcm_defaultSenderId','project_id','push_endpoint'){
    if($values -cnotmatch ('string/'+$name+'\b')){throw "Missing APK string $name"}
}
$archive=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Apk).Path)
try{
    if($archive.Entries.FullName -match '(^|/)google-services\.json$'){throw 'Raw Firebase configuration in APK.'}
}finally{$archive.Dispose()}
& "$bt/zipalign.exe" -c -P 16 4 $Apk
if($LASTEXITCODE){throw 'APK native libraries need 16 KiB alignment.'}
Write-Host 'PASS FCM service, native actions, opt-in flags, provider, resource names, APK alignment'
