package app.frameroom.companion;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import java.util.HashMap;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;

/** Synthetic process death preserves only the OS notifications, preferences
 * and vault. No activity, gate, handler or Java reference to the ring survives. */
public final class PushMissedTest extends PushBridge {
    static final String UID="a".repeat(32),HASH=PushNoticesTest.HASH,ID=PushNoticesTest.ID,OTHER="d".repeat(32);
    final HashMap<String,JSONObject> data=new HashMap<>();
    final NotificationManager manager=new NotificationManager();
    final SharedPreferences seen=new SharedPreferences();
    final Context app=new Context(){
        public SharedPreferences getSharedPreferences(String k,int m){return seen;}
        public <T>T getSystemService(Class<T> t){return t==NotificationManager.class?t.cast(manager):null;}
    };
    boolean writeFailure;
    JSONObject opened;
    PushNotices notices;
    PushMissedTest(){
        SystemClock.now=100;
        profile.put("profile",UID).put("caller",true).put("peers",obj(HASH,obj("name","Друг")));
        notices=new PushNotices(this,app);
    }
    @Override boolean eligible(JSONObject c,String hash){
        return super.eligible(c,hash)&&!c.optBoolean("silent")&&c.optJSONObject("peers").has(hash);
    }
    @Override JSONObject read(String key){return data.get(key);}
    @Override boolean write(String key,JSONObject item){
        if(writeFailure&&item!=null)return false;
        if(item==null)data.remove(key);else data.put(key,item.copy());
        return true;
    }
    @Override void open(Activity activity,JSONObject meta,long left){opened=meta;opens++;}
    void show(String id)throws Exception{
        notices.show(profile,"call",id,HASH,System.currentTimeMillis()+30000,obj("call",true,"video",true));
    }
    Notification notification(){
        assert manager.active.size()==1:"expected one notification, found "+manager.active.size();
        return manager.active.values().iterator().next();
    }
    void restart(){
        waiting.clear();jobs.clear();
        notices=new PushNotices(this,app);
        notices.recover(profile);
    }
    void empty(){
        assert manager.active.isEmpty()&&notices.missed(profile).length()==0&&opens==0;
    }
    static void callPresentation()throws Exception{
        for(int sdk:new int[]{30,31,34,35})for(int mode=0;mode<3;mode++){
            android.os.Build.VERSION.SDK_INT=sdk;
            var t=new PushMissedTest();
            t.manager.noFull=mode==1;t.manager.rejectFull=mode==2;
            t.profile.put("caller",false);t.show(ID);
            var n=t.notification();
            assert t.manager.posts==1&&n.ongoing&&n.timeout>0&&n.timeout<=30000;
            assert (mode==0?n.full==n.tap:n.full==null)&&n.styled==(sdk>=31&&mode!=2);
            assert "FrameRoom".equals(n.title)&&"FrameRoom".equals(n.redacted.title);
            assert "call".equals(n.category)&&"call".equals(n.redacted.category);
            var b=n.redacted;
            assert "decline".equals(b.first.tap.intent.action)&&"answer".equals(b.button.tap.intent.action);
            assert b.first.tap.intent.id.equals(n.tap.intent.id)&&b.button.tap.intent.id.equals(n.tap.intent.id);
            assert b.button.tap.intent.target==IncomingCall.class&&t.opens==0;
        }
        android.os.Build.VERSION.SDK_INT=30;
        System.out.println("PASS call style, private lock-screen actions and notification fallback on Android API 30, 31, 34, 35");
    }
    static void cancelAndJournal()throws Exception{
        var t=new PushMissedTest();
        long start=System.currentTimeMillis();
        t.show(ID);
        assert "ring".equals(t.notification().tap.intent.action)&&t.alarm>SystemClock.now;
        t.notices.cancel(HASH,OTHER);
        assert "ring".equals(t.notification().tap.intent.action);
        t.notices.cancel(HASH,ID);
        assert !t.manager.active.isEmpty():"remote cancel removed a shown unanswered call without leaving a missed notification";
        var alert=t.notification();
        assert "Перезвонить".equals(alert.button.label)&&"Друг".equals(alert.title)&&"Пропущенный звонок".equals(alert.text);
        var call=alert.button.tap.intent;var view=alert.tap.intent;
        assert call.target==PushOpen.class&&view.target==PushOpen.class;
        assert "callback".equals(call.action)&&"missed".equals(view.action);
        assert !call.id.equals(view.id)&&PushCodec.identity(call.id)&&PushCodec.identity(view.id);
        assert !call.id.contains(ID)&&!call.id.equals(HASH);
        assert t.alarm==0&&t.waiting.isEmpty()&&t.changes==1;
        t.notices.cancel(HASH,ID);t.show(ID);t.restart();
        var rows=t.notices.missed(t.profile);
        assert rows.length()==1&&t.manager.posts==2&&t.changes==1;
        var row=rows.optJSONObject(0);
        assert row.length()==4&&ID.equals(row.optString("id"))&&HASH.equals(row.optString("grantHash"));
        assert row.optBoolean("video")&&row.optLong("at")>=start&&row.optLong("at")<=System.currentTimeMillis();
        assert t.notices.missed(obj("profile",OTHER)).length()==0;
        assert !t.notices.stored(obj("profile",OTHER),HASH,ID);
        t.writeFailure=true;
        assert !t.notices.stored(t.profile,HASH,ID);
        t.writeFailure=false;t.restart();
        assert t.notices.missed(t.profile).length()==1;
        assert t.notices.stored(t.profile,HASH,ID);
        t.restart();
        assert t.notices.missed(t.profile).length()==0&&t.notification()==alert;
        var page=new Activity();
        t.notices.tapped(page,t.profile,view.id,call.action);
        t.notices.tapped(page,t.profile,call.id,"message");
        t.notices.tapped(page,obj("profile",OTHER),call.id,call.action);
        assert t.opens==0;
        t.notices.tapped(page,t.profile,call.id,call.action);
        t.restart();
        t.notices.tapped(page,t.profile,call.id,call.action);
        t.notices.tapped(page,t.profile,view.id,view.action);
        assert t.opens==1&&t.manager.active.isEmpty();
        assert "callback".equals(t.opened.optString("kind"))&&ID.equals(t.opened.optString("id"))&&HASH.equals(t.opened.optString("grantHash"));
        assert t.opened.optLong("until")>System.currentTimeMillis()&&t.opened.optLong("deadline")==30100L;
        System.out.println("PASS posted call cancelled on PC, durable queue, failed ACK retry, one-use callback after journal ACK and restart");
    }
    static void timeoutAndRead()throws Exception{
        var t=new PushMissedTest();
        t.profile.put("caller",false);t.show(ID);
        SystemClock.now=500;t.restart();
        assert t.waiting.size()==1&&t.alarm>500&&t.changes==0;
        Runnable timer=t.waiting.remove();timer.run();
        assert t.waiting.size()==1&&t.changes==0;
        SystemClock.now=31000;t.restart();
        var first=t.notification();
        assert first.title.equals("FrameRoom")&&first.redacted.title.equals("FrameRoom")&&t.alarm==0;
        assert t.changes==1&&t.manager.posts==2;
        t.notices.recover(t.profile);t.restart();t.notices.cancel(HASH,ID);
        assert t.changes==1&&t.manager.posts==2;
        t.show(OTHER);
        SystemClock.now=62000;timer=t.waiting.remove();t.notices.recover(t.profile);timer.run();
        var second=t.notification();
        assert first!=second&&t.notices.missed(t.profile).length()==2;
        t.notices.read(t.profile,HASH,ID);
        t.notices.tapped(new Activity(),t.profile,first.button.tap.intent.id,"callback");
        assert t.opens==0&&t.notification()==second;
        t.notices.tapped(new Activity(),t.profile,second.tap.intent.id,"missed");
        assert t.opens==1&&"missed".equals(t.opened.optString("kind"))&&OTHER.equals(t.opened.optString("id"));
        assert t.notices.missed(t.profile).length()==2;
        var read=new PushMissedTest();read.show(ID);read.notices.cancel(HASH,ID);
        String handle=read.notification().button.tap.intent.id;
        read.notices.read(read.profile,HASH,ID);read.restart();
        read.notices.tapped(new Activity(),read.profile,handle,"callback");
        assert read.opens==0&&read.manager.active.isEmpty()&&read.notices.missed(read.profile).length()==1;
        System.out.println("PASS process death before expiry, alarm and handler deduplication, hidden caller, replacement, exact read and view only");
    }
    static void suppression()throws Exception{
        for(String cause:new String[]{"cancel-first","notify-denied","permission","silent","declined","direct-first",
                "direct-later","unlock","answered","grant-revoked","reset","profile","unshown"}){
            var t=new PushMissedTest();
            if(cause.equals("cancel-first"))t.notices.cancel(HASH,ID);
            if(cause.equals("direct-first"))t.notices.handled(HASH,ID);
            if(cause.equals("notify-denied"))t.manager.denied=true;
            if(cause.equals("permission"))t.manager.enabled=false;
            if(cause.equals("silent"))t.profile.put("silent",true);
            t.show(ID);
            if(!t.manager.active.isEmpty()){
                String key=t.notification().tap.intent.id;
                var active=t.notices.active(t.profile,key);
                switch(cause){
                    case "direct-later":t.notices.cancel(HASH,ID);t.notices.handled(HASH,ID);break;
                    case "unshown":t.data.get("ring").put("shown",false);break;
                    case "declined":active.decline();break;
                    case "reset":t.notices.reset();break;
                    case "profile":t.profile.put("profile",OTHER);break;
                    case "grant-revoked":t.profile.put("peers",obj());break;
                    case "unlock":case "answered":
                        active.gate().present(key);assert active.gate().tap(key,100);active.accepting();
                        if(cause.equals("answered")){
                            var page=new IncomingCall();active.display(page);
                            assert active.gate().ready(key,110,true,true,true,true);
                            active.answer(page);
                            assert t.opens==1;t.opens=0;
                        }
                        break;
                    default:throw new AssertionError(cause);
                }
            }
            t.restart();t.notices.cancel(HASH,ID);t.restart();t.empty();
            if(cause.equals("direct-later")){t.show(ID);t.empty();}
        }
        var retry=new PushMissedTest();retry.show(ID);
        String id=retry.notification().tap.intent.id;
        var call=retry.notices.active(retry.profile,id);
        call.gate().present(id);assert call.gate().tap(id,100);call.accepting();call.gate().retry(id);call.retryAnswer();
        retry.restart();retry.notices.cancel(HASH,ID);
        assert retry.notices.missed(retry.profile).length()==1;
        System.out.println("PASS cancel before display, failed post, direct handling, accept, decline, keyguard restart, retry, grant/profile changes, DND");
    }
    static void privacy()throws Exception{
        for(String change:new String[]{"silent","caller","peer","profile","disabled","blocked"}){
            var t=new PushMissedTest();t.show(ID);t.notices.cancel(HASH,ID);
            String key=t.notification().button.tap.intent.id;
            switch(change){
                case "silent":t.profile.put("silent",true);break;
                case "caller":t.profile.put("caller",false);break;
                case "peer":t.profile.put("peers",obj());break;
                case "profile":t.profile.put("profile",OTHER);break;
                case "disabled":t.notices.reset();break;
                case "blocked":t.manager.channels.values().iterator().next().level=0;break;
            }
            t.notices.review(t.profile);t.restart();
            t.notices.tapped(new Activity(),t.profile,key,"callback");
            assert t.opens==0&&t.manager.active.isEmpty();
            assert t.notices.missed(t.profile).length()==(change.equals("silent")||change.equals("caller")||change.equals("blocked")?1:0);
        }
        var t=new PushMissedTest();t.show(ID);t.manager.enabled=false;t.notices.cancel(HASH,ID);
        assert t.manager.active.isEmpty()&&t.notices.missed(t.profile).length()==1;
        System.out.println("PASS revoked notification actions and caller privacy, suppressed banner leaves previously shown call in journal");
    }
    static void bounded()throws Exception{
        var t=new PushMissedTest();
        for(int i=0;i<103;i++){
            String id=String.format(java.util.Locale.ROOT,"%032x",i);
            t.show(id);t.notices.cancel(HASH,id);
        }
        t.restart();
        var rows=t.notices.missed(t.profile);
        assert rows.length()==100&&rows.optJSONObject(0).optString("id").endsWith("03");
        assert rows.optJSONObject(99).optString("id").endsWith("66");
        assert t.manager.active.size()==1&&t.waiting.isEmpty();
        System.out.println("PASS latest 100 pending calls, one current notification and no outstanding alarm");
    }
    public static void main(String[] args)throws Exception{
        var direct=new PushMissedTest();
        direct.notices.directCallShown(ID);
        direct.show(ID);direct.restart();direct.show(ID);direct.empty();
        assert direct.notices.duplicate(obj("kind","call","pushId",ID));
        var wake=new PushMissedTest();wake.show(OTHER);
        assert wake.notices.duplicate(obj("kind","call","pushId",OTHER));
        assert !wake.notices.duplicate(obj("kind","call","pushId",ID));
        System.out.println("PASS same SID across direct and native notices in either order, including restart");
        callPresentation();cancelAndJournal();timeoutAndRead();suppression();privacy();bounded();
    }
}
