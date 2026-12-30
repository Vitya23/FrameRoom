package app.frameroom.companion;

import android.app.AlarmManager;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import app.frameroom.mobile.LocalMirror;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import java.lang.ref.WeakReference;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.obj;
import static app.frameroom.mesh.RoomTransport.event;

/** Single-device subscription. State changes and UI callbacks are serialized
 * on the main looper. HTTP and Firebase token requests never run there. */
public final class PushBridge extends PushPort {
    private final Context app;
    final PushRelay relay;
    final PushVault vault;
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService transfers=Executors.newFixedThreadPool(3);
    // Large chunks must neither block call/message RPCs nor queue without a bound.
    private final ExecutorService attachments=new ThreadPoolExecutor(2,2,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(4));
    private volatile int mediaGeneration;
    private final ExecutorService registration=Executors.newSingleThreadExecutor();
    // An incoming check must not queue behind attachment transfers / outgoing RPC.
    private final ExecutorService verification=Executors.newFixedThreadPool(2);
    private final ExecutorService callVerification=Executors.newSingleThreadExecutor();
    private String phase="idle",lastError="none";
    private volatile String wake="none";
    private WeakReference<Main> host=new WeakReference<>(null);
    private volatile JSONObject config;
    private final PushNotices notices;
    private JSONObject pendingOpen;
    private JSONObject callback;
    private long callbackUntil;
    private final PushHandoff handoff=new PushHandoff();
    private final Runnable retryOpen=this::dispatchOpen;
    private String bound="";
    private static final class Binding {
        final String signature;
        final java.util.ArrayList<Consumer<String>> replies=new java.util.ArrayList<>();
        Binding(String signature){this.signature=signature;}
    }
    private volatile Binding binding;
    private String bindingTicket="";
    private boolean retiring,checkedToken;
    private String enabling="";
    private volatile int attempt;
    private int registrationTry;
    private long retryAt;
    public PushBridge(Context context){
        app=context;
        int project=app.getResources().getIdentifier("push_media_project","string",app.getPackageName());
        relay=new PushRelay(app.getString(R.string.push_endpoint),project==0?"":app.getString(project));
        vault=new PushVault(app,relay.endpoint);
        config=vault.read("subscription");
        if(config!=null){
            bound=config.optString("bound");
            bindingTicket=config.optString("bindingTicket");
            config.remove("bindingTicket");
        }
        notices=new PushNotices(this,app);
        // Firebase can construct the service on a worker thread. Ring and
        // notification state belong to the main looper, even on a cold start.
        ui.post(this::recoverRing);
    }
    void recoverRing(){notices.recover(config);}
    void ringAlarm(long deadline){
        // The in-process timer is primary. This inexact backup can wake a
        // reclaimed process. A stale alarm only rechecks the current ring.
        try{
            AlarmManager manager=app.getSystemService(AlarmManager.class);
            if(manager==null)return;
            Intent i=new Intent(app,PushReject.class).setAction(PushReject.EXPIRY);
            PendingIntent alarm=PendingIntent.getBroadcast(app,1,i,PendingIntent.FLAG_IMMUTABLE);
            if(deadline<=0)manager.cancel(alarm);
            else manager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,deadline,alarm);
        }catch(RuntimeException unavailable){/* Also recover on next attach. */}
    }
    void missedReady(){
        Main current=host.get();
        if(current!=null&&config!=null&&!linked(app))current.pushEvent(event("pushMissedReady"));
    }
    static PushBridge service(Context c){return (PushBridge)PushPort.get(c);}
    private static boolean linked(Context app){
        return app.getSharedPreferences("client",Context.MODE_PRIVATE).getBoolean("linkedView",false);
    }
    private boolean locked(){
        KeyguardManager keyguard=app.getSystemService(KeyguardManager.class);
        return keyguard==null||keyguard.isKeyguardLocked();
    }
    boolean eligible(JSONObject c,String grant){
        return c!=null&&c==config&&!c.optBoolean("silent",true)&&
            c.optJSONObject("peers")!=null&&c.optJSONObject("peers").has(grant)&&!linked(app);
    }
    @Override String status(){
        String state=config==null?(enabling.isEmpty()?"off":"enabling"):
            "registered="+(!bound.isEmpty())+" paired="+(config.optJSONObject("peers")!=null&&config.optJSONObject("peers").length()>0)
            +" silent="+config.optBoolean("silent",true);
        return state+" phase="+phase+" enrollTry="+registrationTry+" error="+lastError+" wake="+wake+handoff.status(System.currentTimeMillis(),SystemClock.elapsedRealtime())+notices.tapStatus();
    }
    @Override void attach(Main current){
        host=new WeakReference<>(current);
        recoverRing();
        capabilities();dispatchOpen();
        if(System.currentTimeMillis()>=retryAt){
            retryAt=System.currentTimeMillis()+60000;
            retire();
            if(config!=null){
                bind(config,ok->{});
                if(!checkedToken){
                    checkedToken=true;
                    // Recover if Android killed this process during a token refresh.
                    int issued=attempt;
                    String previous=config.optString("token");
                    try{FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token->{
                        if(issued==attempt&&config!=null&&previous.equals(config.optString("token")))refreshed(token);
                    })
                        .addOnFailureListener(failure->checkedToken=false);}
                    catch(RuntimeException|LinkageError ignored){checkedToken=false;}
                }
            }
        }
    }
    @Override void detach(Main current){
        if(host.get()==current){host.clear();callback=null;++mediaGeneration;}
    }
    @Override void pauseProfile(){
        callback=null;
        checkedToken=false;retryAt=0;
        if(!bindingTicket.isEmpty()&&config!=null)vault.write("subscription",config);
        cancelBinding();
        ++mediaGeneration;
        finishOpen("blocked","linked");notices.close();
        if(!enabling.isEmpty())disable();
    }
    private void capabilities(){
        Main current=host.get();
        if(current==null)return;
        boolean restricted=false;
        try{
            android.app.ActivityManager manager=app.getSystemService(android.app.ActivityManager.class);
            restricted=manager!=null&&manager.isBackgroundRestricted();
        }catch(RuntimeException unavailable){/* Report only a confirmed restriction. */}
        JSONObject signal=config==null?null:vault.read("callSignal");
        if(signal!=null&&(!config.optString("target").equals(signal.optString("target"))||
            System.currentTimeMillis()-signal.optLong("at")>86400000L))signal=null;
        current.pushEvent(event("pushCapabilities","endpoint",relay.endpoint,"openAck",true,"openTrace",true,"claim",true,"missed",true,
            "backgroundRestricted",restricted,"lastSignal",signal==null?0L:signal.optLong("at"),
            "signalLate",signal!=null&&signal.optBoolean("late"),"signalNormal",signal!=null&&signal.optBoolean("normal"),
            "profile",config==null?enabling:config.optString("profile"),"target",config==null?"":config.optString("target"),
            "registering",!enabling.isEmpty(),"registrationStage",phase,"registrationTry",registrationTry,"registrationError",lastError));
    }
    private void finishOpen(String stage,String reason){
        ui.removeCallbacks(retryOpen);
        pendingOpen=null;
        handoff.finish(stage,reason,System.currentTimeMillis(),SystemClock.elapsedRealtime());
    }
    private boolean matchesOpen(String hash,String id){
        return pendingOpen!=null&&id.equals(pendingOpen.optString("id"))&&hash.equals(pendingOpen.optString("grantHash"));
    }
    private String blocked(String profile,String hash){
        if(config==null)return "disabled";
        if(linked(app))return "linked";
        if(!config.optString("profile").equals(profile))return "profile";
        if(config.optBoolean("silent",true))return "silent";
        if(config.optJSONObject("peers")==null||!config.optJSONObject("peers").has(hash))return "peer";
        return null;
    }
    private void dispatchOpen(){
        ui.removeCallbacks(retryOpen);
        if(pendingOpen==null)return;
        long now=System.currentTimeMillis(),elapsed=SystemClock.elapsedRealtime();
        String expired=handoff.expired(now,elapsed);
        if(expired!=null){finishOpen("expired",expired);return;}
        String why=blocked(pendingOpen.optString("profile"),pendingOpen.optString("grantHash"));
        if(why!=null){finishOpen("blocked",why);return;}
        // Posting to a WebMessagePort does not mean the app has consumed
        // the action. Its profile, port and focus can become ready in any order.
        Main current=host.get();
        if(current==null)handoff.host="detached";
        else if(!current.interactive())handoff.host="inactive";
        else if(locked())handoff.host="locked";
        else{
            handoff.host=current.focusPushAction()?"focused":"blur";
            if(current.pushEvent(pendingOpen))handoff.posted(handoff.left(now,elapsed));
            else handoff.host="port";
        }
        long left=handoff.left(System.currentTimeMillis(),SystemClock.elapsedRealtime());
        ui.postDelayed(retryOpen,current==null?left:Math.min(left,350L));
    }
    // Called only from the two private activities. No data from the exported
    // launch Intent is trusted, including when Main already has focus.
    void open(android.app.Activity origin,JSONObject meta,long tapMs){
        long now=System.currentTimeMillis(),elapsed=SystemClock.elapsedRealtime();
        String kind=meta.optString("kind"),hash=meta.optString("grantHash"),id=meta.optString("id");
        if(origin.isFinishing()||origin.isDestroyed()||locked()||!eligible(config,hash))return;
        if(pendingOpen!=null&&"call".equals(pendingOpen.optString("kind"))&&!"call".equals(kind)&&
            handoff.left(now,elapsed)>0)return;
        callback=null;
        String delivery=PushCodec.random().substring(0,32);
        long until=meta.optLong("until"),deadline=Math.min(meta.optLong("deadline"),elapsed+32000L);
        handoff.start(delivery,until,deadline,meta.optLong("showMs",-1),tapMs);
        String expired=handoff.expired(now,elapsed);
        if(expired!=null){finishOpen("expired",expired);return;}
        // Local actions have their own short lifetime. They never qualify
        // as incoming invitations or as network envelope types.
        boolean local="missed".equals(kind)||"callback".equals(kind);
        if(!PushCodec.valid(local?"call":kind,id,hash,until,now)){finishOpen("blocked","invalid");return;}
        pendingOpen=event("pushOpen","kind",kind,"id",id,"grantHash",hash,
            "until",now+handoff.left(now,elapsed),"profile",config.optString("profile"),"delivery",delivery);
        try{
            origin.startActivity(new Intent(origin,Main.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP));
            dispatchOpen();
        }catch(RuntimeException unavailable){finishOpen("failed","launch");}
    }
    // A direct ring can arrive while the document is still waiting for
    // DOM focus. This path consumes the same explicit, verified tap as ACK.
    private boolean claim(Main source,String profile,String hash,String id){
        if(!matchesOpen(hash,id)||!"call".equals(pendingOpen.optString("kind"))||
            !profile.equals(pendingOpen.optString("profile"))||!source.interactive()||locked()||
            !eligible(config,hash)||!profile.equals(config.optString("profile")))return false;
        source.focusPushAction();
        // The consumer measures the 500 ms allowance from request creation.
        // Reserve it in both clocks, without extending the invitation.
        if(!source.interactive()||locked()||handoff.left(System.currentTimeMillis(),SystemClock.elapsedRealtime())<500L)
            return false;
        finishOpen("claimed","none");return true;
    }
    private JSONObject capabilitiesFor(String profile,String owner,String token) throws Exception {
        return obj("profile",profile,"owner",owner,"token",token,"target",PushCodec.target(owner),
            "peers",new JSONObject(),"silent",true,"caller",false,"mode","hidden","preview",false);
    }
    // No target is advertised until the first bind has been confirmed.
    // A failed reply must not delete a usable token or allocate a second mailbox.
    private void progress(int issued,String step,int n){
        ui.post(()->{
            if(issued!=attempt||enabling.isEmpty())return;
            phase=step;registrationTry=n;
            capabilities();
        });
    }
    private void enable(String profile,BiConsumer<JSONObject,String> done){
        if(config!=null||!enabling.isEmpty()){
            if(config!=null&&profile.equals(config.optString("profile")))
                bind(config,error->done.accept(error==null?config:null,error));
            else done.accept(null,config==null?"busy":"profile");
            return;
        }
        JSONObject draft=vault.read("enrollment");
        String owner=draft!=null&&profile.equals(draft.optString("profile"))?draft.optString("owner"):"";
        final String selected=PushCodec.identity(owner)?owner:PushCodec.random();
        if(!vault.write("enrollment",obj("owner",selected,"profile",profile))){
            done.accept(null,"storage");return;
        }
        phase="installation";lastError="none";registrationTry=1;
        enabling=profile;
        int issued=++attempt;
        capabilities();
        registration.execute(()->{
            BiConsumer<String,Integer> status=(step,n)->progress(issued,step,n);
            try{
                String token=PushRegistration.acquire(status,()->issued==attempt);
                if(issued!=attempt||linked(app))throw new PushEnrollment.Failure("disabled");
                JSONObject candidate=capabilitiesFor(profile,selected,token);
                JSONObject post=obj("op","bind","owner",selected,"token",token,"grants",new JSONArray());
                PushEnrollment bindingAttempt=new PushEnrollment(PushEnrollment.REAL,25000L,
                    ()->issued==attempt&&!linked(app),status);
                bindingAttempt.run("bind",2,left->{
                    try{relay.post(post);return true;}
                    catch(Exception failure){throw new PushEnrollment.Failure(PushRelay.error(failure));}
                });
                String signature=bindingKey(candidate);
                candidate.put("bound",signature);
                ui.post(()->{
                    if(attempt!=issued){done.accept(null,"disabled");return;}
                    if(linked(app)||!vault.write("subscription",candidate)){
                        String reason=linked(app)?"disabled":"storage";
                        disable();phase="save";done.accept(null,reason);return;
                    }
                    config=candidate;checkedToken=true;bound=signature;
                    vault.write("enrollment",null);
                    try{FirebaseMessaging.getInstance().setAutoInitEnabled(true);}
                    catch(RuntimeException|LinkageError unavailable){disable();phase="token";done.accept(null,"config");return;}
                    enabling="";phase="ready";lastError="none";
                    capabilities();done.accept(candidate,null);
                });
            }catch(Exception|LinkageError unavailable){
                String reason=unavailable instanceof PushEnrollment.Failure?
                    ((PushEnrollment.Failure)unavailable).code:"internal";
                ui.post(()->{
                    if(issued==attempt){
                        enabling="";lastError=reason;
                        capabilities();
                    }
                    done.accept(null,issued==attempt?reason:"disabled");
                });
            }
        });
    }
    // Keep all pending removals in the existing encrypted vault, including
    // the legacy single-owner record. Rapid offline toggles must not replace
    // an unacknowledged revocation with the next mailbox.
    private void queueRemoval(String owner){
        if(!PushCodec.identity(owner))return;
        JSONObject old=vault.read("retiring");
        if(old==null){vault.write("retiring",obj("owner",owner));return;}
        if(owner.equals(old.optString("owner")))return;
        JSONArray tail=old.optJSONArray("tail");
        if(tail==null)tail=new JSONArray();
        for(int i=0;i<tail.length();i++)if(owner.equals(tail.optString(i)))return;
        vault.write("retiring",obj("owner",old.optString("owner"),"tail",tail.put(owner)));
    }
    private void retire(){
        JSONObject old=vault.read("retiring");
        if(old==null||retiring)return;
        retiring=true;
        registration.execute(()->{
            boolean completed=false;
            try{
                relay.post(obj("op","unbind","owner",old.getString("owner")));
                completed=true;
            }catch(Exception unavailable){/* Retry on a later foreground launch. */}
            final boolean ok=completed;
            ui.post(()->{
                retiring=false;
                JSONObject latest=vault.read("retiring");
                if(latest==null)return;
                if(!latest.optString("owner").equals(old.optString("owner"))){retire();return;}
                JSONArray tail=latest.optJSONArray("tail");
                if(tail!=null&&tail.length()>0){
                    String next=tail.optString(0);
                    tail.remove(0);
                    if(!ok)tail.put(old.optString("owner"));
                    if(vault.write("retiring",obj("owner",next,"tail",tail))&&ok)retire();
                }else if(ok)vault.write("retiring",null);
            });
        });
    }
    private void disable(){
        callback=null;
        ++attempt;enabling="";checkedToken=false;phase="off";lastError="none";
        JSONObject previous=config==null?vault.read("enrollment"):config;
        vault.write("enrollment",null);registrationTry=0;
        config=null;finishOpen("blocked","disabled");bound="";
        cancelBinding();
        if(previous!=null)queueRemoval(previous.optString("owner"));
        vault.write("subscription",null);
        vault.write("callSignal",null);
        notices.reset();retire();
        try{
            FirebaseMessaging.getInstance().setAutoInitEnabled(false);
            registration.execute(()->{
                try{Tasks.await(FirebaseMessaging.getInstance().deleteToken(),8,TimeUnit.SECONDS);}
                catch(Exception ignored){}
            });
        }catch(RuntimeException|LinkageError unavailable){}
        capabilities();
    }
    private static String bindingKey(JSONObject c)throws Exception{
        JSONArray list=c.getJSONObject("peers").names();
        return PushCodec.target(c.getString("owner")+"#"+c.getString("token")+"#"+(list==null?"[]":list.toString())+c.optString("cardHash",""));
    }
    // A ticket exists only until the first dispatch. Keep it in the same
    // encrypted record as the current token, never in the relay request.
    private boolean saveSubscription(JSONObject c,String ticket){
        if(ticket.isEmpty())return vault.write("subscription",c);
        try{
            JSONObject saved=new JSONObject(c.toString());
            saved.put("bindingTicket",ticket);
            return vault.write("subscription",saved);
        }catch(Exception invalid){return false;}
    }
    private void cancelBinding(){
        if(bindingTicket.isEmpty()&&binding==null)return;
        bindingTicket="";binding=null;
        PushBindingJob.cancel(app);
    }
    boolean canContinueBinding(String ticket){
        JSONObject c=config;
        if(c==null||!PushCodec.identity(ticket)||!ticket.equals(bindingTicket)||linked(app))return false;
        try{
            if(!PushCodec.id(c.getString("profile"))||!PushCodec.identity(c.getString("owner"))||
                !PushCodec.target(c.getString("owner")).equals(c.getString("target"))||
                c.getString("token").isEmpty()||bindingKey(c).equals(bound))return false;
        }catch(Exception invalid){return false;}
        return true;
    }
    void continueBinding(java.util.function.BooleanSupplier active,Runnable finished){
        bind(config,error->ui.post(finished),active);
    }
    private void bind(JSONObject c,Consumer<String> done){
        bind(c,done,null);
    }
    private void bind(JSONObject c,Consumer<String> done,java.util.function.BooleanSupplier active){
        try{
            if(c==null||config!=c||linked(app)){done.accept("disabled");return;}
            String signature=bindingKey(c);
            // attach, settings sync and JobService all arrive on the main
            // looper. Share an in-flight request even across local-only edits.
            if(binding!=null&&signature.equals(binding.signature)){
                binding.replies.add(done);return;
            }
            if(signature.equals(bound)&&binding==null){
                phase="ready";lastError="none";done.accept(null);return;
            }
            JSONArray grants=c.getJSONObject("peers").names();
            JSONObject post=obj("op","bind","owner",c.getString("owner"),"token",c.getString("token"),
                "grants",grants==null?new JSONArray():grants);
            if(c.has("cardHash"))post.put("cardHash",c.getString("cardHash"));
            if(!bindingTicket.isEmpty()){
                // Atomically remove the ticket BEFORE network I/O. A killed
                // process or lost response must never cause a second job POST.
                if(!vault.write("subscription",c)){lastError="storage";done.accept(lastError);return;}
                bindingTicket="";
                if(active==null)PushBindingJob.cancel(app);
            }
            Binding flight=new Binding(signature);
            flight.replies.add(done);
            phase="bind";binding=flight;
            registration.execute(()->{
                String reason=null;
                try{
                    JSONObject current=config;
                    if(current!=null&&signature.equals(bindingKey(current))&&binding==flight&&
                        (active==null||active.getAsBoolean())&&!linked(app))relay.post(post);
                    else reason="disabled";
                }
                catch(Exception unavailable){reason=PushRelay.error(unavailable);}
                final String error=reason;
                ui.post(()->{
                    String result="disabled";
                    if(binding==flight&&config!=null){
                        binding=null;result=error;
                        if(error==null){
                            bound=signature;phase="ready";lastError="none";
                            try{JSONObject saved=new JSONObject(config.toString());saved.put("bound",signature);vault.write("subscription",saved);}
                            catch(Exception ignored){}
                        }else lastError=error;
                    }
                    for(Consumer<String> reply:flight.replies)reply.accept(result);
                });
            });
        }catch(Exception invalid){lastError="internal";done.accept(lastError);}
    }
    void refreshed(String token){
        final int issued=attempt;
        Runnable rotate=()->{
            try{
                if(issued!=attempt||config==null||linked(app)||token==null||token.isEmpty()||
                    token.equals(config.optString("token")))return;
                JSONObject next=new JSONObject(config.toString());
                next.put("token",token);next.remove("bound");
                String ticket=PushCodec.random();
                if(!saveSubscription(next,ticket)){checkedToken=false;return;}
                config=next;bound="";binding=null;bindingTicket=ticket;
                // The OS owns this one request across process death. Direct
                // dispatch is only a fallback if Android declines to queue it.
                if(!PushBindingJob.schedule(app,ticket))bind(next,ok->{});
                recoverRing();
            }catch(Exception ignored){}
        };
        if(Looper.myLooper()==Looper.getMainLooper()){rotate.run();return;}
        FutureTask<Void> save=new FutureTask<>(rotate,null);
        if(!ui.post(save))return;
        // Bound the Firebase worker wait to local setup only. Never await HTTP.
        try{save.get(2,TimeUnit.SECONDS);}
        catch(InterruptedException stopped){Thread.currentThread().interrupt();}
        catch(Exception unavailable){/* The posted task still runs if the UI is busy. */}
    }
    private void sync(JSONObject c,JSONObject request,Consumer<String> done)throws Exception {
        JSONArray values=request.getJSONArray("peers");
        if(values.length()>256)throw new IllegalArgumentException();
        JSONObject peers=new JSONObject();
        boolean hasHistory=false;
        for(int i=0;i<values.length();i++){
            JSONObject in=values.getJSONObject(i);
            String hash=in.getString("grantHash"),key=in.getString("key");
            if(!PushCodec.identity(hash)||!PushCodec.identity(key)||peers.has(hash))throw new IllegalArgumentException();
            if(in.optBoolean("history",false)){
                if(hasHistory)throw new IllegalArgumentException();
                hasHistory=true;
                peers.put(hash,obj("key",key,"name","","history",true));
            }else peers.put(hash,obj("key",key,"name",PrivateAlerts.clean(in.optString("name",""),48)));
        }
        String mode=request.optString("mode","hidden");
        if(!mode.matches("sender|text|hidden"))throw new IllegalArgumentException();
        JSONObject next=capabilitiesFor(c.getString("profile"),c.getString("owner"),c.getString("token"));
        next.put("peers",peers).put("silent",request.optBoolean("silent",true))
            .put("mode",mode).put("caller",request.optBoolean("caller",false)).put("preview",request.optBoolean("preview",false));
        if(!request.optBoolean("reply",true))next.put("noReply",true);
        if(request.has("cardHash")){
            String permit=request.getString("cardHash");
            if(!hasHistory||!PushCodec.identity(permit)||peers.has(permit))throw new IllegalArgumentException();
            next.put("cardHash",permit);
        }
        JSONObject before=new JSONObject(c.toString());before.remove("bound");
        if(next.toString().equals(before.toString())){bind(c,done);return;}
        if(bindingKey(next).equals(bound))next.put("bound",bound);
        if(!saveSubscription(next,bindingTicket)){disable();done.accept("storage");return;}
        config=next;notices.review(next);
        bind(next,done);
    }
    private void media(JSONObject m,String rid,String profile,Consumer<JSONObject> reply){
        Consumer<String> fail=code->reply.accept(event("pushResult","rid",rid,"ok",false,
            "error",code,"retryable",PushRelay.retryable(code)||"busy".equals(code)));
        JSONObject request=m.optJSONObject("request");
        if(request==null||m.length()!=4){fail.accept("invalid");return;}
        String op=request.optString("op");
        // An unsubscribed sender can also release an unused reader after a
        // direct transfer. Only an enrolled receiver may download chunks.
        boolean outbound="mediaStart".equals(op)||"mediaPut".equals(op)||"mediaAck".equals(op);
        JSONObject c=config;
        String owner=c!=null?c.optString("profile"):enabling;
        if(!(m.opt("profile") instanceof String)||!PushCodec.id(profile)||(!outbound&&c==null)||
            ((c!=null||!owner.isEmpty())&&!profile.equals(owner))){
            fail.accept("profile");return;
        }
        final int generation=mediaGeneration,issued=attempt;
        final long deadline=SystemClock.elapsedRealtime()+40000;
        try{
            attachments.execute(()->{
                if(generation!=mediaGeneration||issued!=attempt||linked(app)){fail.accept("disabled");return;}
                if(SystemClock.elapsedRealtime()>=deadline){fail.accept("timeout");return;}
                try{
                    JSONObject value=relay.media(request);
                    if(generation!=mediaGeneration||issued!=attempt||linked(app)){fail.accept("disabled");return;}
                    reply.accept(value.put("type","pushResult").put("rid",rid).put("ok",true));
                }catch(IllegalArgumentException invalid){fail.accept("invalid");}
                catch(Exception failed){fail.accept(PushRelay.error(failed));}
            });
        }catch(RejectedExecutionException busy){fail.accept("busy");}
    }
    @Override void request(Main source,JSONObject m,Consumer<JSONObject> reply){
        final String rid=m.optString("rid"),op=m.optString("op"),profile=m.optString("profile","");
        Consumer<Boolean> done=ok->reply.accept(event("pushResult","rid",rid,"ok",ok));
        Consumer<String> result=error->{
            if(error==null)done.accept(true);
            else{
                if("pushEnable".equals(op)||"pushSync".equals(op)){
                    lastError=error;
                    if(config==null&&enabling.isEmpty()&&("off".equals(phase)||"idle".equals(phase)))phase="failed";
                }
                reply.accept(event("pushResult","rid",rid,"ok",false,"error",error));
            }
        };
        if(source!=host.get()||linked(app)){result.accept("disabled");return;}
        try{
            if("pushMedia".equals(op)){media(m,rid,profile,reply);return;}
            if("pushClaim".equals(op)){
                done.accept(claim(source,profile,m.optString("grantHash"),m.optString("id")));return;
            }
            if("pushOpenStage".equals(op)){
                handoff.report(rid,m.optString("layer"),m.optString("stage"));return;
            }
            if("pushOpenAck".equals(op)){
                if(matchesOpen(m.optString("grantHash"),m.optString("id"))&&rid.equals(pendingOpen.optString("delivery"))){
                    if("callback".equals(pendingOpen.optString("kind"))&&source.interactive()&&!locked()){
                        long elapsed=SystemClock.elapsedRealtime();
                        callbackUntil=elapsed+handoff.left(System.currentTimeMillis(),elapsed);
                        callback=pendingOpen;
                    }
                    finishOpen("taken","none");
                }
                return;
            }
            if("pushOut".equals(op)){
                transfers.execute(()->{
                    try{reply.accept(event("pushResult","rid",rid,"ok",true,"state",relay.outgoing(m.getJSONObject("request"))));}
                    catch(Exception failed){
                        JSONObject request=m.optJSONObject("request");
                        if(request!=null&&"send".equals(request.optString("op"))&&request.optString("kind").matches("message|call")){
                            String code=PushRelay.error(failed);
                            reply.accept(event("pushResult","rid",rid,"ok",false,"error",code,"retryable",PushRelay.retryable(code)));
                        }else done.accept(false);
                    }
                });return;
            }
            if(!PushCodec.id(profile)){result.accept("profile");return;}
            if("pushEnable".equals(op)){
                enable(profile,(candidate,error)->{
                    if(error!=null||candidate==null)result.accept(error==null?"internal":error);
                    else reply.accept(event("pushResult","rid",rid,"ok",true,"target",candidate.optString("target")));
                });
                return;
            }
            JSONObject c=config;
            if("pushDisable".equals(op)&&profile.equals(enabling)){disable();done.accept(true);return;}
            if(c==null||!profile.equals(c.optString("profile"))){result.accept(c==null?"disabled":"profile");return;}
            switch(op){
                case "pushDisable":disable();done.accept(true);break;
                case "pushSync":sync(c,m,result);break;
                case "pushProfile":{
                    JSONObject request=m.getJSONObject("request");
                    if(m.length()!=4||!c.has("cardHash")||!bindingKey(c).equals(bound)||
                        !c.getString("target").equals(request.getString("target"))||
                        !c.getString("cardHash").equals(PushCodec.target(request.getString("grant")))){
                        result.accept("disabled");return;
                    }
                    final int issued=attempt;
                    attachments.execute(()->{
                        try{
                            if(c!=config||issued!=attempt||linked(app)){result.accept("disabled");return;}
                            JSONObject data=relay.profile(request);
                            if(c!=config||issued!=attempt||linked(app)){result.accept("disabled");return;}
                            reply.accept(data.put("type","pushResult").put("rid",rid).put("ok",true));
                        }catch(Exception failed){result.accept(PushRelay.error(failed));}
                    });
                    break;
                }
                // These four operations are local. Never use a mailbox read
                // or a network ACK to record or clear a missed call.
                case "pushMissed":
                    reply.accept(event("pushResult","rid",rid,"ok",true,"items",notices.missed(c)));
                    break;
                case "pushMissedStored":case "pushMissedRead":case "pushCallHandled":{
                    String hash=m.getString("grantHash"),id=m.getString("id");
                    JSONObject peer=c.getJSONObject("peers").optJSONObject(hash);
                    if(!PushCodec.id(id)||!PushCodec.identity(hash)||peer==null||peer.optBoolean("history",false)){
                        done.accept(false);break;
                    }
                    if("pushMissedStored".equals(op)){done.accept(notices.stored(c,hash,id));break;}
                    if("pushMissedRead".equals(op))notices.read(c,hash,id);
                    else{
                        notices.handled(hash,id);
                        if(matchesOpen(hash,id)&&"call".equals(pendingOpen.optString("kind")))finishOpen("taken","none");
                    }
                    done.accept(true);break;
                }
                case "pushDesktopPut":{
                    // Only the local account's paired computer, never a friend,
                    // may receive a copy. The owner secret stays in native code.
                    String hash=m.getString("grantHash"),id=m.getString("id"),body=m.getString("body");
                    long until=m.getLong("until");
                    if(!PushCodec.validForSend("message",id,hash,until,System.currentTimeMillis())||
                        !c.getJSONObject("peers").getJSONObject(hash).optBoolean("history",false)||
                        body.length()>24576||body.length()%4==1||!body.matches("[a-zA-Z0-9_-]{39,}"))
                        throw new IllegalArgumentException();
                    JSONObject request=obj("op","desktopPut","owner",c.getString("owner"),
                        "grantHash",hash,"id",id,"body",body,"until",until);
                    transfers.execute(()->{
                        if(config!=c||linked(app)){result.accept("disabled");return;}
                        try{
                            String state=relay.post(request).optString("state","");
                            if(config==c&&("pending".equals(state)||"ack".equals(state)))
                                reply.accept(event("pushResult","rid",rid,"ok",true,"state",state));
                            else done.accept(false);
                        }catch(Exception failed){result.accept(PushRelay.error(failed));}
                    });
                    break;
                }
                case "pushPull":
                    transfers.execute(()->{
                        try{
                            JSONArray items=relay.pull(c);
                            if(config==c)reply.accept(event("pushResult","rid",rid,"ok",true,"items",items));
                            else done.accept(false);
                        }catch(Exception failed){done.accept(false);}
                    });break;
                case "pushAck":case "pushSeen":case "pushDiscard":{
                    String id=m.getString("id"),hash=m.getString("grantHash");
                    if(!PushCodec.id(id)||!c.getJSONObject("peers").has(hash))throw new IllegalArgumentException();
                    if("pushSeen".equals(op)){notices.seen(hash,id,false);done.accept(true);break;}
                    settle(c,hash,id,done,"pushDiscard".equals(op)?"discard":"ack");break;
                }
                default:done.accept(false);
            }
        }catch(Exception unavailable){result.accept("internal");}
    }
    // A rejection from the private notification also closes a matching
    // direct invitation, even if the one existing relay ACK cannot get out.
    void ack(JSONObject c,String hash,String id,Consumer<Boolean> done){
        if(!eligible(c,hash)){done.accept(false);return;}
        if(matchesOpen(hash,id))finishOpen("cancel","remote");
        Main current=host.get();
        if(current!=null)current.pushEvent(event("pushCancel","id",id,"grantHash",hash,"declined",true));
        settle(c,hash,id,done,"ack");
    }
    private void settle(JSONObject c,String hash,String id,Consumer<Boolean> done,String action){
        transfers.execute(()->{
            try{
                if(config!=c)throw new IllegalStateException();
                relay.post(obj("op",action,"owner",c.getString("owner"),"grantHash",hash,"id",id));
                done.accept(true);
            }catch(Exception failed){done.accept(false);}
        });
    }
    @Override Ring active(String handle){return notices.active(config,handle);}
    @Override boolean duplicate(JSONObject notice){return notices.duplicate(notice);}
    @Override void directCallShown(String id){
        if(config!=null&&PushCodec.id(id))notices.directCallShown(id);
    }
    boolean canPreview(){
        Main current=host.get();
        return !LocalMirror.running()&&(current==null||current.allowQuickReply());
    }
    @Override JSONObject claimAction(String handle,String verb){return notices.claimAction(config,handle,verb);}
    @Override void noticeStyle(Main source,JSONObject m){
        JSONObject c=config;
        if(source==host.get()&&c!=null&&c.optString("profile").equals(m.optString("profile"))&&!linked(app))
            notices.setStyle(c,m);
    }
    @Override void retire(Main source,JSONObject m){
        JSONObject c=config;
        String hash=m.optString("grantHash"),id=m.optString("id");
        if(source!=host.get()||c==null||!c.optString("profile").equals(m.optString("profile"))||
           !PushCodec.identity(hash)||!PushCodec.id(id)||!eligible(c,hash))return;
        notices.retire(hash,id);
        String history=m.optString("history","");
        if(PushCodec.identity(history)&&eligible(c,history)&&c.optJSONObject("peers").optJSONObject(history).optBoolean("history"))
            notices.retire(history,id);
    }
    void tapped(android.app.Activity page,String handle,String action){notices.tapped(page,config,handle,action);}
    // A callback is an explicit action in a private notification, outside
    // the WebView. Only its focused recipient can consume it, once, for audio.
    @Override boolean callbackMic(Main source,String delivery){
        JSONObject action=callback;
        if(action==null||!delivery.equals(action.optString("delivery")))return false;
        callback=null;
        return source==host.get()&&source.interactive()&&!locked()&&
            SystemClock.elapsedRealtime()<callbackUntil&&System.currentTimeMillis()<action.optLong("until")&&
            blocked(action.optString("profile"),action.optString("grantHash"))==null;
    }
    void rejected(String handle,Runnable finish){notices.rejected(config,handle,finish);}
    // Finish the fast path on the FCM callback thread. Only a transient
    // verification failure can create a single OS-managed continuation.
    void receive(Map<String,String> data,boolean highPriority){
        try{
            JSONObject c=config;
            String kind=data.get("kind"),id=data.get("id"),hash=data.get("grantHash");
            if(!PushCodec.id(id)||!PushCodec.identity(hash)||!eligible(c,hash)){wake="ignored";return;}
            boolean cancel="cancel".equals(kind);
            long until=cancel?0:Long.parseLong(data.get("until"));
            // Receipt is distinct from a verified call. Keep only the most
            // recent minute and delivery flags for this local subscription.
            long now=System.currentTimeMillis();
            if("call".equals(kind)&&!c.getJSONObject("peers").getJSONObject(hash).optBoolean("history",false))
                vault.write("callSignal",obj("target",c.getString("target"),"at",now-now%60000L,
                    "late",until<=now,"normal",!highPriority));
            if(!cancel&&!PushCodec.valid(kind,id,hash,until,System.currentTimeMillis())){wake="invalid";return;}
            long stop=PushWakeRetry.deadline(kind,until,System.currentTimeMillis(),SystemClock.elapsedRealtime());
            if(!deliverWake(c,kind,id,hash,until,stop,()->true))return;
            if(!eligible(c,hash)||notices.handled(id)||stop-SystemClock.elapsedRealtime()<800L)return;
            String ticket=vault.seal("wakeRetry",obj("target",c.getString("target"),"profile",c.getString("profile"),
                "kind",kind,"id",id,"grantHash",hash,"until",until,"deadline",stop));
            if(PushWakeJob.schedule(app,"call".equals(kind),ticket,stop))wake="queued";
        }catch(Exception unavailable){wake=PushRelay.error(unavailable);}
    }
    // Spend the second attempt before touching the network. Even if Android
    // restarts a killed job it cannot spend the same ticket a second time.
    private synchronized boolean spendWake(int slot,String ticket)throws Exception{
        String field="wakeSpent"+slot,digest=PushCodec.target(ticket);
        JSONObject used=vault.read(field);
        if(used!=null&&digest.equals(used.optString("digest")))return false;
        return vault.write(field,obj("digest",digest));
    }
    void retryWake(int slot,String ticket,BooleanSupplier active){
        try{
            JSONObject item=vault.open("wakeRetry",ticket);
            if(item==null||!active.getAsBoolean())return;
            String kind=item.getString("kind"),id=item.getString("id"),hash=item.getString("grantHash");
            long until=item.getLong("until"),stop=item.getLong("deadline");
            if(PushWakeRetry.budget(until,stop,System.currentTimeMillis(),SystemClock.elapsedRealtime())<750)return;
            Thread.sleep(500);
            JSONObject c=config;
            if(!active.getAsBoolean()||!eligible(c,hash)||notices.handled(id)||
                !item.getString("target").equals(c.getString("target"))||
                !item.getString("profile").equals(c.getString("profile"))||
                !PushCodec.valid(kind,id,hash,until,System.currentTimeMillis())||
                !spendWake(slot,ticket)||!active.getAsBoolean())return;
            deliverWake(c,kind,id,hash,until,stop,active);
        }catch(InterruptedException stopped){Thread.currentThread().interrupt();}
        catch(Exception unavailable){wake=PushRelay.error(unavailable);}
    }
    // True means the network check can be tried again. An absent item,
    // failed authentication, cancelled call or UI error is always terminal.
    private boolean deliverWake(JSONObject c,String kind,String id,String hash,long until,long stop,BooleanSupplier activeJob) throws Exception {
        boolean cancel="cancel".equals(kind);
        // A separate grant from our own PC can only deliver history.
        final boolean history=c.getJSONObject("peers").getJSONObject(hash).optBoolean("history",false);
        if(history&&!"message".equals(kind))return false;
        final JSONObject decoded;
        if(cancel)decoded=null;
        else{
            wake="check";
            long budget=PushWakeRetry.budget(until,stop,System.currentTimeMillis(),SystemClock.elapsedRealtime());
            if(budget<250L){wake="expired";return false;}
            long deadline=SystemClock.elapsedRealtime()+budget;
            ExecutorService pool="call".equals(kind)?callVerification:verification;
            Future<JSONObject> check=pool.submit(()->{
                if(!activeJob.getAsBoolean()||!eligible(c,hash)||notices.handled(id))throw new IllegalStateException();
                return relay.verifyWake(c,kind,id,hash,until,deadline);
            });
            try{decoded=check.get(budget,TimeUnit.MILLISECONDS);}
            catch(java.util.concurrent.ExecutionException|java.util.concurrent.TimeoutException failed){
                String reason=PushRelay.error(failed);
                wake=reason;
                return failed.getCause() instanceof java.io.IOException&&PushWakeRetry.transientError(reason)&&
                    deadline-SystemClock.elapsedRealtime()>=800;
            }
            finally{if(!check.isDone())check.cancel(true);}
        }
        FutureTask<Void> notify=new FutureTask<>(()->{
            if(!activeJob.getAsBoolean()||!eligible(c,hash)){wake="ignored";return null;}
            if(cancel){
                wake="cancel";notices.cancel(hash,id);
                if(matchesOpen(hash,id)&&"call".equals(pendingOpen.optString("kind")))finishOpen("cancel","remote");
                Main active=host.get();
                if(active!=null)active.pushEvent(event("pushCancel","id",id,"grantHash",hash));
                return null;
            }
            if(SystemClock.elapsedRealtime()>=stop||System.currentTimeMillis()>=until){wake="expired";return null;}
            Main current=host.get();
            boolean message="message".equals(kind);
            if(message&&current!=null)current.pushEvent(event("pushReady"));
            if(history&&!id.equals(decoded.optString("alert",""))){wake="history";return null;}
            if(message&&current!=null&&current.interactive()&&!locked()){wake="foreground";return null;}
            notices.show(c,kind,id,hash,until,decoded);
            wake="handled";return null;
        });
        ui.post(notify);
        try{notify.get(2,TimeUnit.SECONDS);}
        finally{if(!notify.isDone())notify.cancel(false);}
        return false;
    }
}
