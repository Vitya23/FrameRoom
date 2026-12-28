package app.frameroom.companion;

import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;

/** Main-thread outbox for the profile journal. The notification's one-use
 * handles are independent of the acknowledgement that the journal was saved.
 * Keep both in one encrypted record; never persist a contact name here. */
final class PushMissed {
    private static final String FIELD="missed";
    private static final int LIMIT=100;
    private final PushBridge bridge;
    private final Runnable dismiss;
    private String profile="";
    private JSONArray rows=new JSONArray();
    private JSONObject notice;
    PushMissed(PushBridge bridge,Runnable dismiss){
        this.bridge=bridge;this.dismiss=dismiss;
        JSONObject saved=bridge.vault.read(FIELD);
        if(saved!=null&&saved.optJSONArray("rows")!=null){
            profile=saved.optString("profile");
            rows=saved.optJSONArray("rows");
            notice=saved.optJSONObject("notice");
        }
    }
    private boolean same(JSONObject c){
        return c!=null&&PushCodec.id(profile)&&profile.equals(c.optString("profile"));
    }
    private static boolean matches(JSONObject m,String hash,String id){
        return m!=null&&id.equals(m.optString("id"))&&hash.equals(m.optString("grantHash"));
    }
    private static boolean friend(JSONObject c,JSONObject entry){
        JSONObject peers=c==null?null:c.optJSONObject("peers");
        if(entry==null||peers==null)return false;
        String hash=entry.optString("grantHash");
        JSONObject peer=peers.optJSONObject(hash);
        return peer!=null&&!peer.optBoolean("history")&&PushCodec.identity(hash)&&PushCodec.id(entry.optString("id"));
    }
    private boolean save(String owner,JSONArray entries,JSONObject next){
        JSONObject record=null;
        if(entries.length()!=0||next!=null){
            record=next==null?obj("profile",owner,"rows",entries):obj("profile",owner,"rows",entries,"notice",next);
        }
        if(!bridge.vault.write(FIELD,record))return false;
        boolean cancel=notice!=null&&next==null;
        profile=owner;rows=entries;notice=next;
        if(cancel)dismiss.run();
        return true;
    }
    void reset(){
        bridge.vault.write(FIELD,null);
        profile="";rows=new JSONArray();notice=null;dismiss.run();
    }
    boolean hasNotice(){return notice!=null;}
    void hide(){
        if(notice!=null&&!save(profile,rows,null)){notice=null;dismiss.run();}
    }
    // Do not re-post a swiped notification on every process start. Recheck
    // grants and privacy in case these changed while Android was suspended.
    void review(JSONObject c){
        if(rows.length()==0&&notice==null)return;
        if(!same(c)){reset();return;}
        JSONArray keep=list(c);
        boolean hide=notice!=null&&(!friend(c,notice)||!bridge.eligible(c,notice.optString("grantHash"))||
            notice.optBoolean("named")&&(!c.optBoolean("caller")||
                c.optJSONObject("peers").optJSONObject(notice.optString("grantHash")).optString("name").isEmpty()));
        if(hide||keep.length()!=rows.length()){
            if(!save(profile,keep,hide?null:notice)&&hide){notice=null;dismiss.run();}
        }
    }
    JSONArray list(JSONObject c){
        JSONArray result=new JSONArray();
        if(same(c))for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(friend(c,row))result.put(row);
        }
        return result;
    }
    JSONObject add(JSONObject c,JSONObject ring,boolean notify,boolean named){
        if(!friend(c,ring)||!PushCodec.id(c.optString("profile"))||
           !c.optString("profile").equals(ring.optString("profile")))return null;
        String hash=ring.optString("grantHash"),id=ring.optString("id");
        if(!bridge.eligible(c,hash))return null;
        if(!same(c)&&(rows.length()!=0||notice!=null))reset();
        if(matches(notice,hash,id))return null;
        JSONArray next=new JSONArray();
        int start=Math.max(0,rows.length()+1-LIMIT);
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(matches(row,hash,id))return null;
            if(i>=start)next.put(row);
        }
        next.put(obj("id",id,"grantHash",hash,"at",ring.optLong("at"),"video",ring.optBoolean("video")));
        JSONObject tap=notify?obj("id",id,"grantHash",hash,"named",named,
            "missed",PushCodec.random(),"callback",PushCodec.random()):null;
        if(!save(c.optString("profile"),next,tap))return null;
        bridge.missedReady();
        return tap;
    }
    private boolean remove(String hash,String id,boolean handled){
        JSONArray keep=new JSONArray();
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(!matches(row,hash,id))keep.put(row);
        }
        boolean hide=handled&&matches(notice,hash,id);
        if(!hide&&keep.length()==rows.length())return true;
        if(save(profile,keep,hide?null:notice))return true;
        if(hide){notice=null;dismiss.run();}
        return false;
    }
    boolean stored(JSONObject c,String hash,String id){
        return same(c)&&remove(hash,id,false);
    }
    void read(JSONObject c,String hash,String id){
        if(same(c)&&matches(notice,hash,id))hide();
    }
    void handled(String hash,String id){remove(hash,id,true);}
    JSONObject take(JSONObject c,String handle,String action){
        if(!same(c)||!friend(c,notice)||!PushCodec.identity(handle)||
            !("missed".equals(action)||"callback".equals(action))||!handle.equals(notice.optString(action)))return null;
        String hash=notice.optString("grantHash"),id=notice.optString("id");
        if(!bridge.eligible(c,hash)||!save(profile,rows,null))return null;
        return obj("id",id,"grantHash",hash,"kind",action,"until",System.currentTimeMillis()+30000L,
            "deadline",SystemClock.elapsedRealtime()+30000L);
    }
}
