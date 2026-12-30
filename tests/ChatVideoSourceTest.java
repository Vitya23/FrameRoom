package app.frameroom.companion;
import java.nio.file.Files;
import java.nio.file.Path;

public final class ChatVideoSourceTest {
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        Path root=Path.of(args[0]),out=Path.of(args[1]);
        String rules=Files.readString(root.resolve("ChatVideo.rules"));
        String template=Files.readString(root.resolve("ChatVideo.html"));
        String controls=Files.readString(root.resolve("ChatVideoControls.html"));
        String embed="https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83";
        String file="https://cdn.discordapp.com/movie.webm?x=1&y=2";
        for(String url:new String[]{"file:///movie.webm","https://127.0.0.1/movie.webm","https://cdn.discordapp.com.evil.example/movie.webm",
            "https://evil.cdn.discordapp.com/movie.webm","https://cdn.discordapp.com/movie.webm#url",file+"\"","http://cdn.discordapp.com/a.mp4"}){
            try{new ChatVideoSource("file",url,rules);throw new AssertionError(url);}
            catch(IllegalArgumentException expected){}
        }
        ChatVideoSource a=new ChatVideoSource("file",file,rules),b=new ChatVideoSource("youtube",embed,rules);
        check(a.allows(file)&&!a.allows(file+"2")&&!a.allows(embed));
        check(b.allows(embed)&&b.allows("https://a.googlevideo.com/a")&&!b.allows("https://youtube.com.evil.test/")
              &&!b.allows("https://notyoutube.com/")&&!b.allows("https://youtube.com:99")&&!b.allows("https://localhost/"));
        String direct=a.html(template,controls),frame=b.html(template,"");
        check(direct.contains("x=1&amp;y=2")&&!direct.contains("<iframe")&&!direct.contains("@NONCE@"));
        check(frame.contains("sandbox=\"allow-scripts allow-same-origin\"")&&!frame.contains("<script"));
        Files.writeString(out.resolve("android-file.html"),direct);
        Files.writeString(out.resolve("android-embed.html"),frame);
        System.out.println("PASS Android canonical media, deny unexpected destinations, generate local player");
    }
}
