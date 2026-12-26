#Requires -Version 7.2
# Stage the receiver with scoped Bonjour and a verified-session policy. Leave the Cargo registry intact.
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
    $dependency=($json|ConvertFrom-Json -AsHashtable -Depth 80).packages | Where-Object {$_.name -eq 'rust-airplay' -and $_.version -eq '0.3.2'}
    if(!$dependency.manifest_path){throw 'Expected rust-airplay 0.3.2'}
    $upstream=Split-Path $dependency.manifest_path
    $stage=[IO.Directory]::CreateDirectory((Join-Path $here 'target/airplay')).FullName
    $library=[IO.Directory]::CreateDirectory((Join-Path $stage 'protocol')).FullName
    $manifest=Join-Path $stage 'Cargo.toml'
    $descriptor=(Get-Content -LiteralPath Cargo.toml -Raw).Replace('rust-airplay = "=0.3.2"', 'rust-airplay = { path = "protocol", version = "=0.3.2" }')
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
    function Set-FrameReceiverField([string]$Path,[string]$From,[string]$To) {
        $full=Join-Path $library "src/$Path.rs"
        $body=[IO.File]::ReadAllText($full)
        if ($body.IndexOf($From) -lt 0 -or $body.IndexOf($From) -ne $body.LastIndexOf($From)) { throw "Unexpected receiver source in $Path" }
        [IO.File]::WriteAllText($full,$body.Replace($From,$To))
    }
    # Receive the actual port after binding, without enabling the all-interface advertiser.
    Set-FrameReceiverField 'receiver/config' 'pub on_pin: Option<PinCallback>,' @'
pub on_pin: Option<PinCallback>,
    /// Called after binding the session's control and media sockets.
    pub on_bound: Option<Arc<dyn Fn(crate::discovery::Advertisement) + Send + Sync>>,
'@
    Set-FrameReceiverField 'receiver/config' 'on_pin: None,' 'on_pin: None, on_bound: None,'
    Set-FrameReceiverField 'receiver/serve' 'let advertisement = Advertisement::new(&identity, address.port(), protection);' @'
let mut advertisement = Advertisement::new(&identity, address.port(), protection);
    if matches!(protection, Protection::Pin) {
        advertisement.airplay_txt.insert("flags".into(), "0x204".into());
        advertisement.raop_txt.insert("sf".into(), "0x204".into());
    }
'@
    Set-FrameReceiverField 'receiver/serve' 'let result = tokio::select! {' @'
if let Some(ready) = &config.on_bound { ready(advertisement); }
    let result = tokio::select! {
'@
    # PinMode::OneTime and an initially empty client registry are mandatory.
    # Only a connection verified by the library may start or modify a media session.
    Set-FrameReceiverField 'server/handlers/routes/mod' 'self.report_remote_control(request);' @'
if matches!(route, Route::Setup | Route::SetParameter | Route::GetParameter | Route::Flush)
            && !self.frame_verified() {
            return Some(RouteReply::new(470, "Connection Authorization Required"));
        }
        self.report_remote_control(request);
'@
    Set-FrameReceiverField 'server/handlers/routes/mod' 'impl RouteHandler for RouteHandlers {' @'
impl RouteHandlers {
    fn frame_verified(&self) -> bool {
        self.pairing.as_ref().is_some_and(|s|
            s.authentication() == crate::server::SessionAuth::Verified)
    }
}
impl RouteHandler for RouteHandlers {
'@
    Set-FrameReceiverField 'server/handlers/routes/mod' 'fn teardown(&mut self) {' 'fn teardown(&mut self) { if !self.frame_verified() { return; }'
    $verb=if($Test){'test'}else{'build'}
    & cargo.exe $verb --offline --release --manifest-path $manifest --target-dir target -j 4
    if($LASTEXITCODE){throw 'AirPlay receiver build failed'}
} finally {
    Pop-Location
    $env:CARGO_ENCODED_RUSTFLAGS=$originalFlags
}
