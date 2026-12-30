package app.frameroom.companion;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import org.json.JSONObject;

final class Main {
    String token,received;
    int sent;
    boolean allow=true;
    boolean allowQuickReply(){return allow;}
    boolean claimAction(String value,String verb){
        if(!value.equals(token))return false;
        token=null;
        return true;
    }
    boolean pushEvent(JSONObject m){
        assert m.optString("type").equals("quickReply");
        assert ((Long)m.get("until"))>System.currentTimeMillis();
        received=m.optString("text");sent++;
        return true;
    }
}
final class R {static class drawable {static int notice=1;}}
final class PushPort {
    static PushPort get(Context app){return new PushPort();}
    JSONObject claimAction(String token,String verb){return new JSONObject().put("id","push");}
}
public final class QuickReplyTest {
    static final Context app=new Context();
    static final String warm=java.util.UUID.randomUUID().toString(),cold="b".repeat(64);
    static Intent offer(String handle,String text,boolean push,boolean activity){
        Notification.Builder builder=new Notification.Builder(app,"direct");
        QuickReply.add(app,builder,handle,push,true);
        Notification n=Context.notes.active=builder.build();
        assert n.choices.size()==3&&n.button==n.choices.get("Ответить");
        for(String label:new String[]{"Прочитано","Без звука на час"}){
            Notification.Action other=n.choices.get(label);
            assert other.input==null&&other.auth==(Build.VERSION.SDK_INT>=31);
            assert other.callback.flags==(PendingIntent.FLAG_ONE_SHOT|PendingIntent.FLAG_IMMUTABLE);
        }
        PendingIntent p=n.button.callback;
        assert n.button.auth==(Build.VERSION.SDK_INT>=31);
        assert p.flags==(PendingIntent.FLAG_ONE_SHOT|(Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0));
        assert p.activity==activity;
        Intent i=p.intent;
        assert app.getPackageName().equals(i.pkg)&&i.target==(activity?QuickReply.Open.class:QuickReply.class);
        assert handle.equals(i.id)&&i.results==null;
        assert n.extras.size()==1&&n.extras.containsValue(handle);
        i.results=new Bundle();i.results.putString(n.button.input.key,text);
        return i;
    }
    static void acknowledge(Main page,String token){
        QuickReply.result(page,new JSONObject().put("token",token).put("ok",true));
    }
    public static void main(String[] args){
        for(int sdk:new int[]{29,31,35}){
            Build.VERSION.SDK_INT=sdk;
            Main page=new Main();QuickReply.ready(page);
            QuickReply receiver=new QuickReply();
            for(String text:new String[]{" ","два\nряда","x".repeat(501),"\ud800"}){
                receiver.onReceive(app,offer(warm,text,false,false));
                assert receiver.result.done&&page.sent==0;
            }
            page.token=warm;Context.guard.locked=true;
            receiver.onReceive(app,offer(warm,"Ответ",false,false));
            assert receiver.result.done&&page.sent==0&&page.token!=null;
            Context.guard.locked=false;
            Intent input=offer(warm,"  Ответ 👋  ",false,false);
            receiver.onReceive(app,input);
            assert page.sent==1&&"Ответ 👋".equals(page.received)&&!receiver.result.done;
            acknowledge(new Main(),warm);acknowledge(page,cold);
            assert !receiver.result.done;
            acknowledge(page,warm);
            assert receiver.result.done&&"Ответ принят к отправке".equals(Context.notes.active.text);
            receiver.onReceive(app,input);assert receiver.result.done&&page.sent==1;
            page.token=warm;receiver.onReceive(app,offer(warm,"Ещё",false,false));
            assert !receiver.result.done;
            offer(cold,"Следующее",true,false);
            Notification newer=Context.notes.active;
            Handler.timer.run();
            assert receiver.result.done&&newer==Context.notes.active;
            for(String label:new String[]{"Прочитано","Без звука на час"}){
                page.token=warm;offer(warm,"",false,false);
                Intent immutable=Context.notes.active.choices.get(label).callback.intent;
                receiver.onReceive(app,immutable);
                assert !receiver.result.done&&page.received.isEmpty();
                acknowledge(page,warm);assert receiver.result.done&&Context.notes.active==null;
            }
            QuickReply.detach(page);
            QuickReply.Open open=new QuickReply.Open();
            open.intent=offer(cold,"После запуска",true,true);
            open.onCreate(null);
            assert open.launched.target==Main.class&&open.launched.results==null&&open.intent.results==null;
            Main active=new Main();QuickReply.ready(active);
            assert active.sent==1&&"После запуска".equals(active.received);
            acknowledge(active,cold);QuickReply.detach(active);
            QuickReply.Open stale=new QuickReply.Open();
            stale.intent=offer(cold,"Не отправлять",true,true);
            stale.onCreate(null);SystemClock.now+=26000;
            QuickReply.ready(active);
            assert active.sent==1&&Handler.timer==null;
            QuickReply.detach(active);
        }
        System.out.println("PASS Android 29/31/35 receiver simulation, explicit one-shot actions, lock, input, feedback, timeout and cold start");
    }
}
