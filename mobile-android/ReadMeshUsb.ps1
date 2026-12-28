#Requires -Version 7.2
# Read-only. The device must be explicitly authorized by its owner.
# A single USB transport is mandatory; no screenshots, full dumps or logcat.
param(
    [Parameter(Mandatory)][string]$AdbPath,
    [ValidateRange(1024,65535)][int]$Port=5047
)
$ErrorActionPreference='Stop'
$adb=(Resolve-Path -LiteralPath $AdbPath).Path
$state=& $adb -P $Port -d get-state 2>&1
if($LASTEXITCODE){
    $problem=$state -join ' '
    if($problem -match 'unauthorized'){Write-Output 'Ожидается разрешение отладки USB на телефоне.'}
    elseif($problem -match 'no devices|no device|not found'){Write-Output 'ADB не видит Android по USB.'}
    elseif($problem -match 'more than one'){Write-Output 'Подключено несколько Android. Нужен один телефон.'}
    elseif($problem -match 'offline'){Write-Output 'Телефон пока не готов к обмену по USB.'}
    else{Write-Output 'Подключение к ADB недоступно.'}
    return
}
Write-Output 'USB подключён.'
$versions=@(& $adb -P $Port -d shell "dumpsys package app.frameroom.companion | grep -E '^[ ]+version(Name|Code)='")
if(!$versions.Count){Write-Output 'Не удалось определить версию FrameRoom.';return}
foreach($v in $versions){
    if($v -match 'version(Name|Code)=([0-9.]+)'){Write-Output ($Matches[1]+' '+$Matches[2])}
}
if(!($versions -match 'versionCode=([0-9]+)') -or [int]([regex]::Match(($versions -join ' '),'versionCode=([0-9]+)').Groups[1].Value) -lt 6){
    Write-Output 'USB-сводка доступна с FrameRoom 0.3.3.'
    return
}
# Filter on the device before data reaches adb. Ignore Android's activity headers.
$snapshot=@(& $adb -P $Port -d shell "dumpsys activity app.frameroom.companion/.Main --frameroom-mesh | grep '^FRM_USB '")
$fields=@($snapshot|Where-Object {$_ -cmatch '^FRM_USB (inactive|(event )?[a-zA-Z0-9= ]{1,220})$'}|Select-Object -First 18)
if(!$fields.Count -or $fields -contains 'FRM_USB inactive'){
    Write-Output 'Откройте «Диагностика сети» в FrameRoom на телефоне и оставьте окно на экране.'
    return
}
$fields
