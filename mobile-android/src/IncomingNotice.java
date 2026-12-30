package app.frameroom.companion;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.os.Build;

/** Same presentation for a live friend connection and a verified Firebase wake. */
final class IncomingNotice {
    private IncomingNotice(){}
    private static Notification.Builder make(Context app,String channel,String title,long remaining,
            PendingIntent open,PendingIntent decline,PendingIntent accept,boolean styled,String avatar){
        Notification.Builder note=new Notification.Builder(app,channel)
            .setSmallIcon(R.drawable.notice).setContentTitle(title).setContentText("Входящий звонок")
            .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open).setLocalOnly(true).setOngoing(true).setOnlyAlertOnce(true)
            .setTimeoutAfter(remaining);
        if(styled&&Build.VERSION.SDK_INT>=31){
            Person.Builder contact=new Person.Builder().setName(title).setImportant(true);
            NoticeStyle.caller(note,contact,avatar);
            Person person=contact.build();
            return note.setStyle(Notification.CallStyle.forIncomingCall(person,decline,accept));
        }
        NoticeStyle.caller(note,null,avatar);
        return note.addAction(new Notification.Action.Builder(R.drawable.notice,"Отклонить",decline).build())
            .addAction(new Notification.Action.Builder(R.drawable.notice,"Принять",accept).build());
    }
    static void post(Context app,NotificationManager manager,int id,String channel,String title,long remaining,
            PendingIntent open,PendingIntent decline,PendingIntent accept,String avatar){
        // The title has already passed the caller-name and PIN policy. Even
        // the lock-screen version needs working buttons with the same gates.
        Notification banner=make(app,channel,title,remaining,open,decline,accept,false,"").build();
        try{
            // Android decides whether to launch the UI. On Android 14+ the
            // system downgrades a denied full-screen request to expanded HUN.
            Notification.Builder note=make(app,channel,title,remaining,open,decline,accept,true,avatar)
                .setPublicVersion(banner).setFullScreenIntent(open,true);
            manager.notify(id,note.build());
        }catch(RuntimeException unsupported){
            // Some implementations reject the style or full-screen request.
            // Keep the same channel, expiration and private action handles.
            manager.notify(id,make(app,channel,title,remaining,open,decline,accept,false,avatar)
                .setPublicVersion(banner).build());
        }
    }
}
