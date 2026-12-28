#Requires -Version 7.2
[CmdletBinding()]
param([string]$PublishHash, [string]$Gh='gh.exe', [string]$CompanionFolder, [string]$Iscc='ISCC.exe',
      [string]$PushEndpoint, [string]$MobileApk, [string]$MobileSdk, [string]$MediaProject)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
Push-Location $root
try {
    $repo='Vitya23/FrameRoom'
    $target='https://github.com/'+$repo+'.git'
    if ((git.exe branch --show-current) -ne 'main' -or
        (git.exe remote get-url --push origin) -cne $target) { throw 'Check main and origin' }
    $pending=git.exe status --porcelain
    if ($LASTEXITCODE -or $pending) { throw 'Review and commit your changes before publishing' }
    $sha=git.exe rev-parse HEAD
    if ($LASTEXITCODE) { throw 'Missing commit' }
    $version=(Get-Content VERSION -Raw).Trim()
    $tag="v$version"
    $binary='dist/FrameRoom.exe'
    $installer='dist/FrameRoomSetup.exe'
    if (!$PublishHash) {
        $options=@{}
        if($PushEndpoint){$options.PushEndpoint=$PushEndpoint}
        if($MediaProject){$options.MediaProject=$MediaProject}
        if($MobileApk -and (!$MobileSdk -or !$PushEndpoint)){throw 'Mobile release requires MobileSdk and PushEndpoint'}
        & ./scripts/Build.ps1 -Desktop -Installer -Iscc $Iscc @options
        Copy-Item -LiteralPath 'dist/desktop/FrameRoom.exe' -Destination $binary -Force
        Copy-Item -LiteralPath 'dist/desktop/FrameRoomSetup.exe' -Destination $installer -Force
        if ((Get-Item $binary).Length -gt 32MB) { throw 'Executable exceeds the update size limit' }
        . ./scripts/Sign.ps1
        Write-FrameRoomReleaseSignature
        $hash=(Get-FileHash $binary).Hash
        $extras=@()
        if ($CompanionFolder) {
            foreach ($file in 'FrameRoom.apk','FrameRoom-Air-source.zip') {
                Copy-Item -LiteralPath (Join-Path $CompanionFolder $file) -Destination "dist/$file" -Force
                $extras+="dist/$file"
            }
        }
        if ($MobileApk) {
            $apk='dist/FrameRoom-Mobile.apk'
            Copy-Item -LiteralPath $MobileApk -Destination $apk -Force
            $size=(Get-Item $apk).Length
            if($size -le 0 -or $size -gt 16MB){throw 'Mobile update exceeds size limit'}
            $manifest=([xml](Get-Content mobile-android/AndroidManifest.xml -Raw)).manifest
            $ns='http://schemas.android.com/apk/res/android'
            $code=[int]$manifest.GetAttribute('versionCode',$ns)
            $label=$manifest.GetAttribute('versionName',$ns)
            $tools="$MobileSdk/tools/android-15"
            $id=& "$tools/aapt2.exe" dump badging $apk
            $expect="package: name='app.frameroom.companion' versionCode='$code' versionName='$label'"
            if($LASTEXITCODE -or !$id[0].StartsWith($expect)){throw 'Unexpected Android package or version'}
            $cert=& "$MobileSdk/corretto/jdk17.0.21_1/bin/java.exe" -jar "$tools/lib/apksigner.jar" verify --print-certs $apk
            $signers=@($cert | Where-Object {$_ -cmatch '^Signer #\d+ certificate SHA-256 digest:'})
            if($LASTEXITCODE -or $signers.Count -ne 1 -or $signers[0] -cne 'Signer #1 certificate SHA-256 digest: 45883934afb15d5375c26f4e3ad048d8276fa5bd41ba5bac55e83cfa26342c84'){
                throw 'Unexpected Android signing identity'
            }
            & ./mobile-android/firebase-build/Verify.ps1 -Sdk $MobileSdk -Apk (Resolve-Path $apk).Path -DirectMedia:([bool]$MediaProject)
            [ordered]@{versionCode=$code;versionName=$label;size=$size;sha256=(Get-FileHash $apk).Hash.ToLowerInvariant()} |
                ConvertTo-Json -Compress | Set-Content -Encoding utf8NoBOM -LiteralPath dist/FrameRoom-Mobile.json
            Copy-Item -LiteralPath 'mobile-android/FrameRoom-Mobile-Guide.md' -Destination dist -Force
            $extras+=$apk,'dist/FrameRoom-Mobile.json','dist/FrameRoom-Mobile-Guide.md'
        }
        $assets=@($binary,"$binary.sig",$installer)+$extras
        $sums=foreach ($path in $assets) {
            (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()+'  '+(Split-Path $path -Leaf)
        }
        $sums | Set-Content -Encoding ascii -LiteralPath dist/SHA256SUMS.txt
        [PSCustomObject]@{hash=$hash;commit=$sha;signature=(Get-FileHash "$binary.sig").Hash;
            sums=(Get-FileHash dist/SHA256SUMS.txt).Hash;companions=[bool]$CompanionFolder;mobile=[bool]$MobileApk} |
            ConvertTo-Json | Set-Content dist/prepared.json
        Write-Host "Inspect dist/FrameRoom.exe and dist/FrameRoomSetup.exe, then run ./scripts/Publish.ps1 -PublishHash $hash"
        return
    }
    $prepared=Get-Content dist/prepared.json -Raw|ConvertFrom-Json
    if ($prepared.commit -cne $sha -or $prepared.hash -ne $PublishHash -or
        (Get-FileHash $binary).Hash -ne $PublishHash -or
        (Get-FileHash "$binary.sig").Hash -ne $prepared.signature) { throw 'Rebuild and review this release' }
    $assets=@($binary,"$binary.sig",$installer)
    if ($prepared.companions) { $assets+='dist/FrameRoom.apk','dist/FrameRoom-Air-source.zip' }
    if ($prepared.mobile) { $assets+='dist/FrameRoom-Mobile.apk','dist/FrameRoom-Mobile.json','dist/FrameRoom-Mobile-Guide.md' }
    if ((Get-FileHash dist/SHA256SUMS.txt).Hash -cne $prepared.sums) { throw 'Checksum list changed' }
    $sums=Get-Content dist/SHA256SUMS.txt
    foreach ($path in $assets) {
        $line=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()+'  '+(Split-Path $path -Leaf)
        if ($line -cnotin $sums) { throw "Asset changed: $path" }
    }
    $cli=(Get-Command $Gh -CommandType Application).Source
    $name=& $cli api user --jq .login
    if ($LASTEXITCODE -or $name -cne 'Vitya23') { throw 'Check GitHub account' }
    $last=& $cli release list --repo $repo --limit 1 --exclude-drafts --exclude-pre-releases --json tagName --jq '.[0].tagName // empty'
    if ($LASTEXITCODE) { throw 'Unable to check releases' }
    if ($last -and [version]$last.TrimStart('v') -ge [version]$version) { throw 'Choose a newer version' }
    $helper='credential.helper=!"'+$cli.Replace('\','/')+'" auth git-credential'
    git.exe -c credential.helper= -c $helper push -u origin HEAD:main
    if ($LASTEXITCODE) { throw 'Git push failed' }
    $title="FrameRoom $version"
    if($prepared.mobile){$title+=' для Windows · Android '+(Get-Content dist/FrameRoom-Mobile.json -Raw|ConvertFrom-Json).versionName+' (тестовая версия)'}
    & $cli release create $tag @assets dist/SHA256SUMS.txt --repo $repo --target $sha --draft --title $title --notes-file RELEASE.md
    if ($LASTEXITCODE) { throw 'GitHub draft upload failed' }
    $draft=& $cli release view $tag --repo $repo --json assets,isDraft,targetCommitish,body | ConvertFrom-Json
    $all=$assets+@('dist/SHA256SUMS.txt')
    if ($LASTEXITCODE -or !$draft.isDraft -or $draft.targetCommitish -cne $sha -or $draft.assets.Count -ne $all.Count -or
        $draft.body.Replace([string][char]13,'').Trim() -cne (Get-Content RELEASE.md -Raw).Replace([string][char]13,'').Trim()) {
        throw 'Unexpected release draft'
    }
    foreach($file in $all){
        $entry=@($draft.assets | Where-Object name -CEQ (Split-Path $file -Leaf))
        if($entry.Count -ne 1 -or $entry[0].digest -ne ('sha256:'+(Get-FileHash $file).Hash)){
            throw "Draft checksum mismatch for $file"
        }
    }
    & $cli release edit $tag --repo $repo --draft=false --latest
    if ($LASTEXITCODE) { throw 'GitHub release was not published' }
} finally { Pop-Location }
