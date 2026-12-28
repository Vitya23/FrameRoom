package app.frameroom.mesh;

import org.json.JSONException;
import org.json.JSONObject;

/** JVM-only delivery shim. No application, contacts, UI or active network. */
final class RoomTransport {
    interface Sink {void emit(JSONObject event,Runnable consumed);}
    static JSONObject event(String type,Object... fields){
        try{
            JSONObject o=new JSONObject().put("type",type);
            for(int i=0;i<fields.length;i+=2)o.put((String)fields[i],fields[i+1]);
            return o;
        }catch(JSONException e){throw new AssertionError(e);}
    }
}
