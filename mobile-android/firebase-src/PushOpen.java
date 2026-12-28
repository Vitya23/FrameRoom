package app.frameroom.companion;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.TextView;

/** Private target for a notification tap. No profile content on the lock screen. */
public final class PushOpen extends Activity {
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final Runnable retry=this::openWhenReady;
    private String handle,action;
    private TextView label;
    private boolean resumed;

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        label=new TextView(this);
        label.setGravity(Gravity.CENTER);
        label.setBackgroundColor(0xff171825);
        label.setTextColor(0xffcad1ea);
        label.setTextSize(17);
        setContentView(label);
        select(getIntent());
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);
        select(intent);
    }
    private void select(Intent intent){
        action=intent==null?null:intent.getAction();
        boolean message="message".equals(action);
        handle=message||"missed".equals(action)||"callback".equals(action)?intent.getIdentifier():null;
        if(!PushCodec.identity(handle)){handle=null;finish();return;}
        label.setText(message?"Открываем сообщение…":"Открываем звонки…");
        openWhenReady();
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;openWhenReady();
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(focused)openWhenReady();else ui.removeCallbacks(retry);
    }
    @Override protected void onPause(){
        resumed=false;ui.removeCallbacks(retry);super.onPause();
    }
    @Override protected void onDestroy(){
        ui.removeCallbacks(retry);super.onDestroy();
    }
    private void openWhenReady(){
        ui.removeCallbacks(retry);
        if(handle==null||!resumed||!hasWindowFocus()||isFinishing()||isDestroyed())return;
        // On Xiaomi the tap can create this activity before Android dismisses
        // keyguard. Do not consume the notification until the window is usable.
        KeyguardManager guard=getSystemService(KeyguardManager.class);
        if(guard==null){finish();return;}
        if(guard.isKeyguardLocked()||guard.isDeviceLocked()){
            ui.postDelayed(retry,120);
            return;
        }
        String selected=handle;
        handle=null;
        PushBridge bridge=PushBridge.service(this);
        if(bridge!=null)bridge.tapped(this,selected,action);
        finish();
    }
}
