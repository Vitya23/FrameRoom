#Requires -Version 7.2
# Stage one signed preview next to the PC executable. No network or profile access.
# On first use provide the previous trusted APK. Later runs pin its signer using
# the current copy and require a strictly newer code for every changed build.
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Directory,
    [string]$PreviousApk
)
$ErrorActionPreference='Stop'
$sdkRoot=(Resolve-Path -LiteralPath $Sdk).Path
$root=(Resolve-Path -LiteralPath $Directory).Path
$source=(Resolve-Path -LiteralPath $Apk).Path
$target=Join-Path $root 'FrameRoom-Mobile.apk'
$info=Join-Path $root 'FrameRoom-Mobile.json'
if(!(Test-Path -LiteralPath $root -PathType Container) -or $root -notmatch '^[a-z]:\\' -or
   $source -eq $target -or (Split-Path -Parent $source) -eq $root -or
   (Test-Path -LiteralPath "$root/companion-preview.p12")){
    throw 'Use a separate local preview directory without signing files'
}
for($at=[IO.DirectoryInfo]::new($root);$at;$at=$at.Parent){
    if($at.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked folder is not supported'}
}
$java=Join-Path $sdkRoot 'corretto/jdk17.0.21_1/bin/java.exe'
$tools=Join-Path $sdkRoot 'tools/android-15'

function Get-SignedMobilePackage([string]$Path){
    $file=Get-Item -LiteralPath $Path
    if($file.PSIsContainer -or $file.Length -le 0 -or $file.Length -gt 16MB -or
        ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid APK file'}
    $signers=@(& $java -jar "$tools/lib/apksigner.jar" verify --print-certs $file.FullName |
        Where-Object {$_ -match '^Signer #[0-9]+ certificate SHA-256 digest:'})
    if($LASTEXITCODE -or $signers.Count -ne 1){throw 'Expected one verified APK signer'}
    $meta=@(& "$tools/aapt2.exe" dump badging $file.FullName | Where-Object {$_ -match '^package:'})
    if($LASTEXITCODE -or $meta.Count -ne 1 -or
        $meta[0] -notmatch "^package: name='app\.frameroom\.companion' versionCode='([1-9][0-9]*)' "){
        throw 'Unexpected Android application'
    }
    $version=[int]$Matches[1]
    $hash=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    return @{signer=$signers[0];version=$version;size=$file.Length;hash=$hash}
}
if(Test-Path -LiteralPath $target){$PreviousApk=$target}
if(!$PreviousApk){throw 'First run requires -PreviousApk from a trusted preview'}
$previous=Get-SignedMobilePackage $PreviousApk
$token=[Guid]::NewGuid().ToString('N')
$tempApk=Join-Path $root "$token.apk"
$tempInfo=Join-Path $root "$token.json"
try{
    [IO.File]::Copy($source,$tempApk,$false)
    $candidate=Get-SignedMobilePackage $tempApk
    if($previous.signer -cne $candidate.signer){throw 'APK signer changed'}
    if($candidate.version -lt $previous.version -or
       ($candidate.version -eq $previous.version -and $candidate.hash -ne $previous.hash)){
        throw 'Increment android:versionCode before staging a changed APK'
    }
    $archive=[IO.Compression.ZipFile]::OpenRead($tempApk)
    try{
        $reader=[IO.StreamReader]::new($archive.GetEntry('assets/web/companion-port.js').Open())
        try{
            if($reader.ReadLine() -cne 'window.frameRoomMeshOnly=true;'){throw 'Expected a Mesh-only build'}
        }finally{$reader.Dispose()}
    }finally{$archive.Dispose()}
    $candidate.Remove('signer')
    $json=ConvertTo-Json -InputObject $candidate -Compress
    [IO.File]::WriteAllText($tempInfo,$json,[Text.UTF8Encoding]::new($false))
    # A check between renames fails closed on the size/hash and can be retried.
    [IO.File]::Move($tempApk,$target,$true)
    [IO.File]::Move($tempInfo,$info,$true)
    Write-Output "Staged Android build $($candidate.version) in $root"
}finally{
    foreach($temp in $tempApk,$tempInfo){
        if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}
    }
}
