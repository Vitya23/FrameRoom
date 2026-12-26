# Interactive, synthetic D3D window. The capture target is always that window.
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $root=(Get-Location).Path
    $output='test-output/cadence'
    . ./scripts/Capture.ps1
    & "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /DUNICODE /D_UNICODE /permissive- @inc "/Fo$native\Cadence.obj" tests\CaptureCadence.cpp /link @libs "/OUT:$native\Cadence.exe" "$native\Capture.lib" d3d11.lib user32.lib windowsapp.lib
    if($LASTEXITCODE){throw 'Capture cadence harness did not build'}
    & "$native\Cadence.exe"
    if($LASTEXITCODE){throw 'Capture cadence test failed'}
} finally {Pop-Location}
