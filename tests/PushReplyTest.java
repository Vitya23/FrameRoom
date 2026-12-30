package app.frameroom.companion;

import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;

// Exercise the real notification metadata, including the process-restart path.
public final class PushReplyTest {
    static final String ID=PushMissedTest.ID,HASH=PushMissedTest.HASH;
    static PushMissedTest issue()throws Exception{
        PushMissedTest f=new PushMissedTest();
        f.profile.put("target","t").put("preview",true).put("mode","sender");
        f.notices.show(f.profile,"message",ID,HASH,System.currentTimeMillis()+90000,obj("preview","Тест"));
        assert f.notification().title.equals("Друг");
        // No KeyguardManager in this fixture means locked. Sender-only mode
        // must not hand the text, avatar or a chat shortcut to System UI.
        assert f.notification().style==null&&f.notification().shortcut==null&&f.notification().large==null;
        assert f.notification().redacted.title.equals("FrameRoom")&&!f.notification().text.contains("Тест");
        return f;
    }
    static void independentDialogs()throws Exception{
        String other="7".repeat(64),id2="e".repeat(32),next="8".repeat(32);
        PushMissedTest f=new PushMissedTest(){
            @Override boolean eligible(JSONObject c,String hash){
                return c==profile&&c.optJSONObject("peers").has(hash);
            }
        };
        f.profile.put("target","x").put("preview",true).put("mode","sender");
        f.profile.optJSONObject("peers").put(other,obj("name","Второй"));
        long until=System.currentTimeMillis()+85000;
        f.notices.show(f.profile,"message",ID,HASH,until,obj("preview","Первое"));
        String old=f.data.get("message").optString("handle");
        f.notices.show(f.profile,"message",id2,other,until,obj("preview","Второе"));
        assert f.manager.active.size()==2;
        f.notices.show(f.profile,"message",next,HASH,until,obj("preview","Обновление"));
        assert f.manager.active.size()==2;
        assert f.notices.claimReply(f.profile,old)==null;
        f.restart();f.notices.retire(HASH,ID);assert f.manager.active.size()==2;
        f.notices.retire(HASH,next);assert f.manager.active.size()==1;
        assert "Второй".equals(f.notification().title);
        String handle=f.data.get("message").optString("handle");
        assert id2.equals(f.notices.claimAction(f.profile,handle,"read").optString("id"));
        f.restart();assert f.notices.claimAction(f.profile,handle,"snooze")==null;
        f.notices.setStyle(f.profile,obj("grantHash",other,"pause",System.currentTimeMillis()+3590000,"tone",2L));
        f.restart();assert f.manager.active.isEmpty();
        f.notices.show(f.profile,"message","6".repeat(32),other,until,obj("preview","Пауза"));
        assert f.manager.active.isEmpty();
        System.out.println("PASS independent sender slots across restart, exact read, stale action, persistent mute");
    }
    public static void main(String[] args)throws Exception{
        independentDialogs();
        for(String mode:new String[]{"ok","stale","storage","profile","target","expired","removed","history","capture","silent","disabled","hidden"}){
            PushMissedTest f=issue();
            JSONObject saved=f.data.get("message");
            String handle=saved.optString("handle");
            assert handle.length()==64&&saved.optBoolean("reply")&&!saved.has("preview")&&!saved.has("text");
            if("expired".equals(mode))saved.put("until",System.currentTimeMillis()-1);
            f.restart();
            switch(mode){
                case "storage":f.writeFailure=true;break;
                case "capture":f.projecting=true;break;
                case "stale":handle="e".repeat(64);break;
                case "profile":f.profile.put("profile",PushMissedTest.OTHER);break;
                case "target":f.profile.put("target","other");break;
                case "history":f.profile.optJSONObject("peers").optJSONObject(HASH).put("history",true);break;
                case "silent":f.profile.put("silent",true);break;
                case "disabled":f.profile.put("noReply",true);break;
                case "hidden":f.profile.put("preview",false);break;
                case "removed":f.allowed=false;break;
            }
            JSONObject claim=f.notices.claimReply(f.profile,handle);
            if(!mode.equals("ok")){assert claim==null:mode;continue;}
            assert claim!=null&&claim.length()==3&&ID.equals(claim.optString("id"));
            assert HASH.equals(claim.optString("grantHash"))&&PushMissedTest.UID.equals(claim.optString("profile"));
            f.restart();
            assert f.notices.claimReply(f.profile,handle)==null;
        }
        System.out.println("PASS one-shot reply after process restart, identity, expiry, revoked grant, storage, privacy and capture");
    }
}
