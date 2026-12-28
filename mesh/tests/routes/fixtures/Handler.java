package android.os;public class Handler{
    public Handler(Looper l){}
    public boolean post(Runnable r){r.run();return true;}
    public static Runnable delayed;
    public boolean postDelayed(Runnable r,long ms){
        if(ms>400)throw new AssertionError("excessive close deadline");
        delayed=r;return true;
    }
}
