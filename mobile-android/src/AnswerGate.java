package app.frameroom.companion;

/** Main-thread latch for one native answer. Contains no profile or media.
 * Keyguard callbacks, activity focus and the lock state can change in any order. */
final class AnswerGate {
    private String handle="";
    private long pressed=-1;
    private int count;
    private boolean sent,cancelled;
    private boolean same(String key){return !handle.isEmpty()&&handle.equals(key);}
    void present(String key){
        if(same(key))return;
        handle=key==null?"":key;pressed=-1;count=0;sent=cancelled=false;
    }
    boolean tap(String key,long elapsed){
        if(!same(key)||cancelled||elapsed<0)return false;
        count++;
        if(pressed>=0||sent)return false;
        pressed=elapsed;return true;
    }
    boolean pending(String key){return same(key)&&pressed>=0&&!sent&&!cancelled;}
    boolean sent(String key){return same(key)&&sent;}
    boolean ready(String key,long elapsed,boolean resumed,boolean focused,boolean unlocked,boolean active){
        if(!pending(key))return false;
        if(!active||elapsed<pressed||elapsed-pressed>=32000){cancel(key);return false;}
        if(!resumed||!focused||!unlocked)return false;
        sent=true;return true;
    }
    // Failed authentication returns to ringing, keeping the total attempts for this handle.
    void retry(String key){if(pending(key))pressed=-1;}
    void cancel(String key){if(same(key))cancelled=true;}
    int taps(){return count;}
    long pressedAt(){return pressed;}
}
