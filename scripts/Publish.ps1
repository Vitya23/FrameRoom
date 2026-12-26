#Requires -Version 7.2
[CmdletBinding()]
param([string]$PublishHash, [string]$Gh='gh.exe', [string]$CompanionFolder, [string]$Iscc='ISCC.exe')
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
        & ./scripts/Build.ps1 -Desktop -Installer -Iscc $Iscc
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
        $assets=@($binary,"$binary.sig",$installer)+$extras
        $sums=foreach ($path in $assets) {
            (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()+'  '+(Split-Path $path -Leaf)
        }
        $sums | Set-Content -Encoding ascii -LiteralPath dist/SHA256SUMS.txt
        [PSCustomObject]@{hash=$hash;commit=$sha;signature=(Get-FileHash "$binary.sig").Hash;
            sums=(Get-FileHash dist/SHA256SUMS.txt).Hash;companions=[bool]$CompanionFolder} |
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
    & $cli release create $tag @assets dist/SHA256SUMS.txt --repo $repo --target $sha --latest --title "FrameRoom $version" --notes-file RELEASE.md
    if ($LASTEXITCODE) { throw 'GitHub release was not published' }
} finally { Pop-Location }
