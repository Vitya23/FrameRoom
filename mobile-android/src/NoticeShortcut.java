package app.frameroom.companion;

import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.os.Build;
import java.util.Collections;
import java.util.UUID;

/** On Android 11+ System UI needs a valid long-lived shortcut at notify().
 * Only the visible label and an independent, local random ID go to the OS.
 * No profile ID, avatar, message, reply capability or navigation token. */
final class NoticeShortcut {
    private String id;
    private ShortcutManager publishing;
    String begin(Context app,String label){
        if(Build.VERSION.SDK_INT<30)return null;
        try{
            ShortcutManager manager=app.getSystemService(ShortcutManager.class);
            if(manager==null)return null;
            if(id==null)id="fr.chat."+UUID.randomUUID();
            // The notification's existing immutable content intent opens the
            // verified chat. A launcher must not acquire that capability.
            ShortcutInfo info=new ShortcutInfo.Builder(app,id)
                .setShortLabel(label).setLongLived(true)
                .setPerson(new Person.Builder().setName(label).setKey(id).build())
                .setIntent(new Intent(app,Main.class).setAction(Intent.ACTION_MAIN))
                .build();
            publishing=manager;
            manager.pushDynamicShortcut(info);
            return id;
        }catch(RuntimeException restricted){return null;}
    }
    void finish(){
        if(publishing==null)return;
        // Android caches the association synchronously when accepting a
        // notification. Don't leave a list of private chats on the launcher.
        try{publishing.removeDynamicShortcuts(Collections.singletonList(id));}
        catch(RuntimeException ignored){}
        publishing=null;
    }
    void forget(Context app){
        if(id==null||Build.VERSION.SDK_INT<30)return;
        try{
            ShortcutManager manager=app.getSystemService(ShortcutManager.class);
            if(manager!=null)manager.removeLongLivedShortcuts(Collections.singletonList(id));
        }catch(RuntimeException ignored){}
        id=null;
    }
}
