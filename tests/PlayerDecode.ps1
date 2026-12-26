# Offscreen smoke test. Add -Hevc when Windows HEVC decoding is installed.
param([switch]$Hevc)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try{
    $root=(Get-Location).Path
    $output='test-output/player-decode'
    . ./scripts/Capture.ps1
    & "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /permissive- @inc "/Fo$native\Decoder.obj" tests\PlayerDecode.cpp /link @libs "/OUT:$native\Decoder.exe" mfplat.lib mfuuid.lib ole32.lib oleaut32.lib strmiids.lib uuid.lib d3d11.lib dxgi.lib
    if($LASTEXITCODE){throw 'Player decoder test compilation failed'}
    if($Hevc){& "$native\Decoder.exe" --hevc}
    else{& "$native\Decoder.exe"}
    if($LASTEXITCODE){throw 'Player decoder test failed'}
}finally{Pop-Location}
