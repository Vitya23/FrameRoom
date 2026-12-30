package app.frameroom.companion;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.view.WindowManager;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

/** Only a one-use, unguessable notification handle crosses the system boundary.
 * The reply itself stays in memory until the unlocked profile saves it. */
public final class QuickReply extends BroadcastReceiver {
    private static final String ACTION="app.frameroom.companion.QUICK_REPLY";
    private static final String INPUT="fr.reply", SLOT="fr.reply.slot";
    private static final Handler ui=new Handler(Looper.getMainLooper());
    private static WeakReference<Main> page=new WeakReference<>(null);
    private static Job pending;

    static boolean unlocked(Context context){
        KeyguardManager guard=context.getSystemService(KeyguardManager.class);
        return guard!=null&&!guard.isKeyguardLocked()&&!guard.isDeviceLocked();
    }
    static void add(Context context,Notification.Builder note,String handle,boolean push,boolean reply){
        boolean cold=push&&page.get()==null;
        Bundle extras=new Bundle();extras.putString(SLOT,handle);
        note.addExtras(extras);
        if(reply)addAction(context,note,handle,cold,"reply","Ответить");
        addAction(context,note,handle,cold,"read","Прочитано");
        addAction(context,note,handle,cold,"snooze","Без звука на час");
    }
    private static void addAction(Context context,Notification.Builder note,String handle,boolean cold,String verb,String label){
        boolean input="reply".equals(verb);
        Intent intent=new Intent(context,cold?Open.class:QuickReply.class)
            .setPackage(context.getPackageName()).setAction(ACTION+"."+verb).setIdentifier(handle);
        int flags=PendingIntent.FLAG_ONE_SHOT;
        if(!input)flags|=PendingIntent.FLAG_IMMUTABLE;
        else if(Build.VERSION.SDK_INT>=31)flags|=PendingIntent.FLAG_MUTABLE;
        PendingIntent submit=cold?PendingIntent.getActivity(context,0,intent,flags):
            PendingIntent.getBroadcast(context,0,intent,flags);
        Notification.Action.Builder action=new Notification.Action.Builder(
            android.graphics.drawable.Icon.createWithResource(context,R.drawable.notice),label,submit).setAllowGeneratedReplies(false);
        if(input)action.addRemoteInput(new RemoteInput.Builder(INPUT).setLabel("Написать ответ…").build())
            .setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY);
        if(Build.VERSION.SDK_INT>=31)action.setAuthenticationRequired(true);
        note.addAction(action.build());
    }
    static void ready(Main host){
        page=new WeakReference<>(host);
        if(pending!=null&&pending.owner==null)pending.dispatch(host);
    }
    static void detach(Main host){
        if(page.get()==host)page.clear();
        if(pending!=null&&pending.owner==host)pending.finish(false);
    }
    static void result(Main host,JSONObject msg){
        if(pending!=null&&pending.owner==host&&pending.handle.equals(msg.optString("token")))
            pending.finish(Boolean.TRUE.equals(msg.opt("ok")));
    }
    static String clean(CharSequence input){
        if(input==null||input.length()>500)return "";
        String text=input.toString().trim();
        for(int i=0;i<text.length();i++){
            char c=text.charAt(i);
            if(Character.isISOControl(c)||Character.isLowSurrogate(c))return "";
            if(Character.isHighSurrogate(c)&&(++i>=text.length()||!Character.isLowSurrogate(text.charAt(i))))return "";
        }
        return text;
    }
    private static void feedback(Context app,String handle,String verb,boolean ok){
        try{
            NotificationManager manager=app.getSystemService(NotificationManager.class);
            // An older completion cannot overwrite a newer sender's notification.
            for(StatusBarNotification item:manager.getActiveNotifications()){
                Notification old=item.getNotification();
                if(old.extras==null||!handle.equals(old.extras.getString(SLOT)))continue;
                if(ok&&!"reply".equals(verb)){manager.cancel(item.getTag(),item.getId());return;}
                Notification.Builder update=new Notification.Builder(app,old.getChannelId())
                    .setSmallIcon(R.drawable.notice).setLocalOnly(true).setOnlyAlertOnce(true)
                    .setContentTitle("FrameRoom").setContentText(ok?"Ответ принят к отправке":"Откройте чат для проверки")
                    .setVisibility(Notification.VISIBILITY_PRIVATE).setTimeoutAfter(ok?4500:30000)
                    .setContentIntent(old.contentIntent).setAutoCancel(true);
                manager.notify(item.getTag(),item.getId(),update.build());
                return;
            }
        }catch(RuntimeException denied){ /* The user may have disabled notifications. */ }
    }
    private static final class Job {
        final Context app;
        final String handle,verb;
        final JSONObject ref;
        final long end;
        String text;
        Main owner;
        Runnable done;
        final Runnable timeout=()->finish(false);
        Job(Context app,String handle,String verb,String text,JSONObject ref,Runnable done,long duration){
            this.verb=verb;
            this.app=app;this.handle=handle;this.text=text;this.ref=ref;this.done=done;
            end=SystemClock.elapsedRealtime()+duration;
        }
        void dispatch(Main host){
            if(pending!=this||owner!=null)return;
            owner=host;
            try{
                long left=end-SystemClock.elapsedRealtime();
                if(left>0&&unlocked(app)&&host.allowQuickReply()&&host.pushEvent(
                    ref.put("type","quickReply").put("action",verb).put("token",handle).put("text",text)
                       .put("until",System.currentTimeMillis()+left)))return;
            }catch(Exception ignored){}finally{text=null;ref.remove("text");}
            finish(false);
        }
        void finish(boolean ok){
            if(pending!=this)return;
            ui.removeCallbacks(timeout);pending=null;text=null;owner=null;
            try{feedback(app,handle,verb,ok);}finally{done.run();}
        }
    }
    private static void receive(Context context,Intent intent,Activity origin,Runnable done){
        Context app=context.getApplicationContext();
        String handle=intent==null?null:intent.getIdentifier();
        Job job=null;
        try{
            String action=intent==null?null:intent.getAction();
            if(action==null||!action.startsWith(ACTION+"."))return;
            String verb=action.substring(ACTION.length()+1);
            if(handle==null||!verb.matches("reply|read|snooze")||
                !handle.matches("[0-9a-f]{64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))return;
            if(pending!=null&&pending.handle.equals(handle))return;
            boolean reply="reply".equals(verb);
            Bundle input=reply?RemoteInput.getResultsFromIntent(intent):null;
            String text=reply?clean(input==null?null:input.getCharSequence(INPUT)):"";
            Main current=page.get();
            boolean push=handle.length()==64;
            if(pending!=null||reply&&text.isEmpty()||!unlocked(app)||current==null&&(!push||origin==null)){
                feedback(app,handle,verb,false);return;
            }
            JSONObject ref=null;
            if(push){
                PushPort port=PushPort.get(app);
                if(port!=null)ref=port.claimAction(handle,verb);
            }else if(current.claimAction(handle,verb))ref=new JSONObject();
            if(ref==null){feedback(app,handle,verb,false);return;}
            long duration=current==null?25000:8000;
            job=new Job(app,handle,verb,text,ref,done,duration);
            pending=job;
            ui.postDelayed(job.timeout,duration);
            if(current!=null)job.dispatch(current);
            else origin.startActivity(new Intent(origin,Main.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP));
        }catch(RuntimeException denied){
            if(job!=null)job.finish(false);
        }finally{if(job==null)done.run();}
    }
    @Override public void onReceive(Context c,Intent intent){
        PendingResult result=goAsync();
        receive(c,intent,null,result::finish);
    }
    public static final class Open extends Activity {
        @Override protected void onCreate(Bundle state){
            super.onCreate(state);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            Intent input=getIntent();setIntent(new Intent());
            if(state==null)receive(this,input,this,()->{});
            finish();
        }
    }
}
