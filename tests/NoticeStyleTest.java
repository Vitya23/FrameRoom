package app.frameroom.companion;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.os.Build;
import android.os.SystemClock;
import java.util.List;

/** System UI reads the shortcut while notify() is running. No shortcuts
 * should be published on the launcher when FrameRoom returns. */
public final class NoticeStyleTest {
    static final String ART="data:image/webp;base64,SA==";
    static final ShortcutManager shortcuts=new ShortcutManager();
    static boolean failLink;
    static final Context app=new Context(){
        public <T>T getSystemService(Class<T> type){
            return type==ShortcutManager.class?type.cast(shortcuts):null;
        }
    };
    static final NotificationManager manager=new NotificationManager(){
        @Override public void notify(int id,Notification n){
            if(failLink&&n.shortcut!=null)throw new IllegalArgumentException("Shortcut rejected");
            if(n.shortcut!=null&&!n.quiet){
                ShortcutInfo shortcut=shortcuts.current;
                assert shortcut!=null&&shortcut.keep&&n.shortcut.equals(shortcut.id);
                assert shortcut.id.matches("fr[.]chat[.][a-f0-9-]{36}");
                assert shortcut.tap.target==Main.class&&shortcut.tap.id==null;
                assert Intent.ACTION_MAIN.equals(shortcut.tap.action);
                assert shortcut.label.equals(n.title)&&shortcut.person.icon==null;
                assert shortcut.person.key.equals(shortcut.id);
            }
            super.notify(id,n);
        }
    };
    static Notification send(NoticeStyle card,String who,String group,String text,String art,String thumb,boolean show){
        Notification.Builder builder=new Notification.Builder(app,"messages")
            .setContentTitle(show?(group.isEmpty()?who:group):"FrameRoom")
            .setContentText(show?text:"Новое сообщение");
        card.post(app,manager,1,builder,who,group,text,art,thumb,show);
        assert shortcuts.current==null;
        return manager.active.get(1);
    }
    static Notification.MessagingStyle messages(Notification n){
        assert n.style instanceof Notification.MessagingStyle;
        return (Notification.MessagingStyle)n.style;
    }
    static void conversations(){
        NoticeStyle card=new NoticeStyle();
        Notification first=send(card,"Илья","","Привет",ART,"",true);
        assert first.number==1&&!first.quiet&&first.color==0xff9d91ff;
        assert !messages(first).group&&messages(first).title==null;
        assert messages(first).texts.equals(List.of("Привет"));
        assert "Илья".equals(messages(first).people.get(0).name);
        assert !messages(first).people.get(0).icon.value.logo;
        if(Build.VERSION.SDK_INT>=30){
            assert first.large==null&&first.shortcut!=null;
            assert !messages(first).people.get(0).icon.value.badge;
        }else assert first.shortcut==null&&first.large.badge;
        for(int i=1;i<=5;i++){
            SystemClock.now+=120;
            Notification n=send(card,"Илья","","Строка "+i,ART,"",true);
            assert n.quiet&&java.util.Objects.equals(n.shortcut,first.shortcut);
            assert n.number==Math.min(i+1,4);
        }
        assert messages(manager.active.get(1)).texts.get(0).equals("Строка 2");
        card.keepLatest(app,manager,1);
        Notification last=manager.active.get(1);
        assert last.quiet&&last.number==1&&messages(last).texts.equals(List.of("Строка 5"));
        Notification hidden=send(card,"Илья","","Скрыто",ART,ART,false);
        assert hidden.style==null&&hidden.shortcut==null&&hidden.large==null;
        if(first.shortcut!=null)assert first.shortcut.equals(shortcuts.forgotten);
        String group="Наши · Общий";
        send(card,"Оля · А",group,"Кто здесь?",ART,"",true);
        Notification n=send(card,"Коля",group,"Я",ART,"",true);
        assert messages(n).group&&messages(n).title.equals(group);
        assert messages(n).texts.equals(List.of("Кто здесь?","Я"));
        assert messages(n).people.get(0).name.equals("Оля · А");
        assert messages(n).people.get(1).name.equals("Коля");
        SystemClock.now+=900001;
        n=send(card,"Коля",group,"Новое","","",true);
        assert n.number==1&&!n.quiet&&messages(n).people.get(0).icon.value.logo;
        card.clear(app);
    }
    public static void main(String[] args){
        for(int api:new int[]{29,30,35}){Build.VERSION.SDK_INT=api;conversations();}
        assert NoticeStyle.bitmap("https://example.invalid/a")==null;
        assert NoticeStyle.bitmap("data:image/webp;base64,/w==")==null;
        NoticeStyle card=new NoticeStyle();
        shortcuts.denied=true;
        Notification n=send(card,"Лена","","Дошло",ART,"",true);
        assert n.shortcut==null&&n.large.badge&&messages(n).texts.equals(List.of("Дошло"));
        shortcuts.denied=false;
        card.clear(app);
        failLink=true;
        n=send(card,"Лена","","Снова",ART,"",true);
        assert n.shortcut==null&&n.large!=null&&messages(n).texts.equals(List.of("Снова"));
        failLink=false;
        card.clear(app);
        n=send(card,"Лена","","Фото",ART,ART,true);
        assert n.style instanceof Notification.BigPictureStyle;
        assert n.large.badge&&n.large!=((Notification.BigPictureStyle)n.style).photo;
        manager.denied=true;
        try{send(card,"Лена","","Разрешение отозвано",ART,"",true);throw new AssertionError();}
        catch(SecurityException expected){assert shortcuts.current==null;}
        System.out.println("PASS Android 10/11/15 conversation headers, badge fallback, photo, latest only, privacy and temporary shortcuts");
    }
}
