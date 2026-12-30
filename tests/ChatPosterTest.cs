using System;
using System.IO;
using System.Reflection;

// Exercise the desktop serializer in its production .NET Framework runtime.
static class ChatPosterTest {
    static void Check(bool result){if(!result)throw new InvalidDataException();}
    static void Main(string[] args){
        var type=Assembly.Load(File.ReadAllBytes(args[0])).GetType("ChatPoster",true);
        const BindingFlags flags=BindingFlags.NonPublic|BindingFlags.Instance;
        var ctor=type.GetConstructors(flags)[0];
        var allow=type.GetMethod("Allowed",flags);
        var parse=type.GetMethod("Parse",flags);
        var endpoint=type.GetField("Endpoint",flags);
        const string yt="https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83";
        var obj=ctor.Invoke(new object[]{"youtube",yt});
        Check((string)endpoint.GetValue(obj)=="https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DABC_1234-xy");
        foreach(string url in new[]{"https://i.ytimg.com.evil.invalid/x","https://evil.invalid@i.ytimg.com/x","http://i.ytimg.com/x",
            "https://localhost/x","https://i.ytimg.com:80/x","file:///x","https://127.0.0.1/x"})
            Check(!(bool)allow.Invoke(obj,new object[]{url}));
        const string json="{\"title\":\"Тест\",\"thumbnail_url\":\"https://i.ytimg.com/vi/ABC_1234-xy/hqdefault.jpg\",\"html\":\"<script>ignored</script>\"}";
        var result=(string[])parse.Invoke(obj,new object[]{json});
        Check(result.Length==2&&result[0]=="Тест");
        const string vk="https://vkvideo.ru/video_ext.php?oid=-124&id=877&autoplay=1";
        obj=ctor.Invoke(new object[]{"vk",vk});
        Check((string)endpoint.GetValue(obj)=="https://vkvideo.ru/video-124_877");
        const string og="<meta property=\"og:title\" content=\"Рассвет &amp; закат\"><meta content=\"https://sun9-2.userapi.com/abc.jpg?x=1&amp;y=2\" property=\"og:image\">";
        result=(string[])parse.Invoke(obj,new object[]{og});
        Check(result[0]=="Рассвет & закат"&&result[1].EndsWith("?x=1&y=2"));
        foreach(string url in new[]{vk.Replace("&autoplay","&hash=deadbeef&autoplay"),yt+"&evil=1",
            "https://player.vimeo.com/video/1234?h=12345678&dnt=1&autoplay=1","https://cdn.discordapp.com/a.mp4"}){
            foreach(string kind in new[]{"vk","youtube","vimeo","file"}){
                try{ctor.Invoke(new object[]{kind,url});}
                catch(TargetInvocationException e){if(e.InnerException is ArgumentException)continue;throw;}
                throw new InvalidDataException();
            }
        }
        Console.WriteLine("PASS Windows metadata endpoints, oEmbed and Open Graph parsing, image host boundaries");
    }
}
