package app.frameroom.companion;

import android.content.Context;
import java.util.function.Consumer;
import org.json.JSONObject;

/** The regular, compact and Mesh builds have no dependency on Firebase. */
abstract class PushPort {
    interface Ring {
        AnswerGate gate();
        String display(IncomingCall page);
        default String portrait(){return "";}
        default void accepting(){}
        default void retryAnswer(){}
        void decline();
        void answer(IncomingCall page);
    }

    private static PushPort instance;
    private static boolean checked;
    static synchronized PushPort get(Context context){
        if(!checked){
            checked=true;
            try{
                instance=(PushPort)Class.forName("app.frameroom.companion.PushBridge")
                    .getConstructor(Context.class).newInstance(context.getApplicationContext());
            }catch(ReflectiveOperationException|LinkageError unavailable){
                // Optional module missing, disabled or not supported.
            }
        }
        return instance;
    }
    abstract String status();
    abstract void attach(Main host);
    abstract void detach(Main host);
    abstract void pauseProfile();
    abstract void request(Main host,JSONObject request,Consumer<JSONObject> reply);
    abstract Ring active(String handle);
    boolean callbackMic(Main source,String delivery){return false;}
    JSONObject claimAction(String handle,String verb){return null;}
    void retire(Main host,JSONObject message){}
    void noticeStyle(Main host,JSONObject message){}
    void directCallShown(String id){}
    abstract boolean duplicate(JSONObject notice);
}
