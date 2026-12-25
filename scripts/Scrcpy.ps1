# Only adb, its two Windows dependencies and the unmodified Android server
# are embedded. The full release archive stays in the local build cache.
$cache = [IO.Directory]::CreateDirectory((Join-Path $root 'android/build/tools')).FullName
$archive = Join-Path $cache 'scrcpy-win64-v5.2.zip'
if (!(Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest 'https://github.com/Genymobile/scrcpy/releases/download/v5.2/scrcpy-win64-v5.2.zip' -OutFile $archive
}
if ((Get-FileHash -LiteralPath $archive).Hash -ne 'F5F70ED1F7FA09577F1B6D79743623BFD52F325C5E4D3C37EEC6771D8234E0FA') {
    throw "Wrong scrcpy 5.2 release checksum in $archive"
}
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($component in 'adb.exe','AdbWinApi.dll','AdbWinUsbApi.dll','scrcpy-server','LICENSE.txt') {
        $item = $zip.GetEntry("scrcpy-win64-v5.2/$component")
        $file = Join-Path $folder $component
        [IO.Compression.ZipFileExtensions]::ExtractToFile($item, $file, $true)
        if ($component -eq 'LICENSE.txt') {
            $file = Join-Path $folder 'scrcpy.txt'
            $info = "scrcpy-server 5.2  |  Genymobile  |  https://github.com/Genymobile/scrcpy/releases/tag/v5.2`nAndroid Debug Bridge 37.0.4 for Windows  |  Android Open Source Project  |  https://developer.android.com/tools/adb`n"
            [IO.File]::WriteAllText($file, $info + [IO.File]::ReadAllText((Join-Path $folder $component)))
            $opts += "/resource:$file,stream/scrcpy.txt"
        } else {
            $opts += "/resource:$file,phone/$component"
        }
    }
} finally { $zip.Dispose() }
