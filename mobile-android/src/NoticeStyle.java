package app.frameroom.companion;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Person;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.net.Uri;
import java.util.ArrayDeque;
import java.util.Base64;

/** Local thumbnails and short, memory-only history. No external URI, file
 * access, contact permission or original media is needed to draw a card. */
final class NoticeStyle {
    private static final class Line {
        final String text;
        final long time=System.currentTimeMillis();
        final Person author;
        Line(String text,Person author){this.text=text;this.author=author;}
    }
    private final ArrayDeque<Line> lines=new ArrayDeque<>();
    private final NoticeShortcut shortcut=new NoticeShortcut();
    private String group="";
    private long last;
    static Bitmap bitmap(String data){
        final String prefix="data:image/webp;base64,";
        if(data==null||data.length()>4200||!data.startsWith(prefix))return null;
        try{
            byte[] bytes=Base64.getDecoder().decode(data.substring(prefix.length()));
            BitmapFactory.Options options=new BitmapFactory.Options();
            options.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
            if(!"image/webp".equals(options.outMimeType)||options.outWidth<1||options.outWidth>96||
                options.outHeight<1||options.outHeight>96)return null;
            return BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        }catch(RuntimeException invalid){return null;}
    }
    static void caller(Notification.Builder note,Person.Builder person,String avatar){
        Bitmap face=bitmap(avatar);
        if(face==null)return;
        note.setLargeIcon(face);
        if(person!=null)person.setIcon(Icon.createWithBitmap(face));
    }
    void clear(Context app){
        lines.clear();last=0;group="";
        shortcut.forget(app);
    }
    private void messages(Notification.Builder note){
        Notification.MessagingStyle conversation=new Notification.MessagingStyle(
            new Person.Builder().setName("Вы").setKey("self").build());
        conversation.setGroupConversation(!group.isEmpty());
        if(!group.isEmpty())conversation.setConversationTitle(group);
        for(Line line:lines)conversation.addMessage(line.text,line.time,line.author);
        note.setNumber(lines.size()).setStyle(conversation);
    }
    void keepLatest(Context app,NotificationManager manager,int id){
        if(lines.size()<2||manager==null)return;
        Line latest=lines.getLast();lines.clear();lines.add(latest);
        try{
            for(android.service.notification.StatusBarNotification item:manager.getActiveNotifications()){
                if(item.getId()!=id||item.getTag()!=null)continue;
                Notification current=item.getNotification();
                Notification.Builder updated=Notification.Builder.recoverBuilder(app,current).setOnlyAlertOnce(true);
                messages(updated);
                manager.notify(id,updated.build());
                break;
            }
        }catch(RuntimeException ignored){/* Retain the current card if the OS prevents updating it. */}
    }
    void post(Context app,NotificationManager manager,int id,Notification.Builder note,
              String sender,String conversation,String line,String avatar,String thumb,boolean visible){
        long now=android.os.SystemClock.elapsedRealtime();
        note.setColor(0xff9d91ff).setAllowSystemGeneratedContextualActions(false);
        if(!visible||now-last>900000||!group.equals(conversation))clear(app);
        if(!visible){
            // Keep the caller's redacted text and public version. Never put
            // a private Person, image, channel name or history in this card.
            manager.notify(id,note.build());
            return;
        }
        group=conversation;
        note.setOnlyAlertOnce(last>0&&now-last<1500);
        last=now;
        if(lines.size()==4)lines.removeFirst();
        // A single locally available photo can still be expanded. No URI
        // grants or notification content provider are needed for a preview.
        Bitmap photo=lines.isEmpty()?bitmap(thumb):null;
        String title=group.isEmpty()?sender:group;
        boolean posted=false;
        try{
            String shortcutId=photo==null?shortcut.begin(app,title):null;
            Bitmap face=NoticePortrait.make(app,bitmap(avatar),shortcutId!=null);
            Person.Builder person=new Person.Builder().setName(sender);
            if(face!=null)person.setIcon(Icon.createWithBitmap(face));
            lines.addLast(new Line(line,person.build()));
            if(shortcutId!=null)note.setShortcutId(shortcutId);
            else if(face!=null)note.setLargeIcon(face);
            if(photo!=null){
                note.setNumber(1).setStyle(new Notification.BigPictureStyle().bigPicture(photo)
                    .setSummaryText(group.isEmpty()?line:sender+" · "+line));
            }else messages(note);
            try{
                manager.notify(id,note.build());
            }catch(IllegalArgumentException unsupported){
                if(shortcutId==null)throw unsupported;
                // Some vendor launchers reject a valid shortcut. Deliver the
                // same notification and actions without binding a shortcut.
                note.setShortcutId(null);
                if(face!=null)note.setLargeIcon(face);
                manager.notify(id,note.build());
            }
            posted=true;
        }finally{
            shortcut.finish();
            if(!posted)clear(app);
        }
    }
    // Android owns sound and DND policy. Never bypass a disabled or silenced
    // parent channel. The three child channels use only packaged UI cues.
    static String channel(Context app,NotificationManager manager,String base,int tone){
        if(tone<1||tone>3)return base;
        NotificationChannel parent=manager.getNotificationChannel(base);
        if(parent==null||parent.getImportance()<NotificationManager.IMPORTANCE_DEFAULT||parent.getSound()==null)return base;
        String id=base+".cue"+tone;
        try{
            if(manager.getNotificationChannel(id)==null){
                String label=new String[]{"Мягкий","Стекло","Капля"}[tone-1];
                NotificationChannel c=new NotificationChannel(id,parent.getName()+" · "+label,parent.getImportance());
                c.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
                c.setSound(Uri.parse("android.resource://"+app.getPackageName()+"/raw/fr_cue"+tone),
                    new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
                manager.createNotificationChannel(c);
            }
            return id;
        }catch(RuntimeException unavailable){return base;}
    }
}
