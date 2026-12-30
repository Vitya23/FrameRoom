package app.frameroom.companion;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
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
    private JSONObject ring,ringConfig;
    // Only encrypted references survive a cold start. Compact previews and
    // thumbnail pixels never enter this journal.
    private static final int LIMIT=16;
    private final java.util.LinkedHashMap<String,JSONObject> cards=new java.util.LinkedHashMap<>();
    private final java.util.Map<String,NoticeStyle> styles=new java.util.HashMap<>();
    // Local-only display data. It cannot invalidate an in-flight delivery,
    // change the subscription fingerprint or initiate a relay request.
    private JSONObject options;
    private final Runnable flushStyles=this::saveStyles;
    private void saveStyles(){bridge.vault.write("noticeStyles",options);}
    private JSONObject style(String hash){
        JSONObject value=options.optJSONObject(hash);
        return value==null?new JSONObject():value;
    }
    void setStyle(JSONObject c,JSONObject m){
        String hash=m.optString("grantHash");
        JSONObject peer=c.optJSONObject("peers")==null?null:c.optJSONObject("peers").optJSONObject(hash);
        if(!PushCodec.identity(hash)||peer==null||peer.optBoolean("history"))return;
        try{
            JSONObject pref=new JSONObject();
            long pause=m.optLong("pause"),tone=m.optLong("tone"),now=System.currentTimeMillis();
            if(pause>now&&pause<=now+3600000)pref.put("pause",pause);
            if(tone>=1&&tone<=3)pref.put("tone",tone);
            String icon=m.optString("avatar","");
            if((c.optBoolean("preview")||c.optBoolean("caller"))&&!peer.optString("name").isEmpty()&&
                icon.startsWith("data:image/webp;base64,")&&icon.length()<=4200)pref.put("avatar",icon);
            JSONObject prev=style(hash);
            if(prev.optLong("pause")==pref.optLong("pause")&&prev.optLong("tone")==pref.optLong("tone")&&
                prev.optString("avatar").equals(pref.optString("avatar")))return;
            options.put(hash,pref);
            if(pause>now){remove(hash);persist();}
            bridge.ui.removeCallbacks(flushStyles);
            if(pause>now||prev.optLong("pause")>now)saveStyles();
            else bridge.ui.postDelayed(flushStyles,450);
        }catch(Exception invalid){/* Keep the ordinary system style. */}
    }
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
        options=bridge.vault.read("noticeStyles");if(options==null)options=new JSONObject();
        ring=bridge.vault.read("ring");
        JSONObject saved=bridge.vault.read("message");
        if(saved!=null){
            JSONArray list=saved.optJSONArray("cards");
            if(list==null)restore(saved);
            else for(int i=0;i<Math.min(LIMIT,list.length());i++)restore(list.optJSONObject(i));
        }
        journal=new PushMissed(bridge,()->{if(manager!=null)manager.cancel(MISSED);});
    }
    void close(){
        end();clearMessage();journal.hide();
    }
    void reset(){
        bridge.ui.removeCallbacks(flushStyles);options=new JSONObject();bridge.vault.write("noticeStyles",null);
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
    private int notification(JSONObject m){
        long n=m.optLong("notice");
        return n>=9500&&n<9500+LIMIT?(int)n:MESSAGE;
    }
    private void restore(JSONObject m){
        if(m==null||!PushCodec.identity(m.optString("grantHash")))return;
        if(request(m,m.optString("handle")))cards.put(m.optString("grantHash"),m);
        else if(manager!=null)manager.cancel(notification(m));
    }
    private JSONObject find(String handle){
        for(JSONObject m:cards.values())if(request(m,handle))return m;
        return null;
    }
    private boolean persist(){
        if(cards.isEmpty())return bridge.vault.write("message",null);
        if(cards.size()==1)return bridge.vault.write("message",cards.values().iterator().next());
        JSONArray list=new JSONArray();
        for(JSONObject m:cards.values())list.put(m);
        return bridge.vault.write("message",obj("cards",list));
    }
    private void remove(String hash){
        JSONObject old=cards.remove(hash);
        if(old!=null&&manager!=null)manager.cancel(notification(old));
        forgetStyle(hash);
    }
    private void forgetStyle(String hash){
        NoticeStyle old=styles.remove(hash);
        if(old!=null)old.clear(app);
    }
    private void clearMessage(){
        for(String hash:new java.util.ArrayList<>(cards.keySet()))remove(hash);
        if(manager!=null)manager.cancel(MESSAGE);
        persist();
    }
    private int nextId(String hash){
        JSONObject old=cards.remove(hash);
        if(old!=null)return notification(old);
        if(cards.size()>=LIMIT)remove(cards.keySet().iterator().next());
        java.util.HashSet<Integer> used=new java.util.HashSet<>();
        for(JSONObject m:cards.values())used.add(notification(m));
        if(!used.contains(MESSAGE))return MESSAGE;
        int n=9500;while(used.contains(n))n++;return n;
    }
    void retire(String hash,String id){
        if(matches(cards.get(hash),hash,id)){remove(hash);persist();}
    }
    void review(JSONObject config){
        recover(config);
        if(options.length()>0){
            JSONObject next=new JSONObject(),peers=config.optJSONObject("peers");
            if(peers!=null)for(java.util.Iterator<String> it=peers.keys();it.hasNext();){
                String hash=it.next();
                if(!options.has(hash))continue;
                JSONObject style=style(hash);
                if(!config.optBoolean("preview")&&!config.optBoolean("caller")||peers.optJSONObject(hash).optString("name").isEmpty())
                    style.remove("avatar");
                try{next.put(hash,style);}catch(Exception ignored){}
            }
            options=next;saveStyles();
        }
        for(String hash:new java.util.ArrayList<>(cards.keySet())){
            JSONObject m=cards.get(hash);
            if(!owner(m,config)||!bridge.eligible(config,hash)||!config.optBoolean("preview")||
               config.optBoolean("noReply")||!m.optString("mode","hidden").equals(config.optString("mode","hidden"))||
               style(hash).optLong("pause")>System.currentTimeMillis())remove(hash);
        }
        persist();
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
        remember(id,push);
    }
    // Main looper, after the system accepted the direct notification.
    // A racing FCM verification will see the same SID in show().
    void directCallShown(String id){
        if(PushCodec.id(id))remember(id,true);
    }
    private void remember(String id,boolean push){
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
    boolean handled(String id){return seen.contains(id);}
    void show(JSONObject c,String kind,String id,String hash,long until,JSONObject decoded)throws Exception {
        long now=System.currentTimeMillis();
        if(!PushCodec.valid(kind,id,hash,until,now)||seen.contains(id)||manager==null||!manager.areNotificationsEnabled()||
           !bridge.eligible(c,hash))return;
        boolean call="call".equals(kind);
        JSONObject contact=c.getJSONObject("peers").getJSONObject(hash);
        if(!call&&style(hash).optLong("pause")>now){remember(id,true);return;}
        String channel=call?CALLS:MESSAGES;
        NotificationChannel route=new NotificationChannel(channel,call?"Личные звонки":"Личные сообщения",
            call?NotificationManager.IMPORTANCE_HIGH:NotificationManager.IMPORTANCE_DEFAULT);
        route.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(route);
        if(manager.getNotificationChannel(channel).getImportance()==NotificationManager.IMPORTANCE_NONE)return;
        KeyguardManager guard=app.getSystemService(KeyguardManager.class);
        boolean locked=guard==null||guard.isKeyguardLocked();
        String mode=c.optString("mode","hidden");
        if(!call)channel=NoticeStyle.channel(app,manager,channel,(int)style(hash).optLong("tone"));
        boolean allowName=bridge.canPreview()&&(call?c.optBoolean("caller"):c.optBoolean("preview")&&(!locked||!"hidden".equals(mode)));
        String name=allowName?c.getJSONObject("peers").getJSONObject(hash).optString("name",""):"";
        String avatar=name.isEmpty()||locked?"":style(hash).optString("avatar","");
        String title=name.isEmpty()?"FrameRoom":name;
        String preview=call||name.isEmpty()||locked&&!"text".equals(mode)?"":PrivateAlerts.clean(decoded.optString("preview",""),160);
        String generic=call?"Входящий звонок":"Новое личное сообщение";
        long remaining=call?Math.min(until-now,32000):until-now;
        String handle=PushCodec.random();
        JSONObject meta=obj("handle",handle,"id",id,"kind",kind,"grantHash",hash,"until",until,
            "deadline",SystemClock.elapsedRealtime()+remaining,"caller",allowName);
        if(call){
            if(ring!=null&&request(ring,ring.optString("handle")))return;
            if(ring!=null)unanswered();
            meta.put("showMs",Math.max(0,Math.min(until-System.currentTimeMillis(),
                meta.getLong("deadline")-SystemClock.elapsedRealtime())));
            meta.put("profile",c.optString("profile")).put("at",now).put("video",Boolean.TRUE.equals(decoded.opt("video")));
            if(!bridge.vault.write("ring",meta))return;
            gate=new AnswerGate();unlockDelay=-1;answerPath="none";
            ring=meta;ringConfig=c;verifiedRing=meta;
        }else{
            if(!name.isEmpty()&&!contact.optBoolean("history"))
                meta.put("actions",true).put("reply",!c.optBoolean("noReply"));
            int slot=nextId(hash);
            meta.put("notice",(long)slot).put("mode",mode).put("profile",c.optString("profile")).put("target",c.optString("target"));
            cards.put(hash,meta);
            if(!persist()){remove(hash);return;}
        }
        try{
            if(call)IncomingNotice.post(app,manager,CALL,channel,title,remaining,
                intent(handle,"ring"),intent(handle,"decline"),intent(handle,"answer"),avatar);
            else{
                Notification.Builder note=base(channel,title,preview.isEmpty()?generic:preview)
                    .setCategory(Notification.CATEGORY_MESSAGE).setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setTimeoutAfter(remaining).setPublicVersion(base(channel,"FrameRoom",generic).build())
                    .setContentIntent(intent(handle,"message")).setAutoCancel(true);
                if(meta.optBoolean("actions"))QuickReply.add(app,note,handle,true,meta.optBoolean("reply"));
                styles.computeIfAbsent(hash,h->new NoticeStyle()).post(app,manager,notification(meta),note,
                    name,"",preview.isEmpty()?generic:preview,avatar,"",!locked&&!name.isEmpty());
            }
        }
        catch(RuntimeException denied){if(call)end();else{remove(hash);persist();}return;}
        seen(hash,id,true);
        if(call){
            // A vault entry prepared before notify() cannot on its own prove
            // that Android accepted the incoming notification.
            meta.put("shown",true);
            bridge.vault.write("ring",meta);
            expire();
        }
    }
    // A notification can outlive the Android process. Consume its original
    // encrypted reference once, before giving it to the unlocked profile.
    JSONObject claimReply(JSONObject c,String handle){return claimAction(c,handle,"reply");}
    JSONObject claimAction(JSONObject c,String handle,String verb){
        JSONObject message=find(handle);
        if(!bridge.canPreview()||message==null||!owner(message,c)||!message.optBoolean("actions")||
            !c.optBoolean("preview")||"reply".equals(verb)&&(!message.optBoolean("reply")||c.optBoolean("noReply"))||
            !message.optString("target").equals(c.optString("target")))return null;
        String hash=message.optString("grantHash");
        if(!bridge.eligible(c,hash)||c.optJSONObject("peers").optJSONObject(hash).optBoolean("history"))return null;
        try{
            message.put("reply",false).put("actions",false);
            forgetStyle(hash);
            if(!persist())return null;
            return obj("profile",c.optString("profile"),"grantHash",hash,"id",message.optString("id"));
        }catch(Exception unavailable){return null;}
    }
    void tapped(Activity activity,JSONObject c,String handle,String action){
        if(!"message".equals(action)){
            if(!callsEnabled()){journal.hide();return;}
            JSONObject meta=journal.take(c,handle,action);
            if(meta!=null)bridge.open(activity,meta,-1);
            return;
        }
        JSONObject message=find(handle);
        if(message==null||!owner(message,c)||!bridge.eligible(c,message.optString("grantHash")))return;
        bridge.open(activity,message,-1);remove(message.optString("grantHash"));persist();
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
                String name=bridge.canPreview()&&meta.optBoolean("caller")&&c.optBoolean("caller")?c.optJSONObject("peers").optJSONObject(hash).optString("name",""):"";
                return name.isEmpty()?"FrameRoom":name;
            }
            @Override public String portrait(){
                KeyguardManager guard=app.getSystemService(KeyguardManager.class);
                if(guard==null||guard.isKeyguardLocked()||!bridge.canPreview()||!meta.optBoolean("caller")||!c.optBoolean("caller"))return "";
                return style(hash).optString("avatar","");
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
