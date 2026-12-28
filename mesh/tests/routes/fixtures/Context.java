package android.content;

import android.net.ConnectivityManager;

public class Context {
    private final ConnectivityManager manager=new ConnectivityManager();
    public <T> T getSystemService(Class<T> type){return type.cast(manager);}
}
