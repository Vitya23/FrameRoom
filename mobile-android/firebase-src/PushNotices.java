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
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;

/** Native cold-start notifications. Pending intents carry only a local random
 * handle and address non-exported components. Metadata stays in the vault. */
final class PushNotices {
    private static final int CALL=9122,MESSAGE=9121;
    private static final String CALLS="personal-calls",MESSAGES="private-messages";
    private final Context app;
    private final PushBridge bridge;
    private final NotificationManager manager;
    private final SharedPreferences seen;
    private WeakReference<IncomingCall> page=new WeakReference<>(null);
    private JSONObject ring,message;
    // Only the exact invitation authenticated by verifyWake in this process.
    // Never serialize this reference or trust a restored notification as fresh.
    private JSONObject verifiedRing;
    private String answerPath="none";
    private boolean answering;
    private AnswerGate gate=new AnswerGate();
    private long unlockDelay=-1;
    String tapStatus(){return " nativeTaps="+gate.taps()+" unlockMs="+unlockDelay+" answerPath="+answerPath;}
    private final Runnable expiry=this::end;
    PushNotices(PushBridge bridge,Context app){
        this.app=app;this.bridge=bridge;
        manager=app.getSystemService(NotificationManager.class);
        seen=app.getSharedPreferences("frameroom_push_seen_1",Context.MODE_PRIVATE);
        ring=bridge.vault.read("ring");
        message=bridge.vault.read("message");
    }
    void close(){
        end();clearMessage();
    }
    void reset(){
        close();seen.edit().clear().apply();
    }
    private void end(){
        bridge.ui.removeCallbacks(expiry);
        if(manager!=null)manager.cancel(CALL);
        ring=null;verifiedRing=null;answering=false;
        bridge.vault.write("ring",null);
        IncomingCall shown=page.get();page.clear();
        if(shown!=null&&!shown.isDestroyed())shown.finish();
    }
    private void clearMessage(){
        if(manager!=null)manager.cancel(MESSAGE);
        message=null;bridge.vault.write("message",null);
    }
    void review(JSONObject config){
        if(ring!=null&&(!bridge.eligible(config,ring.optString("grantHash"))||
            !config.optBoolean("caller")&&ring.optBoolean("caller")))end();
        // Do not leave a preview visible after a privacy or friend change.
        if(message!=null)clearMessage();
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
        if(matches(ring,hash,id))end();
        seen(hash,id,true);
    }
    private Notification.Builder base(String channel,String title,String text){
        return new Notification.Builder(app,channel).setContentTitle(title).setContentText(text)
            .setSmallIcon(R.drawable.notice).setLocalOnly(true);
    }
    private PendingIntent intent(String handle,String action){
        boolean decline="decline".equals(action),chat="message".equals(action);
        Intent intent=new Intent(app,decline?PushReject.class:chat?PushOpen.class:IncomingCall.class)
            .setAction(action).setIdentifier(handle);
        if(decline)return PendingIntent.getBroadcast(app,0,intent,PendingIntent.FLAG_IMMUTABLE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(app,0,intent,PendingIntent.FLAG_IMMUTABLE);
    }
    void show(JSONObject c,String kind,String id,String hash,long until,JSONObject decoded)throws Exception {
        long now=System.currentTimeMillis();
        if(!PushCodec.valid(kind,id,hash,until,now)||seen.contains(id)||manager==null||!manager.areNotificationsEnabled())return;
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
            if(ring!=null)end();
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
            if(!bridge.vault.write("ring",meta))return;
            gate=new AnswerGate();unlockDelay=-1;answerPath="none";
            ring=meta;verifiedRing=meta;bridge.ui.postDelayed(expiry,remaining);
        }else{
            note.setContentIntent(intent(handle,"message")).setAutoCancel(true);
            if(!preview.isEmpty())note.setStyle(new Notification.BigTextStyle().bigText(preview));
            if(!bridge.vault.write("message",meta))return;
            message=meta;
        }
        try{manager.notify(call?CALL:MESSAGE,note.build());seen(hash,id,true);}
        catch(RuntimeException denied){if(call)end();else clearMessage();}
    }
    void tapped(Activity activity,JSONObject c,String handle){
        if(!request(message,handle)||!bridge.eligible(c,message.optString("grantHash")))return;
        bridge.open(activity,message,-1);clearMessage();
    }
    void rejected(JSONObject c,String handle,Runnable done){
        if(!request(ring,handle)||!bridge.eligible(c,ring.optString("grantHash"))){done.run();return;}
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
        if(!request(ring,handle)||!bridge.eligible(c,ring.optString("grantHash")))return null;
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
            @Override public void answer(IncomingCall activity){
                if(answering||ring!=meta||!gate.sent(handle)||!request(ring,handle))return;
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
