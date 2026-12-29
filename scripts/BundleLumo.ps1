#Requires -Version 7.2
# The UI shares a single private closure. No runtime source evaluation,
# remote assets, script loader or node dependency in the Windows build.
param([string]$AndroidCss)
$ErrorActionPreference='Stop'
$base=Join-Path $PSScriptRoot '../app'
$js=@("window.createFrameLumo=async function(api){","'use strict';")
foreach ($module in 'mount','resources','fr-icons','data','app','conversations','messages','channel-files','attachments','profile-cloud','push','archive','mentions','voice','native30','calls','channels','rooms','avatar','dialogs','appearance','avatar-studio','call-guide','access','backup','devices','companion','controls','layout','documents30','messenger','share','media30','sound-editor','sounds','participant','channel-alerts','events','shell30','session') {
    $source=Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $base "lumo/$module.js")
    $js+="// $module.js"
    $js+=$source.Replace(' style="',' data-lumo-style="')
}
$js+='};'
$js -join "`n" | Set-Content -Encoding utf8NoBOM -LiteralPath (Join-Path $base 'stream/lumo-v3.js')
$css=foreach ($module in 'style','social','messages','camera','share','shell','avatar','backup','devices','channels','sounds','participant','channel-alerts','android','call-guide') {
    $file=Join-Path $base "lumo/$module.css"
    if (Test-Path -LiteralPath $file) { Get-Content -Raw -Encoding utf8 -LiteralPath $file }
}
function Write-Surface([string]$Target,[bool]$Mobile) {
    $skin=if($Mobile){'pocket30'}else{'studio30'}
    $modules=@('design30',$skin,'looks30')
    if($Mobile){$modules+='touch30'}
    $surface=foreach($module in $modules+@('startup30','shell30','appearance','avatar-studio','native30','media30','details30','fit30','mentions','shareFit30','voiceFit30','parity30')){
        Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $base "lumo/$module.css")
    }
    (@('@layer legacy {')+$css+@('}')+$surface) -join "`n" | Set-Content -Encoding utf8NoBOM -LiteralPath $Target
}
Write-Surface (Join-Path $base 'stream/lumo-v3.css') $false
if($AndroidCss){Write-Surface $AndroidCss $true}
