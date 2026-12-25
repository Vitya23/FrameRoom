#Requires -Version 7.2
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    . ./scripts/Sign.ps1
    $folder = [IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output')).FullName
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 "/out:$folder\SourceProbe.exe" tests\SourceProbe.cs
    if ($LASTEXITCODE) { throw 'Could not build the synthetic window for Gallery.cjs' }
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
    # Guard the lower boundary separately from audio device availability on the host.
    $asm = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($file))
    $canTry = $asm.GetType('ProcessAudio').GetMethod('CanTry',[Reflection.BindingFlags]'NonPublic,Static')
    foreach ($sample in @(@(19044,9999,$false),@(19045,4045,$false),@(19045,4046,$true),@(19045,6000,$true),@(22000,0,$true))) {
        $allowed = $canTry.Invoke($null,@([uint32]$sample[0],[int]$sample[1]))
        if ($allowed -ne $sample[2]) {throw "Unexpected audio support for $($sample[0]).$($sample[1])"}
    }
    Write-Host 'Windows 10 22H2 build 19045.4046 audio eligibility boundary OK'
    # The permanent rule covers all supported desktop Discord processes.
    $audio = $asm.GetType('ProcessAudio')
    $flags = [Reflection.BindingFlags]'NonPublic,Static'
    $rules = $audio.GetMethod('BuildRules',$flags).Invoke($null,(,[string[]]@('Chrome','Player')))
    foreach ($name in 'discord','DiscordPTB','DiscordCanary','vesktop','CHROME','Player') {
        if (!$rules.Contains($name)) {throw "Missing audio exclusion $name"}
    }
    # Exclude the child of a call and a parent which would also capture it.
    # Keep the sibling and independent player, without counting a child twice.
    $parents = [Collections.Generic.Dictionary[int,int]]::new()
    $parents[1]=0; $parents[2]=1; $parents[3]=2; $parents[4]=1; $parents[5]=4; $parents[6]=0
    $playing = [Collections.Generic.HashSet[int]]::new([int[]](1,2,3,4,5,6))
    $denied = [Collections.Generic.HashSet[int]]::new([int[]]@(2))
    $roots = $audio.GetMethod('SelectRoots',$flags).Invoke($null,@($playing,$parents,$denied))
    if (!$roots.SetEquals([int[]](4,6))) {throw 'Unexpected process audio selection'}
    Write-Host 'Discord clients, saved names, child and parent isolation OK'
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
