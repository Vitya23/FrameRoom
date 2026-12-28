package app.frameroom.companion;

import android.os.SystemClock;
import java.io.PrintWriter;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONObject;

/** Main thread only. Keep a short-lived projection of the visible diagnostics panel. */
final class UsbReport {
    private static final long TTL_MS=6000;
    private static final String[] NETWORK={"wifi","ethernet","mobile","vpn","offline","other"};
    private static final String[] PHASE={"setup","opening","ticket","connecting","confirm","waiting","online","reconnecting","closed"};
    private static final String[] STAGE={"selection","binding","tcp","tls","admission","incoming","failed",
        "identity","confirm","online","closed"};
    private static final String[] MODE={"lan","mobile","vpn"};
    private static final String[] TRANSLATION={"nat64","clat"};
    private static final String[] PATH={"off","checking","ready","active","unavailable","lost"};
    private static final String[] FAMILY={"IPv4","IPv6"};
    private static final String[] REASON={"offline","vpn","novpn","vpnfamily","vpnroute","lanroute","vpnbind","vpnchanged",
        "changed","blocked","denied","cellbind","cellroute","noipv6","noipv4","cellular","cellpending",
        "unknownnet","vpnpending","vpnonly","novpnoffer","nolan","nomobile","wrongmode","invalid","pin",
        "expired","identity","rejected","nopeer","timeout","refused","unreachable","handshake","bind",
        "version","busy","listen","closed","io","storage","unbound"};
    private static final String[] ISSUE={"nosource","self","nomatch","excluded","ambiguous","interface","unknown"};

    private final ArrayList<String> lines=new ArrayList<>(18);
    private long captured;

    // Return constants only. Never retain the incoming JSON, coerce a value to
    // text, or log an unknown field, even in response to malformed input.
    private static String allowed(JSONObject source,String key,String[] choices){
        Object value=source.opt(key);
        for(String choice:choices)if(choice.equals(value))return choice;
        return null;
    }
    private static void field(StringBuilder line,String key,String value){
        if(value==null)return;
        if(line.length()>0)line.append(' ');
        line.append(key).append('=').append(value);
    }
    private static void flags(StringBuilder line,JSONObject source,String... keys){
        for(String key:keys){
            Object value=source.opt(key);
            if(value instanceof Boolean)field(line,key,Boolean.TRUE.equals(value)?"true":"false");
        }
    }
    void update(JSONObject m){
        clear();
        if(m==null||!"roomUsb".equals(m.opt("op"))||!Boolean.TRUE.equals(m.opt("visible")))return;
        String network=allowed(m,"network",NETWORK),phase=allowed(m,"phase",PHASE);
        if(network==null||phase==null)return;
        captured=SystemClock.elapsedRealtime();
        StringBuilder status=new StringBuilder();
        field(status,"network",network);
        field(status,"phase",phase);
        field(status,"reverse",allowed(m,"reverse",PATH));
        field(status,"udp",allowed(m,"udp",PATH));
        flags(status,m,"blocked");
        if("mobile".equals(network))flags(status,m,"addr4","addr6","route4","route6","cellNat64","cellClat");
        if("vpn".equals(network)){
            flags(status,m,"vpn4","vpn6","allowLan","lanAvailable");
            field(status,"via",allowed(m,"via",new String[]{"wifi","mobile","ethernet","other"}));
        }
        lines.add(status.toString());

        StringBuilder offered=new StringBuilder();
        flags(offered,m,"lan4","lan6","public4","public6","tunnel4","tunnel6");
        if(offered.length()>0)lines.add(offered.toString());

        JSONArray events=m.optJSONArray("events");
        if(events==null)return;
        for(int i=Math.max(0,events.length()-16);i<events.length();i++){
            JSONObject event=events.optJSONObject(i);
            if(event==null)continue;
            String stage=allowed(event,"stage",STAGE);
            if(stage==null)continue;
            String mode=allowed(event,"mode",MODE),reason=allowed(event,"reason",REASON);
            StringBuilder line=new StringBuilder("event");
            field(line,"stage",stage);
            field(line,"network",allowed(event,"network",NETWORK));
            field(line,"mode",mode);
            field(line,"family",allowed(event,"family",FAMILY));
            if("mobile".equals(mode)&&"IPv4".equals(event.opt("family")))
                field(line,"translation",allowed(event,"translation",TRANSLATION));
            field(line,"reason",reason);
            if("vpnroute".equals(reason)||"lanroute".equals(reason)||"cellroute".equals(reason))field(line,"issue",allowed(event,"issue",ISSUE));
            if("vpn".equals(mode))flags(line,event,"tunnel");
            lines.add(line.toString());
        }
    }
    void clear(){
        lines.clear();captured=0;
    }
    void dump(PrintWriter out){
        long age=SystemClock.elapsedRealtime()-captured;
        if(lines.isEmpty()||age<0||age>=TTL_MS){
            clear();
            out.println("FRM_USB inactive");
            return;
        }
        for(String line:lines)out.println("FRM_USB "+line);
    }
}
