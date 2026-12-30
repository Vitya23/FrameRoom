package app.frameroom.companion;

import java.net.URI;

// No host names from the message are inserted into the policy. Verify the
// canonical source a second time at the boundary to the unprivileged view.
final class ChatVideoSource {
    final String url;
    final boolean file;
    private final String[] rule;
    ChatVideoSource(String kind,String url,String rules){
        if(url==null||url.length()>2048)throw new IllegalArgumentException();
        URI uri=URI.create(url);
        if(!https(uri))throw new IllegalArgumentException();
        file="file".equals(kind);
        for(String line:rules.split("\n")){
            String[] fields=line.trim().split(" ");
            if(fields.length<3||!fields[0].equals(kind)||!url.matches(fields[1]))continue;
            if(!inProvider(uri.getHost(),fields,!file))continue;
            rule=fields;this.url=url;return;
        }
        throw new IllegalArgumentException();
    }
    private static boolean https(URI uri){
        return "https".equals(uri.getScheme())&&uri.getHost()!=null&&uri.getUserInfo()==null&&
            (uri.getPort()==-1||uri.getPort()==443);
    }
    private static boolean inProvider(String host,String[] fields,boolean subdomains){
        for(int i=2;i<fields.length;i++)
            if(host.equals(fields[i])||(subdomains&&host.endsWith("."+fields[i])))return true;
        return false;
    }
    boolean allows(String link){
        if(file)return url.equals(link);
        try{
            URI uri=URI.create(link);
            return https(uri)&&inProvider(uri.getHost(),rule,true);
        }catch(IllegalArgumentException invalid){return false;}
    }
    String html(String template,String controls){
        String origin="https://"+URI.create(url).getHost(),src=url.replace("&","&amp;");
        String player=file?"<video controls autoplay playsinline controlslist=\"nodownload\" disablepictureinpicture src=\""+src+"\"></video>":
            "<iframe title=\"Видео\" sandbox=\"allow-scripts allow-same-origin\" referrerpolicy=\"origin\" allow=\"autoplay; encrypted-media\" src=\""+src+"\"></iframe>";
        String nonce=java.util.UUID.randomUUID().toString().replace("-","");
        if(file)player+=controls.replace("@NONCE@",nonce);
        return template.replace("@SCRIPT@",file?"'nonce-"+nonce+"'":"'none'").replace("@FRAME@",file?"'none'":origin).replace("@MEDIA@",file?origin:"'none'").replace("@PLAYER@",player);
    }
}
