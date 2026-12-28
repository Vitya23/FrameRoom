package app.frameroom.companion;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import java.lang.ref.WeakReference;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;

/** Native cold-start notifications. Pending intents carry only a local random
 * handle and address non-exported components. Metadata stays in the vault. */
final class PushNotices {
    private static final int CALL=9122,MESSAGE=9121,MISSED=9123;
    private static final String CALLS="personal-calls",MESSAGES="private-messages";
    private final Context app;
    private final PushBridge bridge;
    private final NotificationManager manager;
    private final PushMissed journal;
    private final SharedPreferences seen;
    private WeakReference<IncomingCall> page=new WeakReference<>(null);
    private JSONObject ring,message,ringConfig;
    // Only the exact invitation authenticated by verifyWake in this process.
    // Never serialize this reference or trust a restored notification as fresh.
    private JSONObject verifiedRing;
    private String answerPath="none";
    private boolean answering;
    private AnswerGate gate=new AnswerGate();
    private long unlockDelay=-1;
    String tapStatus(){return " nativeTaps="+gate.taps()+" unlockMs="+unlockDelay+" answerPath="+answerPath;}
    private final Runnable expiry=this::expire;
    PushNotices(PushBridge bridge,Context app){
        this.app=app;this.bridge=bridge;
        manager=app.getSystemService(NotificationManager.class);
        seen=app.getSharedPreferences("frameroom_push_seen_1",Context.MODE_PRIVATE);
        ring=bridge.vault.read("ring");
        message=bridge.vault.read("message");
        journal=new PushMissed(bridge,()->{if(manager!=null)manager.cancel(MISSED);});
    }
    void close(){
        end();clearMessage();journal.hide();
    }
    void reset(){
        end();clearMessage();journal.reset();seen.edit().clear().apply();
    }
    private void end(){
        bridge.ui.removeCallbacks(expiry);
        if(ring!=null)bridge.ringAlarm(0);
        if(manager!=null)manager.cancel(CALL);
        ring=null;ringConfig=null;verifiedRing=null;answering=false;
        bridge.vault.write("ring",null);
        IncomingCall shown=page.get();page.clear();
        if(shown!=null&&!shown.isDestroyed())shown.finish();
    }
    private void clearMessage(){
        if(manager!=null)manager.cancel(MESSAGE);
        message=null;bridge.vault.write("message",null);
    }
    void review(JSONObject config){
        recover(config);
        // Do not leave a preview visible after a privacy or friend change.
        if(message!=null)clearMessage();
    }
    private static boolean owner(JSONObject meta,JSONObject c){
        return c!=null&&(!meta.has("profile")||meta.optString("profile").equals(c.optString("profile")));
    }
    private boolean callsEnabled(){
        try{
            NotificationChannel channel=manager==null?null:manager.getNotificationChannel(CALLS);
            return channel!=null&&channel.getImportance()!=NotificationManager.IMPORTANCE_NONE&&manager.areNotificationsEnabled();
        }catch(RuntimeException unavailable){return false;}
    }
    void recover(JSONObject config){
        journal.review(config);
        if(journal.hasNotice()&&!callsEnabled())journal.hide();
        if(ring==null)return;
        if(ring.has("profile")&&!ring.optBoolean("shown")||!owner(ring,config)||!bridge.eligible(config,ring.optString("grantHash"))||
           !config.optBoolean("caller")&&ring.optBoolean("caller")){end();return;}
        ringConfig=config;
        expire();
    }
    private void expire(){
        if(ring==null)return;
        long elapsed=SystemClock.elapsedRealtime();
        long left=Math.min(ring.optLong("deadline")-elapsed,ring.optLong("until")-System.currentTimeMillis());
        if(left<=0||left>32000){unanswered();return;}
        bridge.ui.removeCallbacks(expiry);
        bridge.ui.postDelayed(expiry,left);
        bridge.ringAlarm(elapsed+left);
    }
    JSONArray missed(JSONObject c){return journal.list(c);}
    boolean stored(JSONObject c,String hash,String id){return journal.stored(c,hash,id);}
    void read(JSONObject c,String hash,String id){journal.read(c,hash,id);}
    void handled(String hash,String id){
        if(!PushCodec.id(id)||!PushCodec.identity(hash))return;
        seen(hash,id,true);
        if(matches(ring,hash,id))end();
        journal.handled(hash,id);
    }
    private void unanswered(){
        JSONObject meta=ring,c=ringConfig;
        if(meta==null)return;
        String handle=meta.optString("handle"),hash=meta.optString("grantHash");
        boolean candidate=meta.optBoolean("shown")&&!answering&&!meta.optBoolean("accepting")&&
            !gate.pending(handle)&&!gate.sent(handle)&&owner(meta,c)&&bridge.eligible(c,hash);
        try{
            if(!candidate)return;
            String name=c.optBoolean("caller")&&meta.optBoolean("caller")?
                c.optJSONObject("peers").optJSONObject(hash).optString("name"):"";
            JSONObject tap=journal.add(c,meta,callsEnabled(),!name.isEmpty());
            if(tap==null)return;
            String title=name.isEmpty()?"FrameRoom":name,text="Пропущенный звонок";
            try{
                manager.notify(MISSED,base(CALLS,title,text)
                    .setCategory(Notification.CATEGORY_MISSED_CALL).setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setPublicVersion(base(CALLS,title,text).build()).setWhen(meta.optLong("at"))
                    .setOnlyAlertOnce(true).setAutoCancel(true)
                    .setContentIntent(intent(tap.optString("missed"),"missed"))
                    .addAction(new Notification.Action.Builder(R.drawable.notice,"Перезвонить",
                        intent(tap.optString("callback"),"callback")).build()).build());
            }catch(RuntimeException denied){journal.hide();}
        }finally{end();}
    }
    private static boolean matches(JSONObject meta,String grant,String id){
        return meta!=null&&id.equals(meta.optString("id"))&&grant.equals(meta.optString("grantHash"));
    }
    private static boolean request(JSONObject meta,String handle){
        return meta!=null&&PushCodec.identity(handle)&&handle.equals(meta.optString("handle"))&&
            System.currentTimeMillis()<meta.optLong("until")&&SystemClock.elapsedRealtime()<meta.optLong("deadline");
    }
    void seen(String hash,String id,boolean push){
        if(!PushCodec.id(id)||!PushCodec.identity(hash))return;
        long now=System.currentTimeMillis();
        SharedPreferences.Editor edit=seen.edit();
        String oldest=null;long first=Long.MAX_VALUE;int count=0;
        // No profile, name, text, call handle or secret goes in the replay cache.
        for(Map.Entry<String,?> entry:seen.getAll().entrySet()){
            long time=Math.abs((Long)entry.getValue());
            if(now-time>7*86400000L){edit.remove(entry.getKey());continue;}
            if(time<first){oldest=entry.getKey();first=time;}count++;
        }
        if(count>=512&&oldest!=null)edit.remove(oldest);
        if(!seen.contains(id))edit.putLong(id,push?now:-now);
        edit.apply();
    }
    boolean duplicate(JSONObject notice){
        String kind=notice.optString("kind"),id=notice.optString("pushId");
        if(!"message".equals(kind)&&!"call".equals(kind))return false;
        if(PushCodec.id(id)&&seen.getLong(id,0)>0)return true;
        return false;
    }
    void cancel(String hash,String id){
        if(matches(ring,hash,id))unanswered();
        seen(hash,id,true);
    }
    private Notification.Builder base(String channel,String title,String text){
        return new Notification.Builder(app,channel).setContentTitle(title).setContentText(text)
            .setSmallIcon(R.drawable.notice).setLocalOnly(true);
    }
    private PendingIntent intent(String handle,String action){
        boolean decline="decline".equals(action),chat="message".equals(action)||"missed".equals(action)||"callback".equals(action);
        Intent intent=new Intent(app,decline?PushReject.class:chat?PushOpen.class:IncomingCall.class)
            .setAction(action).setIdentifier(handle);
        if(decline)return PendingIntent.getBroadcast(app,0,intent,PendingIntent.FLAG_IMMUTABLE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(app,0,intent,PendingIntent.FLAG_IMMUTABLE);
    }
    void show(JSONObject c,String kind,String id,String hash,long until,JSONObject decoded)throws Exception {
        long now=System.currentTimeMillis();
        if(!PushCodec.valid(kind,id,hash,until,now)||seen.contains(id)||manager==null||!manager.areNotificationsEnabled()||
           !bridge.eligible(c,hash))return;
        boolean call="call".equals(kind);
        String channel=call?CALLS:MESSAGES;
        NotificationChannel route=new NotificationChannel(channel,call?"Личные звонки":"Личные сообщения",
            call?NotificationManager.IMPORTANCE_HIGH:NotificationManager.IMPORTANCE_DEFAULT);
        route.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(route);
        if(manager.getNotificationChannel(channel).getImportance()==NotificationManager.IMPORTANCE_NONE)return;
        KeyguardManager guard=app.getSystemService(KeyguardManager.class);
        boolean locked=guard==null||guard.isKeyguardLocked();
        String mode=c.optString("mode","hidden");
        boolean allowName=call?c.optBoolean("caller"):c.optBoolean("preview")&&(!locked||!"hidden".equals(mode));
        String name=allowName?c.getJSONObject("peers").getJSONObject(hash).optString("name",""):"";
        String title=name.isEmpty()?"FrameRoom":name;
        String preview=call||name.isEmpty()||locked&&!"text".equals(mode)?"":PrivateAlerts.clean(decoded.optString("preview",""),160);
        String generic=call?"Входящий звонок":"Новое личное сообщение";
        long remaining=call?Math.min(until-now,32000):until-now;
        String handle=PushCodec.random();
        JSONObject meta=obj("handle",handle,"id",id,"kind",kind,"grantHash",hash,"until",until,
            "deadline",SystemClock.elapsedRealtime()+remaining,"caller",allowName);
        Notification.Builder note=base(channel,title,preview.isEmpty()?generic:preview)
            .setCategory(call?Notification.CATEGORY_CALL:Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setTimeoutAfter(remaining)
            .setPublicVersion(base(channel,call?title:"FrameRoom",generic).build());
        if(call){
            if(ring!=null&&request(ring,ring.optString("handle")))return;
            if(ring!=null)unanswered();
            PendingIntent open=intent(handle,"ring"),reject=intent(handle,"decline"),answer=intent(handle,"answer");
            note.setContentIntent(open);
            if(Build.VERSION.SDK_INT>=31){
                Person person=new Person.Builder().setName(title).setImportant(true).build();
                note.setStyle(Notification.CallStyle.forIncomingCall(person,reject,answer));
            }else{
                note.addAction(new Notification.Action.Builder(R.drawable.notice,"Отклонить",reject).build());
                note.addAction(new Notification.Action.Builder(R.drawable.notice,"Принять",answer).build());
            }
            try{
                if(Build.VERSION.SDK_INT<34||manager.canUseFullScreenIntent())note.setFullScreenIntent(open,true);
            }catch(RuntimeException unavailable){/* Keep the banner with actions. */}
            meta.put("showMs",Math.max(0,Math.min(until-System.currentTimeMillis(),
                meta.getLong("deadline")-SystemClock.elapsedRealtime())));
            meta.put("profile",c.optString("profile")).put("at",now).put("video",Boolean.TRUE.equals(decoded.opt("video")));
            if(!bridge.vault.write("ring",meta))return;
            gate=new AnswerGate();unlockDelay=-1;answerPath="none";
            ring=meta;ringConfig=c;verifiedRing=meta;
        }else{
            note.setContentIntent(intent(handle,"message")).setAutoCancel(true);
            if(!preview.isEmpty())note.setStyle(new Notification.BigTextStyle().bigText(preview));
            if(!bridge.vault.write("message",meta))return;
            message=meta;
        }
        try{manager.notify(call?CALL:MESSAGE,note.build());}
        catch(RuntimeException denied){if(call)end();else clearMessage();return;}
        seen(hash,id,true);
        if(call){
            // A vault entry prepared before notify() cannot on its own prove
            // that Android accepted the incoming notification.
            meta.put("shown",true);
            bridge.vault.write("ring",meta);
            expire();
        }
    }
    void tapped(Activity activity,JSONObject c,String handle,String action){
        if(!"message".equals(action)){
            if(!callsEnabled()){journal.hide();return;}
            JSONObject meta=journal.take(c,handle,action);
            if(meta!=null)bridge.open(activity,meta,-1);
            return;
        }
        if(!request(message,handle)||!bridge.eligible(c,message.optString("grantHash")))return;
        bridge.open(activity,message,-1);clearMessage();
    }
    void rejected(JSONObject c,String handle,Runnable done){
        if(!request(ring,handle)||!owner(ring,c)||!bridge.eligible(c,ring.optString("grantHash"))){done.run();return;}
        String hash=ring.optString("grantHash"),id=ring.optString("id");
        end();bridge.ack(c,hash,id,ok->done.run());
    }
    // A configuration change or another lock may cover the call screen
    // during the network check. Never launch the profile behind keyguard.
    private void openChecked(JSONObject meta,JSONObject c,String handle,String hash,long tapMs){
        if(ring!=meta)return;
        if(!request(ring,handle)||!bridge.eligible(c,hash)||!gate.sent(handle)){end();return;}
        IncomingCall shown=page.get();
        if(shown==null||!shown.canOpenCall(handle)){
            bridge.ui.postDelayed(()->openChecked(meta,c,handle,hash,tapMs),120);
            return;
        }
        bridge.open(shown,meta,tapMs);
        end();
    }
    PushPort.Ring active(JSONObject c,String handle){
        if(!request(ring,handle)||!owner(ring,c)||!bridge.eligible(c,ring.optString("grantHash")))return null;
        ringConfig=c;
        final JSONObject meta=ring;
        final String hash=meta.optString("grantHash"),id=meta.optString("id");
        return new PushPort.Ring(){
            @Override public AnswerGate gate(){return gate;}
            @Override public String display(IncomingCall activity){
                page=new WeakReference<>(activity);
                bridge.ui.removeCallbacks(expiry);
                long left=Math.min(meta.optLong("deadline")-SystemClock.elapsedRealtime(),meta.optLong("until")-System.currentTimeMillis());
                bridge.ui.postDelayed(expiry,Math.max(1,left));
                String name=c.optBoolean("caller")?c.optJSONObject("peers").optJSONObject(hash).optString("name",""):"";
                return name.isEmpty()?"FrameRoom":name;
            }
            @Override public void decline(){rejected(c,handle,()->{});}
            private void rememberTap(boolean pending){
                if(ring!=meta||meta.optBoolean("accepting")==pending)return;
                try{meta.put("accepting",pending);}catch(Exception invalid){return;}
                if(!bridge.vault.write("ring",meta)&&pending)bridge.vault.write("ring",null);
            }
            @Override public void accepting(){rememberTap(true);}
            @Override public void retryAnswer(){rememberTap(false);}
            @Override public void answer(IncomingCall activity){
                if(answering||ring!=meta||!gate.sent(handle)||!request(ring,handle))return;
                rememberTap(true);
                answering=true;
                unlockDelay=activity.unlockDelayMs();
                long tapMs=Math.max(0,Math.min(meta.optLong("until")-System.currentTimeMillis(),
                    meta.optLong("deadline")-SystemClock.elapsedRealtime()));
                // A second round trip can consume the rest of the call while
                // the user is waiting at keyguard. Start Main from the visible
                // activity. Both peers still match the exact live direct call
                // before enabling audio. Cancellation invalidates ring/pendingOpen.
                if(verifiedRing==meta){
                    answerPath="receipt";
                    openChecked(meta,c,handle,hash,tapMs);
                    return;
                }
                answerPath="restore";
                bridge.transfers.execute(()->{
                    boolean live=false;
                    try{bridge.relay.checked(c,"call",id,hash,meta.getLong("until"));live=true;}
                    catch(Exception unavailable){}
                    final boolean ok=live;
                    bridge.ui.post(()->{
                        if(ring!=meta)return;
                        if(ok)openChecked(meta,c,handle,hash,tapMs);
                        else{answerPath="unavailable";end();}
                    });
                });
            }
        };
    }
}
