# Standalone MSVC check. No installed application or GPU is required.
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try{
    $vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    $vc=Get-ChildItem -LiteralPath (Join-Path $vs 'VC\Tools\MSVC') -Directory | Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
    $kits=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
    $sdk=Get-ChildItem -LiteralPath (Join-Path $kits 'Include') -Directory | Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
    $dir=[IO.Directory]::CreateDirectory((Join-Path (Get-Location) 'test-output/pacing')).FullName
    & "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /W4 /WX /MT /permissive- "/I$($vc.FullName)\include" "/I$($sdk.FullName)\ucrt" "/Fo$dir\Pacing.obj" tests\PlayerPacing.cpp /link "/LIBPATH:$($vc.FullName)\lib\x64" "/LIBPATH:$kits\Lib\$($sdk.Name)\ucrt\x64" "/LIBPATH:$kits\Lib\$($sdk.Name)\um\x64" "/out:$dir\Pacing.exe"
    if($LASTEXITCODE){throw 'Pacing test compilation failed'}
    & "$dir\Pacing.exe"
    if($LASTEXITCODE){throw 'Pacing test failed'}
}finally{Pop-Location}
