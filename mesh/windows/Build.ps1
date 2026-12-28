#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WebRoot,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot)
$web = (Get-Item -LiteralPath $WebRoot).FullName
if (!(Test-Path -LiteralPath (Join-Path $web 'index.html') -PathType Leaf)) { throw 'Expected a built Mesh site' }
$out = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)).FullName
if ([IO.Path]::GetRelativePath($web, $out) -notmatch '^\.\.([\\/]|$)' -and [IO.Path]::GetPathRoot($web) -eq [IO.Path]::GetPathRoot($out)) {
    throw 'Use an output folder outside the site'
}
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (!(Test-Path -LiteralPath $compiler)) { throw 'Microsoft .NET Framework 4.8 is required' }
# Same local SDK as scripts/Desktop.ps1. This target never downloads anything.
$version = '1.0.4402.50'
$sdk = Join-Path $root "dist/webview2/$version/microsoft.web.webview2.$version.nupkg"
if ((Get-FileHash -LiteralPath $sdk).Hash -cne 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B') {
    throw 'Unexpected local WebView2 SDK'
}
$exe = Join-Path $out 'FrameRoom-Mesh.exe'
$build = [IO.Directory]::CreateDirectory((Join-Path $out ([guid]::NewGuid().ToString('N')))).FullName
$temporary = [Collections.Generic.List[string]]::new()
try {
    $options = @('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/warnaserror+',
        '/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:System.Security.dll',
        "/win32icon:$root/src/FrameRoom.ico","/win32manifest:$PSScriptRoot/Mesh.manifest","/out:$exe")
    $archive = [IO.Compression.ZipFile]::OpenRead($sdk)
    try {
        foreach ($entry in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',
            'runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt') {
            $name = Split-Path $entry -Leaf
            if ($name.EndsWith('.txt')) { $name = "WebView2-$name" }
            $target = Join-Path $build $name
            $temporary.Add($target)
            [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry),$target)
            if ($entry.StartsWith('lib/')) { $options += "/r:$target" }
            $options += "/resource:$target,$name"
        }
    } finally { $archive.Dispose() }
    foreach ($item in Get-ChildItem -LiteralPath $web -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Links cannot be bundled' }
        if ($item.PSIsContainer) { continue }
        $name = [IO.Path]::GetRelativePath($web,$item.FullName).Replace('\','/')
        if ($name -cnotmatch '^(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:html|js|css|svg|png|webp|woff2|txt)$') {
            throw "Unsupported Mesh asset $name"
        }
        $options += "/resource:$($item.FullName),web/$name"
    }
    foreach ($name in 'Program.cs','Window.cs','Protocol.cs','Mesh.cs','Loopback.cs') {
        $options += Join-Path $PSScriptRoot $name
    }
    & $compiler @options
    if ($LASTEXITCODE) { throw 'FrameRoom Mesh compilation failed' }
    Write-Host "FrameRoom Mesh x64  $exe"
} finally {
    foreach ($path in $temporary) { [IO.File]::Delete($path) }
    [IO.Directory]::Delete($build)
}
