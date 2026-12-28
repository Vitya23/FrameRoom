#Requires -Version 7.2
# The UI shares a single private closure. No runtime source evaluation,
# remote assets, script loader or node dependency in the Windows build.
$ErrorActionPreference='Stop'
$base=Join-Path $PSScriptRoot '../app'
$js=@("window.createFrameLumo=async function(api){","'use strict';")
foreach ($module in 'mount','resources','data','app','conversations','messages','channel-files','attachments','push','archive','mentions','voice','calls','channels','rooms','avatar','dialogs','call-guide','access','backup','devices','companion','controls','layout','messenger','share','sound-editor','sounds','participant','channel-alerts','events','session') {
    $source=Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $base "lumo/$module.js")
    $js+="// $module.js"
    $js+=$source.Replace(' style="',' data-lumo-style="')
}
$js+='};'
$js -join "`n" | Set-Content -Encoding utf8NoBOM -LiteralPath (Join-Path $base 'stream/lumo-v3.js')
$css=foreach ($module in 'style','social','messages','camera','share','shell','avatar','backup','devices','channels','mentions','sounds','participant','channel-alerts','android','call-guide') {
    $file=Join-Path $base "lumo/$module.css"
    if (Test-Path -LiteralPath $file) { Get-Content -Raw -Encoding utf8 -LiteralPath $file }
}
$css -join "`n" | Set-Content -Encoding utf8NoBOM -LiteralPath (Join-Path $base 'stream/lumo-v3.css')
