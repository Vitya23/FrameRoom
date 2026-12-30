package app.frameroom.companion;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

// Only a public ID from a locally sent message can select a metadata URL.
// Never follow an HTTP redirect or load markup in the chat WebView.
final class ChatPoster {
    final String endpoint;
    private final String[] rule;
    ChatPoster(String kind,String url,String rules){
        if(url==null||url.length()>512)throw new IllegalArgumentException();
        for(String row:rules.split("\n")){
            String[] fields=row.trim().split(" ");
            if(fields.length<5||!fields[0].equals(kind))continue;
            Matcher match=Pattern.compile(fields[1]).matcher(url);
            if(!match.matches())continue;
            rule=fields;endpoint=match.replaceFirst(fields[2]);return;
        }
        throw new IllegalArgumentException();
    }
    boolean allowed(String image){
        if(image==null||image.length()>2048||!image.matches("https://[a-z0-9.-]+/[a-zA-Z0-9_%~!$&()+,;=:@/?*.-]+"))return false;
        try{
            String host=URI.create(image).getHost();
            if(host==null)return false;
            for(int i=4;i<rule.length;i++)
                if(host.equals(rule[i])||("vk".equals(rule[0])&&host.endsWith("."+rule[i])))return true;
        }catch(IllegalArgumentException invalid){return false;}
        return false;
    }
    private static String attribute(String tag,String key){
        Matcher m=Pattern.compile("\\s(?:"+key+")\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')",Pattern.CASE_INSENSITIVE).matcher(tag);
        if(!m.find())return "";
        return (m.group(1)==null?m.group(2):m.group(1)).replace("&quot;","\"").replace("&apos;","'")
            .replace("&#39;","'").replace("&lt;","<").replace("&gt;",">").replace("&amp;","&");
    }
    String[] parse(String text)throws IOException,JSONException{
        String title="",image="";
        if("json".equals(rule[3])){
            JSONObject json=new JSONObject(text);
            title=json.getString("title");image=json.getString("thumbnail_url");
        }else{
            Matcher item=Pattern.compile("<meta\\s[^<>]{1,4096}>",Pattern.CASE_INSENSITIVE).matcher(text);
            while(item.find()){
                String name=attribute(item.group(),"property|name");
                if("og:title".equals(name)&&title.isEmpty())title=attribute(item.group(),"content");
                if("og:image".equals(name)&&image.isEmpty())image=attribute(item.group(),"content");
                if(!title.isEmpty()&&!image.isEmpty())break;
            }
        }
        if(title.trim().isEmpty()||title.length()>1024||!allowed(image))throw new IOException();
        return new String[]{title,image};
    }
    private static byte[] read(String url,String accept,int cap,boolean headOnly)throws IOException{
        long deadline=System.nanoTime()+6500000000L;
        HttpsURLConnection connection=(HttpsURLConnection)new URL(url).openConnection();
        connection.setConnectTimeout(4500);connection.setReadTimeout(3000);
        connection.setInstanceFollowRedirects(false);connection.setUseCaches(false);
        connection.setRequestProperty("Accept-Encoding","identity");connection.setRequestProperty("Accept",accept);
        connection.setRequestProperty("User-Agent","FrameRoom/1.0 (video link preview)");
        connection.setRequestProperty("Cookie","");connection.setRequestProperty("Connection","close");
        try{
            if(connection.getResponseCode()!=200)throw new IOException();
            String type=connection.getContentType();
            if(type==null||!Arrays.asList(accept.split(",")).contains(type.split(";")[0].trim().toLowerCase(Locale.ROOT))
               ||(!headOnly&&connection.getContentLengthLong()>cap))throw new IOException();
            try(InputStream stream=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buffer=new byte[8192];
                while(out.size()<cap){
                    if(System.nanoTime()>deadline)throw new IOException();
                    int n=stream.read(buffer,0,Math.min(buffer.length,cap-out.size()));
                    if(n<0)break;
                    out.write(buffer,0,n);
                }
                if(!headOnly&&out.size()>=cap)throw new IOException();
                return out.toByteArray();
            }
        }finally{connection.disconnect();}
    }
    String[] fetch()throws IOException,JSONException{
        boolean og="og".equals(rule[3]);
        byte[] bytes=read(endpoint,og?"text/html":"application/json",og?196608:65536,og);
        String[] data=parse(new String(bytes,StandardCharsets.UTF_8));
        return new String[]{data[0],Base64.getEncoder().encodeToString(read(data[1],"image/jpeg,image/webp,image/png",393216,false))};
    }
}
