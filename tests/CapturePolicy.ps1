# Compile only the policy under .NET Framework.
# No native exports, screen enumeration, network, UI or profile access.
$ErrorActionPreference='Stop'
$source=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../src/CaptureHost.cs'))
$source=$source.Replace('internal static class CaptureHost','public static partial class CaptureHost')
$source+=@'
static class Updates { internal static byte[] Resource(string s){throw new InvalidOperationException();} }
static class ProcessAudio { internal static uint Build=19045; internal static uint WindowsBuild(){return Build;} }
public static partial class CaptureHost {
    static void Assert(bool value){if(!value)throw new InvalidOperationException("Capture policy failed");}
    static Settings Source(bool window,int handle,string identity){
        return new Settings{item=new Item{window=window,handle=new IntPtr(handle),continuity=identity}};
    }
    public static void Main(){
        Assert(Compatibility());
        ProcessAudio.Build=22621;Assert(!Compatibility());
        var a=Source(false,1,"a");
        Assert(a.CanRestoreWgc(true,true));
        a.strict=true;
        Assert(!a.CanRestoreWgc(true,true)&&!a.CanRestoreWgc(false,false)&&a.CanRestoreWgc(false,true));
        Assert(a.Reserve());
        foreach(var other in new []{Source(true,1,"a"),Source(false,2,"a"),Source(false,1,null),Source(false,1,"b")}){
            other.Link(a);
            Assert(!a.Paused&&other.previous==null&&a.next==null);
        }
        var b=Source(false,1,"a");
        b.Link(a);
        Assert(a.Paused&&!b.Reserve());
        a.duplicating=false;
        Assert(!a.Reserve()&&b.Reserve());
        b.duplicating=false;b.Unlink(); // cancelled preview
        Assert(!a.Paused&&a.Reserve());
        b.Link(a);b.border=true;Assert(!a.Paused);
        b.border=false;a.duplicating=false;
        Assert(b.Reserve());a.Unlink(); // confirmed replacement
        Assert(b.previous==null&&b.duplicating);
        Assert(Retryable(unchecked((int)0x80004005),true));
        Assert(Retryable(unchecked((int)0x887A0026),false));
        foreach(uint code in new uint[]{0x80070005,0x887A002B,0x887A0028})
            Assert(Refused((int)code)&&!Retryable((int)code,false)&&!Retryable((int)code,true));
    }
}
'@
$folder=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../test-output/capture-policy'))
[void][IO.Directory]::CreateDirectory($folder)
[IO.File]::WriteAllText("$folder/Policy.cs",$source)
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror+ /codepage:65001 /platform:x64 /r:System.Drawing.dll /r:System.Web.Extensions.dll "/out:$folder\Policy.exe" "$folder\Policy.cs"
if($LASTEXITCODE){throw 'Capture policy test did not build'}
& "$folder/Policy.exe"
if($LASTEXITCODE){throw 'Capture policy test failed'}
Write-Output 'Capture policy OK: Windows 10/11, exact target, monitor transfer, cancel, commit, strict preference, access denied'
