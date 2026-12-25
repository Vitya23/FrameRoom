#Requires -Version 7.2
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    . ./scripts/Sign.ps1
    $folder = [IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output')).FullName
    $pub = Join-Path $folder 'test.xml'
    $key = [Security.Cryptography.RSA]::Create(3072)
    try {
        [IO.File]::WriteAllText($pub,$key.ToXmlString($false))
        foreach ($version in '1.0.0','1.0.1') {
            & ./scripts/Build.ps1 -TestHost -TestVersion $version -TestPublicKey $pub
        }
        $file = Join-Path $folder '1.0.1/FrameRoom.exe'
        Write-FrameRoomSignature $key $file '1.0.1'
    } finally { $key.Dispose() }
    $release = @{
        tag_name = 'v1.0.1'
        draft = $false
        prerelease = $false
        body = 'Тестовое обновление. Профиль сохранится после перезапуска.'
        assets = @(foreach ($item in $file,"$file.sig") {
            @{ name=[IO.Path]::GetFileName($item); size=(Get-Item $item).Length
               digest='sha256:'+(Get-FileHash $item).Hash.ToLowerInvariant(); state='uploaded' }
        })
    }
    $release | ConvertTo-Json -Depth 5 | Set-Content "$folder/1.0.1/latest.json" -Encoding utf8NoBOM
} finally { Pop-Location }
