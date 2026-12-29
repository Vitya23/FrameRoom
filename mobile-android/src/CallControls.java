package app.frameroom.companion;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.lang.ref.WeakReference;
import java.util.UUID;
import java.util.function.BiConsumer;

/** Commands are capabilities for one displayed state, not a reusable intent to
 * change the microphone. Nothing in the notification identifies a participant. */
public final class CallControls {
    private static final int ID=9105;
    private static final String CHANNEL="conversation-controls";
    private static WeakReference<CallControls> owner=new WeakReference<>(null);
    private final Main host;
    private final NotificationManager notices;
    private final BiConsumer<String,String> command;
    private boolean active,mic;
    private String token="",handle="",pending="";

    CallControls(Main host,BiConsumer<String,String> command){
        this.host=host;this.command=command;
        notices=host.getSystemService(NotificationManager.class);
        // An old process cannot own a call after a cold launch.
        if(owner.get()==null)cancel();
    }
    private void cancel(){
        if(notices!=null)try{notices.cancel(ID);}catch(RuntimeException unavailable){}
    }
    void active(boolean value){
        if(!value)reset();
        else active=true;
    }
    void reset(){
        active=false;token=handle=pending="";
        if(owner.get()==this){owner.clear();cancel();}
    }
    private boolean unlocked(){
        KeyguardManager lock=host.getSystemService(KeyguardManager.class);
        return lock!=null&&!lock.isKeyguardLocked()&&!lock.isDeviceLocked();
    }
    private boolean matches(Intent in){
        return active&&owner.get()==this&&!handle.isEmpty()&&in!=null&&handle.equals(in.getIdentifier());
    }
    public static final class Action extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent in){
            CallControls bar=owner.get();
            if(bar==null||!bar.matches(in)||!bar.unlocked())return;
            String action=in.getAction();
            if("mute".equals(action)&&bar.mic)bar.command.accept(bar.token,action);
        }
    }
    void tapped(Intent in){
        if(!matches(in))return;
        String action=in.getAction();
        if("return".equals(action)||"leave".equals(action)||"unmute".equals(action)&&!mic){
            pending=action;focused();
        }
    }
    void focused(){
        if(pending.isEmpty()||!active||owner.get()!=this||!host.interactive()||!unlocked())return;
        String action=pending;pending="";
        command.accept(token,action);
    }
    private PendingIntent intent(String action,boolean foreground){
        Intent in=new Intent(host,foreground?Main.class:Action.class).setIdentifier(handle).setAction(action);
        if(!foreground)return PendingIntent.getBroadcast(host,0,in,PendingIntent.FLAG_IMMUTABLE);
        in.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(host,0,in,PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification.Action button(String title,String action,boolean foreground){
        Notification.Action.Builder item=new Notification.Action.Builder(R.drawable.notice,title,intent(action,foreground));
        if(android.os.Build.VERSION.SDK_INT>=31)item.setAuthenticationRequired(true);
        return item.build();
    }
    void update(String key,boolean enabled){
        if(key.isEmpty()){reset();return;}
        if(!active||notices==null||!key.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))return;
        if(token.equals(key)&&mic==enabled)return;
        token=key;mic=enabled;handle=UUID.randomUUID().toString();pending="";
        owner=new WeakReference<>(this);
        try{
            if(!notices.areNotificationsEnabled())return;
            NotificationChannel channel=new NotificationChannel(CHANNEL,"Текущий разговор",NotificationManager.IMPORTANCE_LOW);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            notices.createNotificationChannel(channel);
            Notification bar=new Notification.Builder(host,CHANNEL)
                .setSmallIcon(R.drawable.notice).setContentTitle("FrameRoom · Разговор")
                .setContentText(mic?"Микрофон включён":"Микрофон выключен")
                .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setLocalOnly(true).setOnlyAlertOnce(true).setOngoing(true)
                .setContentIntent(intent("return",true))
                .addAction(button("Вернуться","return",true))
                .addAction(mic?button("Выключить микрофон","mute",false):button("К микрофону","unmute",true))
                .addAction(button("Выйти","leave",true)).build();
            notices.notify(ID,bar);
        }catch(RuntimeException unavailable){cancel();}
    }
}
