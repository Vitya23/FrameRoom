# Load only the small visibility state class from a local test assembly.
param([Parameter(Mandatory=$true)][string]$DesktopExe)
$ErrorActionPreference='Stop'
$assembly=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $DesktopExe)))
$type=$assembly.GetType('DesktopWindow+PanelVisibility',$true)
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
$select=$type.GetMethod('Select',$flags)
$update=$type.GetMethod('Update',$flags)
$call=[Activator]::CreateInstance($type,$true)
$share=[Activator]::CreateInstance($type,$true)
function Assert-FrameRoomBar($bar,[bool]$active,[bool]$minimized,[bool]$expected){
    if($update.Invoke($bar,@($active,$minimized)) -ne $expected){throw "Unexpected panel state, active $active, minimized $minimized"}
}
Assert-FrameRoomBar $share $true $true $true
$select.Invoke($share,@($false))
Assert-FrameRoomBar $share $true $true $false
Assert-FrameRoomBar $call $true $true $true
Assert-FrameRoomBar $share $true $false $false
Assert-FrameRoomBar $share $true $true $false
$select.Invoke($share,@($true))
Assert-FrameRoomBar $share $true $true $true
Assert-FrameRoomBar $share $true $false $true
$select.Invoke($share,@($false))
Assert-FrameRoomBar $share $false $true $false
Assert-FrameRoomBar $share $true $true $true
$select.Invoke($call,@($false))
Assert-FrameRoomBar $call $true $true $false
Assert-FrameRoomBar $share $true $true $true
Write-Host 'PASS independent capture and call rows, hide, restore from tray, new share reset'
