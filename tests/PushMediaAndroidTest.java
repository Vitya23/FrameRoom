package app.frameroom.companion;

import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.*;

public final class PushMediaAndroidTest {
    private static final long NOW=1800000000000L, END=NOW+259205000L;
    private static final String ID="1".repeat(32), SECRET="a".repeat(64), HASH="b".repeat(64);
    private static JSONObject request(String op){
        return obj("op",op,"id",ID,"secret",SECRET);
    }
    private static JSONObject start(){
        return obj("op","mediaStart","id",ID,"secret",SECRET,"target",HASH,"grant",SECRET,"kind","voice",
            "size",8388608,"until",END,"readers",new JSONArray().put(HASH).put(SECRET).put("c".repeat(64)));
    }
    private static JSONObject field(JSONObject source,String key,Object value)throws Exception{
        return source.put(key,value);
    }
    private static JSONObject put(Object body){
        return obj("op","mediaPut","id",ID,"secret",SECRET,"index",15,"body",body);
    }
    private static void reject(JSONObject request){
        try{mediaRequest(request,NOW);throw new AssertionError("accepted invalid request");}
        catch(IllegalArgumentException expected){}
    }
    private static void rejectReply(String op,JSONObject reply){
        try{mediaResponse(op,reply);throw new AssertionError("accepted invalid reply");}
        catch(IOException expected){assert error(expected).equals("relay");}
    }
    public static void main(String[] args)throws Exception{
        String max="A".repeat(699088);
        assert mediaRequest(start(),NOW).length()==9;
        JSONObject resumed=mediaRequest(field(start(),"resume",true),NOW);
        assert resumed.length()==10&&Boolean.TRUE.equals(resumed.opt("resume"));
        for(Object value:new Object[]{false,1,"true",new JSONObject()})reject(field(start(),"resume",value));
        reject(field(field(start(),"resume",true),"extra",true));
        reject(field(put(max),"resume",true));
        reject(field(field(request("mediaGet"),"index",0),"resume",true));
        reject(field(request("mediaAck"),"resume",true));
        for(String kind:new String[]{"photo","file","voice"})mediaRequest(field(start(),"kind",kind),NOW);
        mediaRequest(field(start(),"size",1),NOW);
        mediaRequest(put(max),NOW);
        mediaRequest(put("A".repeat(39)),NOW);
        mediaRequest(field(request("mediaGet"),"index",0),NOW);
        mediaRequest(request("mediaAck"),NOW);
        reject(request("send"));
        reject(field(start(),"owner",SECRET));
        reject(field(start(),"secret",123));
        reject(field(start(),"id",HASH));
        reject(field(start(),"target","x".repeat(64)));
        reject(field(start(),"grant",""));
        reject(field(start(),"kind","channel"));
        reject(field(start(),"readers",new JSONArray()));
        reject(field(start(),"readers",new JSONArray().put(HASH).put(HASH)));
        reject(field(start(),"readers",new JSONArray().put(ID)));
        reject(field(start(),"readers",new JSONArray().put(HASH).put(SECRET).put(ID+ID).put("d".repeat(64))));
        for(Object size:new Object[]{0,-1,8388609,"1",1.5,true})reject(field(start(),"size",size));
        for(Object until:new Object[]{NOW,END+1,Double.MAX_VALUE})reject(field(start(),"until",until));
        for(Object index:new Object[]{-1,16,"0",0.25,false})reject(field(put(max),"index",index));
        for(Object body:new Object[]{"A".repeat(38),"A".repeat(41),"A".repeat(38)+"B","A".repeat(41)+"B",
                max+"AAAA",max.substring(1)+"=",HASH+" /",true}){
            reject(put(body));rejectReply("mediaGet",obj("ok",true,"body",body));
        }
        assert mediaResponse("mediaGet",obj("ok",true,"body",max)).length()==1;
        rejectReply("mediaGet",obj("ok",true,"body",max,"extra",SECRET));
        assert mediaResponse("mediaAck",obj("ok",true,"state","ack")).length()==1;
        assert mediaResponse("mediaStart",obj("ok",true,"state","pending","level",0)).length()==2;
        for(int next=0;next<=15;next++){
            JSONObject response=mediaResponse("mediaStart",obj("ok",true,"state","pending","level",1,"next",next));
            assert response.length()==3&&((Number)response.opt("next")).intValue()==next;
        }
        for(Object next:new Object[]{-1,16,0.5,true,"0"})
            rejectReply("mediaStart",obj("ok",true,"state","pending","level",1,"next",next));
        for(String state:new String[]{"ready","ack","limited"})
            rejectReply("mediaStart",obj("ok",true,"state",state,"level",1,"next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","level",5,"next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","level",1,"next",0,"extra",1));
        rejectReply("mediaPut",obj("ok",true,"state","pending","level",1,"next",0));
        rejectReply("mediaPut",obj("ok",true,"state","pending","next",0));
        rejectReply("mediaGet",obj("ok",true,"body",max,"next",0));
        rejectReply("mediaAck",obj("ok",true,"state","ack","next",0));
        assert mediaResponse("mediaPut",obj("ok",true,"state","ready")).length()==1;
        for(String op:new String[]{"mediaGet","mediaPut","mediaStart"})
            assert mediaResponse(op,obj("ok",true,"state","limited","level",4)).length()==2;
        rejectReply("mediaGet",obj("ok",true,"state","limited","level",3));
        rejectReply("mediaGet",obj("ok",false,"body",max));
        rejectReply("mediaAck",obj("ok",true,"state","ready"));
        rejectReply("mediaPut",obj("ok",true,"state","missing"));
        rejectReply("mediaStart",obj("ok",true,"state","ack","level",5));
        System.out.println("PASS Android attachment request and response validation, size, TTL, readers and field isolation");
    }
}
