#Requires -Version 7.2
[CmdletBinding()]
param([string]$PublishHash, [string]$Gh='gh.exe')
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
    if (!$PublishHash) {
        & ./scripts/Build.ps1
        . ./scripts/Sign.ps1
        Write-FrameRoomReleaseSignature
        $hash=(Get-FileHash $binary).Hash
        [PSCustomObject]@{hash=$hash;commit=$sha;signature=(Get-FileHash "$binary.sig").Hash} |
            ConvertTo-Json | Set-Content dist/prepared.json
        Write-Host "Inspect dist/FrameRoom.exe, then run ./scripts/Publish.ps1 -PublishHash $hash"
        return
    }
    $prepared=Get-Content dist/prepared.json -Raw|ConvertFrom-Json
    if ($prepared.commit -cne $sha -or $prepared.hash -ne $PublishHash -or
        (Get-FileHash $binary).Hash -ne $PublishHash -or
        (Get-FileHash "$binary.sig").Hash -ne $prepared.signature) { throw 'Rebuild and review this release' }
    $cli=(Get-Command $Gh -CommandType Application).Source
    $name=& $cli api user --jq .login
    if ($LASTEXITCODE -or $name -cne 'Vitya23') { throw 'Check GitHub account' }
    $last=& $cli release list --repo $repo --limit 1 --exclude-drafts --exclude-pre-releases --json tagName --jq '.[0].tagName // empty'
    if ($LASTEXITCODE) { throw 'Unable to check releases' }
    if ($last -and [version]$last.TrimStart('v') -ge [version]$version) { throw 'Choose a newer version' }
    $helper='credential.helper=!"'+$cli.Replace('\','/')+'" auth git-credential'
    git.exe -c credential.helper= -c $helper push -u origin HEAD:main
    if ($LASTEXITCODE) { throw 'Git push failed' }
    & $cli release create $tag $binary "$binary.sig" --repo $repo --target $sha --latest --title "FrameRoom $version" --notes-file RELEASE.md
    if ($LASTEXITCODE) { throw 'GitHub release was not published' }
} finally { Pop-Location }
