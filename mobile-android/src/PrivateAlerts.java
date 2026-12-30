package app.frameroom.companion;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import java.lang.ref.WeakReference;
import java.util.function.Consumer;
import java.util.LinkedHashMap;
import java.util.Iterator;
import org.json.JSONObject;

/** Local notifications for the current connected profile. All entry points run on the main looper. */
final class PrivateAlerts implements PushPort.Ring {
    static final int REQUEST=89;
    private static final int MESSAGE=9101, CALL=9102, CHANNEL=9103, TEST=9104, SHARE=9105;
    private static final String MESSAGES="private-messages", CALLS="personal-calls", CHANNELS="live-channels";
    private static final String OPEN="app.frameroom.companion.OPEN_NOTICE";
    private static WeakReference<PrivateAlerts> owner=new WeakReference<>(null);
    private final Main host;
    private final NotificationManager manager;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final Runnable expire=this::end;
    private Consumer<Boolean> permission;
    private String token="",caller="",portrait="",selection="",selectedKind="",shareToken="";
    private long deadline;
    private static final class Conversation {
        final int id;
        final boolean channel;
        final NoticeStyle style=new NoticeStyle();
        String handle="";
        boolean active,reply;
        long until;
        Conversation(int id,boolean channel){this.id=id;this.channel=channel;}
    }
    private final NoticeStyle sample=new NoticeStyle();
    private final LinkedHashMap<String,Conversation> cards=new LinkedHashMap<>(16,.75f,true);
    private static final int FIRST=9400,COUNT=16;
    private Conversation slot(String key,boolean channel){
        Conversation c=cards.get(key);
        if(c!=null)return c.channel==channel?c:null;
        if(cards.size()>=COUNT){
            Conversation retired=cards.remove(cards.keySet().iterator().next());
            manager.cancel(retired.id);retired.style.clear(host);
        }
        boolean[] used=new boolean[COUNT];
        for(Conversation current:cards.values())used[current.id-FIRST]=true;
        int i=0;while(used[i])i++;
        c=new Conversation(FIRST+i,channel);cards.put(key,c);return c;
    }
    private void clearCards(boolean channelsOnly){
        Iterator<Conversation> it=cards.values().iterator();
        while(it.hasNext()){
            Conversation c=it.next();
            if(channelsOnly&&!c.channel)continue;
            if(manager!=null)manager.cancel(c.id);
            c.style.clear(host);it.remove();
        }
    }
    void retire(String handle,boolean latest){
        Iterator<Conversation> it=cards.values().iterator();
        while(it.hasNext()){
            Conversation c=it.next();
            if(!c.handle.equals(handle))continue;
            if(latest){it.remove();if(manager!=null)manager.cancel(c.id);c.style.clear(host);}
            else c.style.keepLatest(host,manager,c.id);
            return;
        }
    }
    boolean claimAction(String handle,String verb){
        for(Conversation c:cards.values())if(c.handle.equals(handle)){
            if(!c.active||"reply".equals(verb)&&!c.reply||locked()||SystemClock.elapsedRealtime()>=c.until||
                !channelAvailable(c.channel?CHANNELS:MESSAGES))return false;
            c.active=false;c.style.clear(host);return true;
        }
        return false;
    }
    private boolean answering;
    private AnswerGate gate=new AnswerGate();
    @Override public AnswerGate gate(){return gate;}
    private WeakReference<IncomingCall> screen=new WeakReference<>(null);

    PrivateAlerts(Main host){
        this.host=host;
        manager=host.getSystemService(NotificationManager.class);
    }
    private boolean granted(){
        return Build.VERSION.SDK_INT<33||host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED;
    }
    private boolean available(){
        return manager!=null&&granted()&&manager.areNotificationsEnabled();
    }
    boolean fullScreen(){
        try{return manager!=null&&(Build.VERSION.SDK_INT<34||manager.canUseFullScreenIntent());}
        catch(RuntimeException denied){return false;}
    }
    boolean notifications(){return available();}
    boolean directEnabled(){return channelAvailable(MESSAGES);}
    boolean channelsEnabled(){return channelAvailable(CHANNELS);}
    boolean callPriority(){
        NotificationChannel c=manager==null?null:manager.getNotificationChannel(CALLS);
        return c==null||c.getImportance()>=NotificationManager.IMPORTANCE_HIGH;
    }
    boolean xiaomi(){
        return "xiaomi".equalsIgnoreCase(Build.MANUFACTURER)||"redmi".equalsIgnoreCase(Build.BRAND)
            ||"poco".equalsIgnoreCase(Build.BRAND)||"xiaomi".equalsIgnoreCase(Build.BRAND);
    }
    void settings(String page){
        if(!host.interactive())return;
        String pkg=host.getPackageName();
        Uri app=Uri.parse("package:"+pkg);
        Intent intent;
        switch(page){
            case "full":
                if(Build.VERSION.SDK_INT<34)return;
                intent=new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,app);break;
            case "device":intent=new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,app);break;
            case "notifications":intent=new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,pkg);break;
            case "calls":case "messages":case "channels":
                if(manager==null)return;
                String id="calls".equals(page)?CALLS:"messages".equals(page)?MESSAGES:CHANNELS;
                try{ensureChannel(id);}catch(RuntimeException denied){return;}
                intent=new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE,pkg).putExtra(Settings.EXTRA_CHANNEL_ID,id);break;
            default:return;
        }
        try{host.startActivity(intent);}
        catch(RuntimeException unavailable){
            android.widget.Toast.makeText(host,"Откройте специальные разрешения FrameRoom в настройках Android.",android.widget.Toast.LENGTH_LONG).show();
        }
    }
    void request(Consumer<Boolean> reply){
        if(permission!=null||!host.interactive()){reply.accept(false);return;}
        if(granted()){reply.accept(available());return;}
        permission=reply;
        try{host.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},REQUEST);}
        catch(RuntimeException unavailable){permission=null;reply.accept(false);}
    }
    boolean prompting(){return permission!=null;}
    void result(){
        Consumer<Boolean> reply=permission;
        permission=null;
        if(reply!=null)reply.accept(available());
    }
    static String clean(String raw,int max){
        String text=raw.substring(0,Math.min(raw.length(),max*2))
            .replaceAll("[\\p{Cc}\\p{Z}\\u061c\\u200b\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]+"," ").trim();
        return text.substring(0,text.offsetByCodePoints(0,Math.min(max,text.codePointCount(0,text.length()))));
    }
    private boolean locked(){
        KeyguardManager keys=host.getSystemService(KeyguardManager.class);
        return keys==null||keys.isKeyguardLocked();
    }
    void reset(){permission=null;clear();}
    private boolean channelAvailable(String id){
        if(!available())return false;
        NotificationChannel channel=manager.getNotificationChannel(id);
        return channel==null||channel.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    String status(){
        return "dm="+channelAvailable(MESSAGES)+" channels="+channelAvailable(CHANNELS)
            +" calls="+channelAvailable(CALLS)+" full="+fullScreen();
    }
    // A foreground button tests the real message channel without a peer.
    // It never fabricates an incoming call or uses a full-screen intent.
    boolean test(){
        if(!host.interactive()||!channelAvailable(MESSAGES))return false;
        try{
            NotificationChannel channel=new NotificationChannel(MESSAGES,"Личные сообщения",NotificationManager.IMPORTANCE_DEFAULT);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
            String line="Системные уведомления работают";
            Notification.Builder check=base(MESSAGES,"FrameRoom",line).setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setLocalOnly(true).setTimeoutAfter(20000)
                .setContentIntent(PendingIntent.getActivity(host,TEST,appIntent(),PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true);
            sample.clear(host);
            sample.post(host,manager,TEST,check,"FrameRoom","",line,"","",!locked());
            return true;
        }catch(RuntimeException unavailable){return false;}
    }
    private void clearChannel(){
        clearCards(true);
        if("channel".equals(selectedKind))selection=selectedKind="";
        if(manager!=null)manager.cancel(CHANNEL);
    }
    private void clear(){
        selection=selectedKind=shareToken="";clearCards(false);sample.clear(host);
        clearChannel();
        if(manager!=null){manager.cancel(MESSAGE);manager.cancel(TEST);manager.cancel(SHARE);}
        end();
    }
    void tapped(Intent intent){
        if(!OPEN.equals(intent.getAction()))return;
        String id=intent.getIdentifier();
        if(id==null||id.isEmpty())return;
        if(id.equals(shareToken))selectedKind="share";
        else{
            Conversation found=null;
            for(Conversation c:cards.values())if(id.equals(c.handle)){found=c;break;}
            if(found==null)return;
            selectedKind=found.channel?"channel":"message";
        }
        selection=id;
    }
    private void end(){
        handler.removeCallbacks(expire);
        token=caller=portrait="";deadline=0;answering=false;gate=new AnswerGate();
        if(owner.get()==this)owner.clear();
        if(manager!=null)manager.cancel(CALL);
        IncomingCall page=screen.get();screen.clear();
        if(page!=null)page.finish();
    }
    void foreground(){
        shareToken="";clearCards(false);
        if(manager!=null){manager.cancel(MESSAGE);manager.cancel(CHANNEL);manager.cancel(SHARE);}
        if(!answering)end();
        focused();
    }
    void focused(){
        if(!host.interactive()||locked())return;
        if(!selection.isEmpty()){
            if(!answering)host.openNotice(selection,selectedKind);
            selection=selectedKind="";
        }
        if(!answering)return;
        if(SystemClock.elapsedRealtime()<deadline)host.callAction(token,"answer");
        end();
    }
    static PrivateAlerts active(String key){
        PrivateAlerts live=owner.get();
        if(live==null||live.answering||live.token.isEmpty()||!live.token.equals(key))return null;
        if(SystemClock.elapsedRealtime()>=live.deadline){live.end();return null;}
        return live;
    }
    @Override public String portrait(){return locked()?"":portrait;}
    @Override public String display(IncomingCall page){
        screen=new WeakReference<>(page);
        return caller.isEmpty()?"FrameRoom":caller;
    }
    @Override public void decline(){
        host.callAction(token,"decline");
        end();
    }
    @Override public void answer(IncomingCall page){
        if(locked())return;
        answering=true;
        if(manager!=null)manager.cancel(CALL);
        try{page.startActivity(appIntent());page.finish();}
        catch(RuntimeException unavailable){answering=false;}
    }
    private Intent appIntent(){
        return new Intent(host,Main.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
    }
    // Only unexported components can resolve these actions. The random handle
    // is local to this ring and unrelated to any profile or network session.
    private PendingIntent action(String verb){
        boolean dismiss="decline".equals(verb);
        Intent intent=new Intent(host,dismiss?IncomingCall.Dismiss.class:IncomingCall.class)
            .setAction(verb).setIdentifier(token);
        if(dismiss)return PendingIntent.getBroadcast(host,0,intent,PendingIntent.FLAG_IMMUTABLE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(host,0,intent,PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification.Builder base(String channel,String title,String text){
        return new Notification.Builder(host,channel).setContentTitle(title).setContentText(text)
            .setSmallIcon(R.drawable.notice).setOnlyAlertOnce(true);
    }
    private void ensureChannel(String id){
        boolean call=CALLS.equals(id);
        NotificationChannel channel=new NotificationChannel(id,call?"Личные звонки":CHANNELS.equals(id)?"Каналы при прямой связи":"Личные сообщения",
            call?NotificationManager.IMPORTANCE_HIGH:NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }
    void show(JSONObject data,boolean background){
        String kind=data.optString("kind",""),key=data.optString("token","");
        if("endCall".equals(kind)){if(key.equals(token))end();return;}
        if("clear".equals(kind)){clear();return;}
        if("clearShare".equals(kind)){shareToken="";if(manager!=null)manager.cancel(SHARE);return;}
        if("clearChannel".equals(kind)){clearChannel();return;}
        boolean call="call".equals(kind),channelPost="channel".equals(kind),share="share".equals(kind);
        if(!background||(!call&&!channelPost&&!share&&!"message".equals(kind))||!available())return;
        if(!key.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))return;
        int remaining=Math.min(32000,data.optInt("remaining",0));
        if(call&&(remaining<=0||key.equals(token)))return;
        try{
            String id=call?CALLS:channelPost?CHANNELS:MESSAGES;
            ensureChannel(id);
            if(manager.getNotificationChannel(id).getImportance()==NotificationManager.IMPORTANCE_NONE)return;
            if(!call&&!share)id=NoticeStyle.channel(host,manager,id,data.optInt("tone",0));
            String generic=call?"Входящий звонок":channelPost?"Новое сообщение в канале":share?"Показ экрана":"Новое личное сообщение";
            boolean secured=!call&&locked();
            String mode=channelPost||share?"hidden":data.optString("lock","hidden");
            boolean allowText="text".equals(mode);
            boolean allowSender=allowText||"sender".equals(mode);
            String name=secured&&!allowSender?"":clean(data.optString("name",""),64);
            String text=call||name.isEmpty()||(secured&&!allowText)?"":clean(data.optString("text",""),160);
            String title=name.isEmpty()?"FrameRoom":name;
            String avatar=name.isEmpty()||locked()?"":data.optString("avatar","");
            if(call){
                end();portrait=avatar;
                token=key;caller=name;deadline=SystemClock.elapsedRealtime()+remaining;
                owner=new WeakReference<>(this);handler.postDelayed(expire,remaining);
                IncomingNotice.post(host,manager,CALL,id,title,remaining,action("ring"),action("decline"),action("answer"),portrait);
                host.directCallShown(data.optString("pushId",""));
            }else{
                String group=channelPost&&!name.isEmpty()?clean(data.optString("conversation",""),64):"";
                if(channelPost&&!name.isEmpty()&&group.isEmpty())group="Канал";
                String line=text.isEmpty()?generic:text;
                Notification.Builder note=base(id,group.isEmpty()?title:group,group.isEmpty()?line:name+" · "+line)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setPublicVersion(base(id,"FrameRoom",generic).build()).setCategory(Notification.CATEGORY_MESSAGE);
                // The opaque handle is checked in memory and only valid for the current page.
                Intent open=appIntent().setAction(OPEN).setIdentifier(key);
                note.setContentIntent(PendingIntent.getActivity(host,0,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_ONE_SHOT))
                    .setAutoCancel(true);
                if(share){
                    shareToken=key;
                    if(!text.isEmpty())note.setStyle(new Notification.BigTextStyle().bigText(text));
                    manager.notify(SHARE,note.build());
                }else{
                    String slot=data.optString("slot",key);
                    if(!slot.matches("[0-9a-f-]{36}"))return;
                    Conversation c=slot(slot,channelPost);
                    if(c==null)return;
                    c.handle=key;c.until=SystemClock.elapsedRealtime()+900000;
                    c.active=!name.isEmpty()&&data.optBoolean("actions",false);
                    c.reply=c.active&&data.optBoolean("reply",false);
                    if(c.active)QuickReply.add(host,note,key,false,c.reply);
                    note.setLocalOnly(true).setTimeoutAfter(900000);
                    c.style.post(host,manager,c.id,note,name,group,line,avatar,data.optString("thumb",""),!name.isEmpty()&&!secured);
                }
            }
        }catch(RuntimeException unavailable){
            if(call)end();
        }
    }
}
