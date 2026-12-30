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
    private final ArrayDeque<String> lines=new ArrayDeque<>();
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
    void clear(){lines.clear();last=0;}
    void keepLatest(Context app,NotificationManager manager,int id){
        if(lines.size()<2||manager==null)return;
        String lastLine=lines.getLast();lines.clear();lines.add(lastLine);
        try{
            for(android.service.notification.StatusBarNotification item:manager.getActiveNotifications()){
                if(item.getId()!=id||item.getTag()!=null)continue;
                Notification current=item.getNotification();
                Notification.Builder updated=Notification.Builder.recoverBuilder(app,current)
                    .setStyle(new Notification.BigTextStyle().bigText(lastLine)).setNumber(1).setOnlyAlertOnce(true);
                manager.notify(id,updated.build());
                break;
            }
        }catch(RuntimeException ignored){/* Retain the current card if the OS prevents updating it. */}
    }
    void render(Notification.Builder note,String title,String line,String avatar,String thumb,boolean visible){
        long now=android.os.SystemClock.elapsedRealtime();
        if(!visible||now-last>900000)clear();
        if(!visible)return;
        // Coalesce a burst, but a later distinct message may alert again.
        note.setOnlyAlertOnce(last>0&&now-last<1500);
        last=now;
        if(lines.size()==4)lines.removeFirst();
        lines.addLast(line);
        Bitmap face=bitmap(avatar),photo=bitmap(thumb);
        if(face!=null||photo!=null)note.setLargeIcon(photo!=null?photo:face);
        if(lines.size()>1){
            Notification.InboxStyle style=new Notification.InboxStyle().setBigContentTitle(title);
            for(String value:lines)style.addLine(value);
            note.setNumber(lines.size()).setStyle(style);
        }else if(photo!=null){
            Notification.BigPictureStyle style=new Notification.BigPictureStyle().bigPicture(photo).setSummaryText(line);
            if(face!=null)style.bigLargeIcon(face);
            note.setStyle(style);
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
