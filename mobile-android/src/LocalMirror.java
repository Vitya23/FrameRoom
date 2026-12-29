package app.frameroom.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import app.frameroom.companion.Main;
import app.frameroom.companion.Scan;
import java.io.IOException;
import java.lang.ref.WeakReference;

// android/src/Mirror.java is also compiled in the standalone screen sender.
// Resolve its one drawable against this APK without changing the transport.
final class R {
    static final class drawable {
        static final int room=app.frameroom.companion.R.drawable.notice;
    }
}

/** The private QR and projection result never pass through JavaScript, storage,
 * an account handshake or a cloud transport. Consent is per attempt. */
@SuppressWarnings("deprecation")
public final class LocalMirror extends Activity {
    private static final int QR=201,MEDIA=202,NOTICES=203,PROJECTION=204;
    private static WeakReference<Main> owner=new WeakReference<>(null);
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final Runnable update=new Runnable(){
        @Override public void run(){draw();ui.postDelayed(this,500);}
    };
    private String ticket;
    private Typeface font;
    private TextView title,body,detail,error;
    private Switch sound;
    private Button next,back;
    private boolean asking,started;
    private Main source;
    public static void open(Main host){
        if(!host.interactiveForMirror())return;
        owner=new WeakReference<>(host);
        host.startActivity(new Intent(host,LocalMirror.class));
    }
    public static boolean running(){return Mirror.running;}
    public static boolean valid(String value){
        try{new Pair(value);return true;}catch(IOException|IllegalArgumentException rejected){return false;}
    }
    private boolean allowed(){return source!=null&&source==owner.get()&&source.mayMirror()&&!isDestroyed()&&!isFinishing();}
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private GradientDrawable background(int color){
        GradientDrawable fill=new GradientDrawable();fill.setColor(color);fill.setCornerRadius(dp(14));return fill;
    }
    private void add(LinearLayout row,View control,int gap){
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,-2);
        params.topMargin=dp(gap);row.addView(control,params);
    }
    private TextView label(LinearLayout row,String text,int size,boolean heading,int top){
        TextView item=new TextView(this);item.setText(text);item.setTextSize(size);
        item.setTextColor(heading?0xfff4f4ff:0xffb2b4cf);item.setTypeface(Typeface.create(font,heading?760:550,false));
        item.setLineSpacing(dp(3),1);add(row,item,top);return item;
    }
    private Button button(LinearLayout row,String text,View.OnClickListener click){
        Button item=new Button(this);item.setText(text);item.setTextSize(15);item.setAllCaps(false);
        item.setMinHeight(dp(48));item.setTextColor(0xfff4f4ff);item.setBackground(background(0xff292a42));
        item.setTypeface(Typeface.create(font,680,false));item.setOnClickListener(click);add(row,item,12);return item;
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        source=owner.get();
        if(!allowed()){finish();return;}
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        try{font=Typeface.createFromAsset(getAssets(),"web/stream/assets/Manrope.ttf");}
        catch(RuntimeException missing){font=Typeface.DEFAULT;}
        ScrollView page=new ScrollView(this);page.setBackgroundColor(0xff19192b);page.setFitsSystemWindows(true);
        LinearLayout column=new LinearLayout(this);column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(18),dp(28),dp(18),dp(24));page.addView(column,-1,-2);
        title=label(column,"Телефон на ПК",23,true,0);
        body=label(column,"",15,false,18);
        body.setBackground(background(0xff292a42));body.setPadding(dp(16),dp(16),dp(16),dp(16));
        sound=new Switch(this);sound.setSaveEnabled(false);sound.setText("Звук игр и медиа");
        sound.setTextSize(15);sound.setTextColor(0xfff4f4ff);sound.setTypeface(Typeface.create(font,650,false));
        sound.setGravity(Gravity.CENTER_VERTICAL);sound.setMinHeight(dp(48));add(column,sound,12);
        detail=label(column,"",14,false,8);
        error=label(column,"",14,false,12);error.setTextColor(0xffffcf8c);
        next=button(column,"Сканировать QR с ПК",v->proceed());
        back=button(column,"Назад",v->{if(ticket==null)finish();else{ticket=null;sound.setChecked(false);draw();}});
        setContentView(page);draw();
    }
    private void draw(){
        boolean active=running(),paired=ticket!=null;
        if(active){ticket=null;paired=false;started=true;}
        title.setText(active?"Экран на ПК":paired?"Подключить экран":"Телефон на ПК");
        body.setText(active?Mirror.message:paired?
            "Сверьте адрес на ПК · "+ticket.split("\\|",3)[1]+"\nЭтот код не даёт доступа к аккаунту.":
            "Подключите оба устройства к одной сети Wi-Fi. На ПК откройте «Настройки → Экран телефона → Android · Wi-Fi», выберите качество и включите приём.");
        sound.setVisibility(paired?View.VISIBLE:View.GONE);
        detail.setText(active?"Завершить вывод можно здесь или в уведомлении Android.":paired?
            "Микрофон не включится. Могут быть слышны другие приложения. Выберите область в окне Android. Если доступен только весь экран, продолжайте лишь при согласии показать его целиком.":
            "Сначала изображение видите только вы. Аудиторию выбираете отдельно на ПК.");
        if(started&&!active){started=false;error.setText(Mirror.message);}
        error.setVisibility(error.length()>0?View.VISIBLE:View.GONE);
        next.setEnabled(!asking);back.setEnabled(!asking);sound.setEnabled(!asking);
        next.setText(active?"Остановить вывод":paired?"Продолжить":"Сканировать QR с ПК");
        next.setBackground(background(active?0xff50263f:0xffb4a3ff));next.setTextColor(active?0xffff9bab:0xff21183b);
        back.setText(paired?"Другой компьютер":"Назад");
    }
    private boolean granted(String permission){return checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED;}
    private void fail(String message){asking=false;error.setText(message);draw();}
    private void proceed(){
        if(asking||!hasWindowFocus())return;
        error.setText("");
        if(running()){stopService(new Intent(this,Mirror.class));return;}
        if(!allowed()){fail("Завершите разговор или показ и откройте подключение заново.");return;}
        asking=true;
        try{
            if(ticket==null)startActivityForResult(new Intent(this,Scan.class).putExtra("localMirror",true),QR);
            else if(sound.isChecked()&&!granted(Manifest.permission.RECORD_AUDIO))
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MEDIA);
            else requestNotices();
        }catch(RuntimeException rejected){fail("Не удалось открыть системное окно Android.");}
    }
    private void requestNotices(){
        if(Build.VERSION.SDK_INT>=33&&!granted(Manifest.permission.POST_NOTIFICATIONS))
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTICES);
        else project();
    }
    private void project(){
        if(!allowed()||ticket==null||running()){fail("Повторите подключение к ПК.");return;}
        try{startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(),PROJECTION);}
        catch(RuntimeException denied){fail("Система не разрешила запрос показа.");}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] result){
        super.onRequestPermissionsResult(code,permissions,result);
        if(!asking||!allowed()){fail("Подключение отменено.");return;}
        if(code==MEDIA){
            if(granted(Manifest.permission.RECORD_AUDIO))requestNotices();
            else{sound.setChecked(false);fail("Звук выключен. Нажмите «Продолжить» для показа без звука.");}
        }else if(code==NOTICES)project();
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(!asking||!allowed()||running()){fail("Подключение отменено.");return;}
        asking=false;
        if(result!=RESULT_OK||data==null){fail("Подключение отменено.");return;}
        if(code==QR){
            String value=data.getStringExtra("ticket");
            if(!valid(value)){fail("Нужен QR-код показа с вашего ПК.");return;}
            ticket=value;draw();
        }else if(code==PROJECTION&&ticket!=null){
            Intent start=new Intent(this,Mirror.class).putExtra("pair",ticket).putExtra("projection",data)
                .putExtra("sound",sound.isChecked()&&granted(Manifest.permission.RECORD_AUDIO));
            ticket=null;
            try{startForegroundService(start);moveTaskToBack(true);}
            catch(RuntimeException denied){fail("Android не разрешил начать показ.");}
        }
    }
    @Override protected void onResume(){super.onResume();if(!isFinishing())ui.post(update);}
    @Override protected void onPause(){ui.removeCallbacks(update);super.onPause();}
    @Override protected void onDestroy(){ticket=null;super.onDestroy();}
}
