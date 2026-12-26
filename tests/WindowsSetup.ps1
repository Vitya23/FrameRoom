#Requires -Version 7.2
# Never run the production installer here. Build a separate, unregistered
# setup with every destination redirected to a new directory in test-output.
param([string]$Iscc='ISCC.exe')
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $folder=[IO.Directory]::CreateDirectory((Join-Path (Get-Location) ('test-output/setup-'+[guid]::NewGuid().ToString('N')))).FullName
    $setup=Join-Path $folder 'TestSetup.exe'
    $app=Join-Path $folder 'Local/Programs/FrameRoom'
    $exe=Join-Path $app 'FrameRoom.exe'
    $profile=Join-Path $folder 'Local/FrameRoom/WebView2'
    $original=(Get-FileHash -LiteralPath dist/desktop/FrameRoom.exe).Hash
    $shell=New-Object -ComObject Shell.Application
    $links=New-Object -ComObject WScript.Shell
    & $Iscc -q -dIsolatedTest "-o$folder" scripts/FrameRoom.iss
    if ($LASTEXITCODE -or !(Test-Path -LiteralPath $setup)) {throw 'Test setup compilation failed'}
    $null=[IO.Directory]::CreateDirectory($profile)
    $marker=Join-Path $profile 'sentinel'
    $token=[guid]::NewGuid().ToString()
    [IO.File]::WriteAllText($marker,$token)

    function Invoke-FrameSetupTest([string]$File,[string]$Name,[string]$Tasks='',[switch]$Blocked) {
        $options=@('/SP-','/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',"/LOG=""$folder\$Name.log""")
        if ($Tasks) {$options+="/TASKS=""$Tasks"""}
        $p=Start-Process -FilePath $File -ArgumentList $options -WindowStyle Hidden -PassThru -Wait
        if (($p.ExitCode -eq 0) -eq [bool]$Blocked) {throw "Unexpected result $($p.ExitCode) for $Name in $folder"}
        if ([IO.File]::ReadAllText($marker) -cne $token) {throw 'User data modified'}
    }
    function Test-FrameShortcut([string]$Dir,[string]$Options='',[switch]$Absent) {
        $path=Join-Path $folder "$Dir/FrameRoom.lnk"
        if ($Absent) {
            if (Test-Path -LiteralPath $path) {throw "Unexpected $Dir shortcut"}
            return
        }
        if (!(Test-Path -LiteralPath $path)) {throw "Missing $Dir shortcut in $folder"}
        $link=$links.CreateShortcut($path)
        $item=$shell.Namespace((Split-Path $path)).ParseName('FrameRoom.lnk')
        if ($link.TargetPath -ne $exe -or $link.WorkingDirectory -ne $app -or $link.Arguments -cne $Options -or
            $item.ExtendedProperty('System.AppUserModel.ID') -cne 'FrameRoom.Desktop') {throw "Wrong shortcut in $path"}
    }
    $guard=[Threading.Mutex]::new($false,'Local\FrameRoom.Desktop.Running')
    try { Invoke-FrameSetupTest $setup 'blocked' -Blocked }
    finally { $guard.Dispose() }
    if(Test-Path -LiteralPath $exe) {throw 'Installed while host was running'}
    Invoke-FrameSetupTest $setup 'default'
    Test-FrameShortcut 'Start'
    Test-FrameShortcut 'Desktop' -Absent
    Test-FrameShortcut 'Startup' -Absent
    if ((Get-FileHash -LiteralPath $exe).Hash -cne $original) {throw 'Wrong payload'}
    $other=Join-Path $app 'unrelated.txt'
    [IO.File]::WriteAllText($other,$token)
    foreach ($task in 'window','tray','idle') {
        Invoke-FrameSetupTest $setup $task "desktop,$task"
        Test-FrameShortcut 'Start'
        Test-FrameShortcut 'Desktop'
        Test-FrameShortcut 'Startup' (@{window='--startup';tray='--tray';idle='--tray-idle'}[$task])
    }
    Invoke-FrameSetupTest $setup 'disable' 'manual'
    Test-FrameShortcut 'Desktop' -Absent
    Test-FrameShortcut 'Startup' -Absent
    Invoke-FrameSetupTest $setup 'restore' 'desktop,tray'
    $uninstall=Join-Path $app 'unins000.exe'
    $guard=[Threading.Mutex]::new($false,'Local\FrameRoom.Desktop.Running')
    try { Invoke-FrameSetupTest $uninstall 'blocked-remove' -Blocked }
    finally { $guard.Dispose() }
    if ((Get-FileHash -LiteralPath $exe).Hash -cne $original) {throw 'Removed while host was running'}
    Invoke-FrameSetupTest $uninstall 'remove'
    foreach($dir in 'Start','Desktop','Startup') {Test-FrameShortcut $dir -Absent}
    if ((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $uninstall) -or
        ([IO.File]::ReadAllText($other) -cne $token)) {throw 'Uninstall left binaries or touched unrelated files'}
    Write-Host 'Isolated install, running-host guards, exact payload, shortcut AppIDs, logon options, removal and profile retention OK'
} finally { Pop-Location }
