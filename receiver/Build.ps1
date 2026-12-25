#Requires -Version 7.2
# Build an isolated copy with per-session display sizes. The registry and the
# package installed by Cargo stay unchanged. No transport or auth code is edited.
[CmdletBinding()]
param([switch]$Test)
$ErrorActionPreference='Stop'
$originalFlags=$env:CARGO_ENCODED_RUSTFLAGS
Push-Location $PSScriptRoot
try {
    $here=$PSScriptRoot
    $env:CARGO_ENCODED_RUSTFLAGS=@('-C','target-feature=+crt-static',
        "--remap-path-prefix=$env:USERPROFILE=/build","--remap-path-prefix=$here=/receiver") -join [char]31
    $json=& cargo.exe metadata --locked --filter-platform x86_64-pc-windows-msvc --format-version 1
    if($LASTEXITCODE){throw 'Check pinned dependencies'}
    $dependency=($json|ConvertFrom-Json -AsHashtable -Depth 80).packages | Where-Object {$_.name -eq 'shairplay' -and $_.version -eq '0.13.0'}
    if(!$dependency.manifest_path){throw 'Expected shairplay 0.13.0'}
    $upstream=Split-Path $dependency.manifest_path
    $stage=[IO.Directory]::CreateDirectory((Join-Path $here 'target/display')).FullName
    $library=[IO.Directory]::CreateDirectory((Join-Path $stage 'protocol')).FullName
    $manifest=Join-Path $stage 'Cargo.toml'
    $descriptor=(Get-Content -LiteralPath Cargo.toml -Raw).Replace('version = "=0.13.0"', 'path = "protocol", version = "=0.13.0"')
    $descriptor += @'

[[bin]]
name = "frameroom-air"
path = "../../src/main.rs"
'@
    Set-Content -LiteralPath $manifest -Value $descriptor -Encoding utf8
    Copy-Item -LiteralPath Cargo.lock -Destination $stage -Force
    foreach($file in Get-ChildItem -LiteralPath $upstream -Force){
        if($file.Name -notin '.cargo-ok','.cargo_vcs_info.json'){
            Copy-Item -LiteralPath $file.FullName -Destination $library -Recurse -Force
        }
    }
    function Set-FrameDisplayField([string]$Path,[string]$From,[string]$To) {
        $body=[IO.File]::ReadAllText($Path)
        if ($body.IndexOf($From) -lt 0 -or $body.IndexOf($From) -ne $body.LastIndexOf($From)) { throw "Unexpected display settings in $Path" }
        [IO.File]::WriteAllText($Path,$body.Replace($From,$To))
    }
    $info=Join-Path $library 'src/raop/handlers_ap2.rs'
    $features=Join-Path $library 'src/net/features.rs'
    Set-FrameDisplayField $info 'config::MIRRORING_WIDTH.into()' '(match std::env::var("FR_AIR_SIZE").as_deref(){Ok("2160")=>3840i64,Ok("1440")=>2560,Ok("720")=>1280,_=>config::MIRRORING_WIDTH}).into()'
    Set-FrameDisplayField $info 'config::MIRRORING_HEIGHT.into()' '(match std::env::var("FR_AIR_SIZE").as_deref(){Ok("2160")=>2160i64,Ok("1440")=>1440,Ok("720")=>720,_=>config::MIRRORING_HEIGHT}).into()'
    Set-FrameDisplayField $info 'config::MIRRORING_FPS.into()' '(if std::env::var("FR_AIR_RATE").as_deref()==Ok("30"){30i64}else{config::MIRRORING_FPS}).into()'
    $mask='val |= (1 << 10) | (1 << 12) | (1 << 13) | (1 << 25) | (1 << 28);'
    Set-FrameDisplayField $features $mask ($mask+' if matches!(std::env::var("FR_AIR_SIZE").as_deref(),Ok("1440")|Ok("2160")){val |= 1u64 << (SupportsScreenMultiCodec as u8);}')
    $verb=if($Test){'test'}else{'build'}
    & cargo.exe $verb --offline --release --manifest-path $manifest --target-dir target -j 4
    if($LASTEXITCODE){throw 'AirPlay receiver build failed'}
} finally {
    Pop-Location
    $env:CARGO_ENCODED_RUSTFLAGS=$originalFlags
}
