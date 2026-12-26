# Build the embedded x64 Windows Graphics Capture component without a runtime install.
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ build tools with a Windows 10/11 SDK' }
$vc = Get-ChildItem -LiteralPath (Join-Path $vs 'VC\Tools\MSVC') -Directory | Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
$kits = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$sdk = Get-ChildItem -LiteralPath (Join-Path $kits 'Include') -Directory | Where-Object {
    Test-Path (Join-Path $_.FullName 'cppwinrt\winrt\Windows.Graphics.Capture.h')
} | Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
if (!$sdk) { throw 'Install the Windows SDK with C++/WinRT' }
$inc = @("/I$($vc.FullName)\include") + @('ucrt','um','shared','winrt','cppwinrt' | ForEach-Object { "/I$($sdk.FullName)\$_" })
$libs = @("/libpath:$($vc.FullName)\lib\x64","/libpath:$kits\Lib\$($sdk.Name)\um\x64","/libpath:$kits\Lib\$($sdk.Name)\ucrt\x64")
$native = [IO.Directory]::CreateDirectory((Join-Path $root "$output/native")).FullName
& "$kits\bin\$($sdk.Name)\x64\fxc.exe" /nologo /T cs_5_0 /E convert /O3 /Vn shader /Fh "$native\Scale.h" src\Scale.hlsl
if ($LASTEXITCODE) { throw 'Shader compilation failed' }
& "$kits\bin\$($sdk.Name)\x64\fxc.exe" /nologo /T cs_5_0 /E draw /O3 /Vn previewShader /Fh "$native\PreviewShader.h" src\Preview.hlsl
if ($LASTEXITCODE) { throw 'Preview shader compilation failed' }
& "$($vc.FullName)\bin\Hostx64\x64\cl.exe" /nologo /std:c++17 /EHsc /O2 /MT /LD /guard:cf /DUNICODE /D_UNICODE /permissive- @inc "/I$native" "/Fo$native\Capture.obj" src\Capture.cpp /link @libs /DYNAMICBASE /NXCOMPAT /guard:cf "/IMPLIB:$native\Capture.lib" "/OUT:$native\Capture.dll" d3d11.lib dxgi.lib user32.lib gdi32.lib dwmapi.lib windowsapp.lib
if ($LASTEXITCODE) { throw 'Capture component compilation failed' }
