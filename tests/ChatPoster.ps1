# Both policy checks are entirely offline. Only parse synthetic responses.
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$Work)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=[IO.Directory]::CreateDirectory($Work).FullName
& "$env:JAVA_HOME\bin\javac.exe" --release 11 -encoding UTF-8 -cp $env:ANDROID_JAR -d $box "$root\mobile-android\src\ChatPoster.java" "$PSScriptRoot\ChatPosterTest.java"
if($LASTEXITCODE){throw 'Cannot compile ChatPosterTest'}
& "$env:JAVA_HOME\bin\java.exe" -cp "$box;$env:ANDROID_JAR" app.frameroom.companion.ChatPosterTest "$root\src\ChatPoster.rules"
if($LASTEXITCODE){throw 'Android metadata policy failed'}
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /warnaserror+ /platform:x64 "/out:$box\ChatPosterTest.exe" "$PSScriptRoot\ChatPosterTest.cs"
if($LASTEXITCODE){throw 'Cannot compile desktop poster test'}
& "$box\ChatPosterTest.exe" $Exe
if($LASTEXITCODE){throw 'Desktop metadata policy failed'}
