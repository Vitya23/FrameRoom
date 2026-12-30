package app.frameroom.companion;

import java.nio.file.Files;
import java.nio.file.Path;

public final class ChatPosterTest {
    private static void check(boolean pass){if(!pass)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        String rules=Files.readString(Path.of(args[0]));
        String youtube="https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83";
        ChatPoster yt=new ChatPoster("youtube",youtube,rules);
        check(yt.endpoint.equals("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DABC_1234-xy"));
        check(yt.allowed("https://i.ytimg.com/vi/ABC_1234-xy/hqdefault.jpg"));
        for(String url:new String[]{"https://i.ytimg.com.evil.invalid/p.jpg","http://i.ytimg.com/a.jpg","file:///etc/passwd",
              "https://evil.invalid@i.ytimg.com/a.jpg","https://i.ytimg.com:8080/a.jpg","https://127.0.0.1/a.jpg","data:image/png;base64,AA=="})
            check(!yt.allowed(url));
        String vk="https://vkvideo.ru/video_ext.php?oid=-124&id=877&autoplay=1";
        ChatPoster v=new ChatPoster("vk",vk,rules);
        check(v.endpoint.equals("https://vkvideo.ru/video-124_877"));
        String[] fields=v.parse("<meta property='og:title' content='Рассвет &amp; закат'><meta content=\"https://sun9-2.userapi.com/abc.jpg?x=1&amp;y=2\" property=\"og:image\">");
        check(fields[0].equals("Рассвет & закат")&&fields[1].endsWith("?x=1&y=2"));
        check(!v.allowed("https://fakeuserapi.com/abc.jpg"));
        check(new ChatPoster("rutube","https://rutube.ru/play/embed/"+"f".repeat(32)+"/?autoplay=1",rules)
                .endpoint.equals("https://rutube.ru/video/"+"f".repeat(32)+"/"));
        check(new ChatPoster("vimeo","https://player.vimeo.com/video/1234?dnt=1&autoplay=1",rules)
                .endpoint.equals("https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F1234"));
        for(String url:new String[]{vk.replace("&autoplay","&hash=deadbeef&autoplay"),youtube+"&evil=1",
                "https://player.vimeo.com/video/1234?h=12345678&dnt=1&autoplay=1","https://cdn.discordapp.com/a.mp4"}){
            for(String kind:new String[]{"vk","vimeo","youtube","file"}){
                try{new ChatPoster(kind,url,rules);throw new AssertionError();}
                catch(IllegalArgumentException expected){}
            }
        }
        System.out.println("PASS Android public video IDs, metadata endpoints, Open Graph parsing and image host boundaries");
    }
}
