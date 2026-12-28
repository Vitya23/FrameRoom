package app.frameroom.companion;

import android.app.Activity;
import android.content.Context;
import android.os.SystemClock;
import java.util.ArrayDeque;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Exercise the unmodified production answer methods, without starting an
 * Android notification. A saved ring and a fresh receipt differ by identity. */
public final class PushNoticesTest {
    static final String HANDLE="a".repeat(64),HASH="b".repeat(64),ID="c".repeat(32);
    final PushBridge bridge=new PushBridge();
    final PushNotices notices;
    final IncomingCall page=new IncomingCall();
    final PushPort.Ring call;
    PushNoticesTest(boolean fresh)throws Exception{
        SystemClock.now=100;
        bridge.ring=new JSONObject().put("handle",HANDLE).put("id",ID).put("grantHash",HASH)
            .put("deadline",30100L).put("until",System.currentTimeMillis()+30000L);
        notices=new PushNotices(bridge,new Context());
        if(fresh){
            // Stand in only for successful show() on the Android device.
            var verified=PushNotices.class.getDeclaredField("verifiedRing");
            verified.setAccessible(true);verified.set(notices,bridge.ring);
        }
        call=notices.active(bridge.profile,HANDLE);
        call.display(page);
        call.gate().present(HANDLE);
    }
    void tap(){
        assert call.gate().tap(HANDLE,100);
        assert call.gate().ready(HANDLE,110,true,true,true,true);
        call.answer(page);
    }
    public static void main(String[] args)throws Exception{
        var fresh=new PushNoticesTest(true);
        fresh.call.answer(fresh.page);
        assert fresh.bridge.opens==0&&fresh.bridge.jobs.isEmpty();
        fresh.tap();fresh.call.answer(fresh.page);
        assert fresh.bridge.opens==1&&fresh.bridge.jobs.isEmpty()&&fresh.bridge.relay.checks==0;
        System.out.println("PASS verified receipt opens exactly once without waiting for the stalled network");

        var saved=new PushNoticesTest(false);
        saved.tap();saved.call.answer(saved.page);
        assert saved.bridge.opens==0&&saved.bridge.jobs.size()==1;
        saved.bridge.jobs.remove().run();
        assert saved.bridge.opens==1&&saved.bridge.relay.checks==1;
        var failure=new PushNoticesTest(false);
        failure.bridge.relay.fail=true;failure.tap();failure.bridge.jobs.remove().run();
        assert failure.bridge.opens==0;
        System.out.println("PASS restored notification waits for one successful live check");

        var cancelled=new PushNoticesTest(false);
        cancelled.tap();cancelled.notices.cancel(HASH,ID);cancelled.bridge.jobs.remove().run();
        assert cancelled.bridge.opens==0;
        var expired=new PushNoticesTest(false);
        expired.tap();SystemClock.now=30100;expired.bridge.jobs.remove().run();
        assert expired.bridge.opens==0;
        var stale=new PushNoticesTest(true);
        assert stale.notices.active(stale.bridge.profile,"f".repeat(64))==null;
        assert stale.notices.active(new JSONObject(),HANDLE)==null;
        stale.notices.cancel(HASH,ID);stale.tap();
        assert stale.bridge.opens==0;
        var revoked=new PushNoticesTest(true);
        revoked.bridge.allowed=false;revoked.tap();assert revoked.bridge.opens==0;
        var covered=new PushNoticesTest(true);
        covered.page.visible=false;covered.tap();assert covered.bridge.opens==0;
        covered.page.visible=true;covered.bridge.ui.waiting.removeLast().run();assert covered.bridge.opens==1;
        System.out.println("PASS cancellation, expired response, wrong handle, other profile, revocation and refocus");
    }
}

class IncomingCall extends Activity {
    boolean visible=true;
    boolean canOpenCall(String handle){return visible;}
    long unlockDelayMs(){return 10;}
    boolean isDestroyed(){return false;}
    void finish(){}
}
class PushBridge {
    final JSONObject profile=new JSONObject();
    JSONObject ring;
    boolean allowed=true;
    int opens;
    final ArrayDeque<Runnable> jobs=new ArrayDeque<>();
    final Executor transfers=jobs::add;
    final PushRelay relay=new PushRelay();
    final PushBridge vault=this,ui=this;
    final ArrayDeque<Runnable> waiting=new ArrayDeque<>();
    void post(Runnable task){task.run();}
    void postDelayed(Runnable task,long delay){waiting.add(task);}
    void removeCallbacks(Runnable task){waiting.remove(task);}
    JSONObject read(String key){return key.equals("ring")?ring:null;}
    boolean write(String key,JSONObject value){if(key.equals("ring"))ring=value;return true;}
    boolean eligible(JSONObject c,String hash){return allowed&&c==profile&&PushNoticesTest.HASH.equals(hash);}
    void open(Activity activity,JSONObject meta,long left){assert meta==ring;opens++;}
    void ack(JSONObject c,String hash,String id,Consumer<Boolean> done){done.accept(true);}
}
class PushRelay {
    int checks;
    boolean fail;
    void checked(JSONObject c,String kind,String id,String hash,long until){
        checks++;if(fail)throw new IllegalStateException();
    }
    static JSONObject obj(Object... fields){throw new AssertionError("notification UI unavailable");}
}
class Main {}
class PushOpen {}
class PushReject {}
class R {static class drawable {static int notice;}}
class PrivateAlerts {static String clean(String value,int max){return value;}}
