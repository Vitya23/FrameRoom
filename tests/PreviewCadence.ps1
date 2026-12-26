# Interactive, synthetic windows only. -BuildOnly never launches the harness.
param([switch]$BuildOnly,[switch]$FullHD)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try{
    $root=(Get-Location).Path
    $output='test-output/preview-cadence'
    . ./scripts/Capture.ps1
    & "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /DUNICODE /D_UNICODE /permissive- @inc "/Fo$native\PreviewCadence.obj" tests\PreviewCadence.cpp /link @libs "/OUT:$native\PreviewCadence.exe" "$native\Capture.lib" d3d11.lib user32.lib windowsapp.lib
    if($LASTEXITCODE){throw 'Preview cadence harness failed to compile'}
    if(!$BuildOnly){
        if($FullHD){& "$native\PreviewCadence.exe" --fullhd}
        else{& "$native\PreviewCadence.exe"}
        if($LASTEXITCODE){throw 'Preview cadence test failed'}
    }
}finally{Pop-Location}
