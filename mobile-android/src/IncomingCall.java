package app.frameroom.companion;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** A transient system call surface, deliberately separate from the profile WebView. */
public final class IncomingCall extends Activity {
    public static final class Dismiss extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent intent){
            PrivateAlerts call=PrivateAlerts.active(intent.getIdentifier());
            if(call!=null&&"decline".equals(intent.getAction()))call.decline();
        }
    }
    private PushPort.Ring current(String key){
        PrivateAlerts direct=PrivateAlerts.active(key);
        if(direct!=null)return direct;
        PushPort push=PushPort.get(this);
        return push==null?null:push.active(key);
    }
    private String handle;
    private AnswerGate answer=new AnswerGate();
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final Runnable check=this::checkAnswer;
    private boolean resumed,dismissInterrupted;
    private long lockedSince=-1,unlockDelay=-1;
    private Button decline,acceptButton;
    private TextView status,info;
    private Typeface font;
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        try{font=Typeface.createFromAsset(getAssets(),"web/stream/assets/Manrope.ttf");}
        catch(RuntimeException absent){font=Typeface.DEFAULT;}
        present(getIntent(),saved==null);
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);present(intent,true);
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;
        if(current(handle)==null){finish();return;}
        checkAnswer();
    }
    @Override protected void onPause(){
        resumed=false;lockedSince=-1;stopChecking();super.onPause();
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(focused)checkAnswer();else lockedSince=-1;
    }
    @Override protected void onDestroy(){
        stopChecking();super.onDestroy();
    }
    private int dp(int value){return Math.round(getResources().getDisplayMetrics().density*value);}
    private GradientDrawable shape(int fill,int radius){
        GradientDrawable d=new GradientDrawable();d.setColor(fill);d.setCornerRadius(dp(radius));return d;
    }
    private TextView label(String text,int sp,int color,boolean bold){
        TextView t=new TextView(this);
        t.setText(text);t.setTextSize(sp);t.setTextColor(color);t.setGravity(Gravity.CENTER);
        t.setMaxLines(2);t.setEllipsize(TextUtils.TruncateAt.END);
        t.setTypeface(Typeface.create(font,bold?720:500,false));
        return t;
    }
    private Button choice(LinearLayout row,String title,int fill,View.OnClickListener listener){
        Button b=new Button(this);
        b.setText(title);b.setAllCaps(false);b.setTextColor(fill==0xffb4a3ff?0xff21183b:0xffffffff);b.setTextSize(16);
        b.setTypeface(Typeface.create(font,680,false));
        b.setPadding(dp(6),dp(10),dp(6),dp(10));b.setMinHeight(dp(56));b.setBackground(shape(fill,30));
        b.setOnClickListener(listener);
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,-2,1);
        p.setMargins(dp(5),0,dp(5),0);row.addView(b,p);return b;
    }
    private void present(Intent intent,boolean fresh){
        boolean fromButton=fresh&&"answer".equals(intent.getAction());
        if("answer".equals(intent.getAction()))setIntent(new Intent(intent).setAction("ring"));
        final String presented=intent.getIdentifier();
        if(presented==null){finish();return;}
        if(!presented.equals(handle)){stopChecking();dismissInterrupted=false;lockedSince=unlockDelay=-1;}
        handle=presented;
        PushPort.Ring call=current(handle);
        if(call==null){finish();return;}
        // The invitation owns the tap across window recreation. A different
        // invitation, even from the same caller, has a different gate.
        answer=call.gate();answer.present(handle);
        setShowWhenLocked(true);setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE|WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        String name=call.display(this);
        ScrollView view=new ScrollView(this);
        view.setFillViewport(true);view.setFitsSystemWindows(true);
        view.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0xff292a42,0xff19192b,0xff19192b}));
        LinearLayout column=new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);column.setGravity(Gravity.CENTER_HORIZONTAL);
        column.setPadding(dp(18),dp(44),dp(18),dp(42));view.addView(column,-1,-2);
        ImageView logo=new ImageView(this);
        logo.setImageResource(R.drawable.fr_launcher_foreground);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(logo,dp(64),dp(64));
        column.addView(label("FrameRoom",17,0xfff4f4ff,true));
        column.addView(new View(this),new LinearLayout.LayoutParams(1,dp(28),1));
        android.graphics.Bitmap photo=NoticeStyle.bitmap(call.portrait());
        View avatar;
        if(photo!=null){
            ImageView image=new ImageView(this);image.setImageBitmap(photo);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);image.setClipToOutline(true);avatar=image;
        }else avatar=label(name.substring(0,name.offsetByCodePoints(0,1)).toUpperCase(java.util.Locale.ROOT),38,0xffffffff,true);
        avatar.setBackground(shape(0xff39335b,60));avatar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(avatar,dp(104),dp(104));
        TextView heading=label(name,29,0xffffffff,true);heading.setPadding(0,dp(22),0,dp(8));column.addView(heading);
        status=label("Входящий звонок",18,0xffb2b4cf,false);
        column.addView(status);
        column.addView(new View(this),new LinearLayout.LayoutParams(1,dp(32),1));
        info=label("",14,0xffb2b4cf,false);
        info.setPadding(0,0,0,dp(20));column.addView(info);
        LinearLayout buttons=new LinearLayout(this);
        decline=choice(buttons,"Отклонить",0xffc93649,v->{
            if(!presented.equals(handle))return;
            stopChecking();
            answer.cancel(presented);
            PushPort.Ring active=current(presented);
            if(active!=null)active.decline();else finish();
        });
        acceptButton=choice(buttons,"Принять",0xffb4a3ff,v->accept(presented));
        column.addView(buttons,-1,-2);setContentView(view);
        showState();
        if(fromButton)view.post(()->accept(presented));
        else if(answer.pending(handle))checkAnswer();
    }
    private void showState(){
        boolean pending=answer.pending(handle),sending=answer.sent(handle);
        acceptButton.setVisibility(pending||sending?View.GONE:View.VISIBLE);
        decline.setText(pending||sending?"Отменить":"Отклонить");
        String title=sending?"Подключаем звонок…":pending?"Разблокируйте телефон":"Входящий звонок";
        String hint=sending?"Проверяем соединение с собеседником":pending?
            "После разблокировки звонок подключится автоматически.":
            "Ответ без камеры. Микрофон включится, если разрешён и не выключен вами.";
        status.setText(title);info.setText(hint);
    }
    private void stopChecking(){ui.removeCallbacks(check);}
    private boolean unlocked(KeyguardManager keys){
        return keys!=null&&!keys.isKeyguardLocked()&&!keys.isDeviceLocked();
    }
    private void accept(String key){
        if(key==null||!key.equals(handle)||isFinishing()||isDestroyed())return;
        PushPort.Ring active=current(key);
        if(active==null){finish();return;}
        KeyguardManager keys=getSystemService(KeyguardManager.class);
        if(keys==null||!answer.tap(key,SystemClock.elapsedRealtime()))return;
        active.accepting();
        dismissInterrupted=false;lockedSince=-1;
        showState();
        if(!unlocked(keys)){
            final AnswerGate request=answer;
            try{
                keys.requestDismissKeyguard(this,new KeyguardManager.KeyguardDismissCallback(){
                    private void changed(boolean interrupted){
                        if(isDestroyed()||isFinishing()||answer!=request||!answer.pending(key))return;
                        dismissInterrupted=interrupted;
                        checkAnswer();
                    }
                    @Override public void onDismissSucceeded(){changed(false);}
                    @Override public void onDismissCancelled(){changed(true);}
                    @Override public void onDismissError(){changed(true);}
                });
            }catch(RuntimeException unavailable){dismissInterrupted=true;}
        }
        checkAnswer();
    }
    // A dismissal callback is only a hint. Some Android builds report it
    // before the device is unlocked, or never deliver it on focus changes.
    private void checkAnswer(){
        stopChecking();
        if(isDestroyed()||isFinishing()||!answer.pending(handle))return;
        long now=SystemClock.elapsedRealtime();
        KeyguardManager keys=getSystemService(KeyguardManager.class);
        boolean clear=unlocked(keys),focus=hasWindowFocus();
        PushPort.Ring active=current(handle);
        if(answer.ready(handle,now,resumed,focus,clear,active!=null)){
            unlockDelay=now-answer.pressedAt();
            showState();
            active.answer(this);
            return;
        }
        if(active==null||!answer.pending(handle)){finish();return;}
        // If the user backed out of authentication, return to ringing only
        // once this screen really is back on top and still locked.
        if(dismissInterrupted&&resumed&&focus&&!clear){
            if(lockedSince<0)lockedSince=now;
            if(now-lockedSince>=1800){
                answer.retry(handle);active.retryAnswer();
                dismissInterrupted=false;showState();return;
            }
        }else lockedSince=-1;
        if(resumed)ui.postDelayed(check,120);
    }

    boolean canOpenCall(String key){
        return key.equals(handle)&&answer.sent(key)&&resumed&&hasWindowFocus()
            &&!isFinishing()&&!isDestroyed()&&unlocked(getSystemService(KeyguardManager.class));
    }
    long unlockDelayMs(){return unlockDelay;}
}
