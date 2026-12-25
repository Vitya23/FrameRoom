package app.frameroom.mobile;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

@SuppressWarnings("deprecation")
public final class Main extends Activity implements SurfaceHolder.Callback {
    static final int LIME=0xffbcfa6b,INK=0xff111216,WHITE=0xfff6f7fa,GREY=0xffb1b4be;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ExecutorService scan=Executors.newSingleThreadExecutor();
    private final AtomicBoolean decoding=new AtomicBoolean();
    private String pairing;
    private Camera camera;
    private SurfaceView finder;
    private TextView status;
    private Switch sound;
    private Button primary,clear;
    private boolean projecting;
    private long visibleMessage;

    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable background(int color,int radius){
        GradientDrawable b=new GradientDrawable();b.setColor(color);b.setCornerRadius(dp(radius));return b;
    }
    private void add(LinearLayout parent,View view,int gap,int height){
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,height);
        lp.topMargin=dp(gap);parent.addView(view,lp);
    }
    private TextView label(LinearLayout parent,String s,int size,int color,int gap){
        TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);
        t.setLineSpacing(dp(3),1);add(parent,t,gap,-2);return t;
    }
    private Button button(LinearLayout parent,String s,int color,int fg){
        Button b=new Button(this);b.setText(s);b.setTextColor(fg);b.setAllCaps(false);b.setTextSize(16);
        b.setBackground(background(color,16));add(parent,b,14,dp(54));return b;
    }
    public void onCreate(Bundle state){
        super.onCreate(state);
        // Keep the pairing UI and QR preview out of the shared media.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll=new ScrollView(this);scroll.setBackgroundColor(INK);
        scroll.setOnApplyWindowInsetsListener((v,in)->{
            v.setPadding(in.getSystemWindowInsetLeft(),in.getSystemWindowInsetTop(),
              in.getSystemWindowInsetRight(),in.getSystemWindowInsetBottom());return in;
        });
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(22),dp(16),dp(22),dp(30));scroll.addView(root);
        label(root,"FrameRoom",21,LIME,6).setTypeface(Typeface.DEFAULT_BOLD);
        label(root,"Экран на ПК",31,WHITE,26).setTypeface(Typeface.DEFAULT_BOLD);
        label(root,"Подключите телефон к домашнему Wi-Fi. На ПК выберите «Телефон» → Android → «Включить приём».",16,GREY,10);
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(background(0xff212329,20));card.setPadding(dp(18),dp(18),dp(18),dp(18));add(root,card,21,-2);
        status=label(card,"",17,WHITE,0);
        finder=new SurfaceView(this);finder.setVisibility(View.GONE);
        finder.getHolder().addCallback(this);add(card,finder,12,dp(240));
        sound=new Switch(this);sound.setText("Звук приложений");sound.setTextColor(WHITE);sound.setTextSize(16);
        sound.setChecked(true);add(card,sound,12,dp(45));
        label(card,"Доступ к записи звука нужен для игр и медиа. Могут быть слышны другие приложения, даже при показе одного окна. Микрофон не используется.",13,GREY,4);
        primary=button(root,"Сканировать QR",LIME,INK);
        clear=button(root,"Другой компьютер",0xff2c2d35,WHITE);
        clear.setOnClickListener(v->{pairing=null;visibleMessage=0;draw();});
        primary.setOnClickListener(v->{
            if(Mirror.running){stopService(new Intent(this,Mirror.class));return;}
            if(camera!=null||finder.getVisibility()==View.VISIBLE){stopCamera();draw();return;}
            if(pairing==null){
                if(granted(Manifest.permission.CAMERA))beginCamera();
                else requestPermissions(new String[]{Manifest.permission.CAMERA},1);
            }else if(sound.isChecked()&&!granted(Manifest.permission.RECORD_AUDIO)){
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},2);
            }else notifyAndShare();
        });
        label(root,"Сканируйте QR только со своего ПК. Камера отключится сразу после сканирования. При показе всего экрана могут быть видны уведомления.",13,GREY,20);
        TextView license=label(root,"Сканер QR · ZXing",13,LIME,18);
        license.setOnClickListener(v->{
            try(java.io.InputStream in=getAssets().open("ZXing-LICENSE.txt")){
                byte[] buf=new byte[20000];int n=in.read(buf);
                new AlertDialog.Builder(this).setTitle("ZXing 3.5.3").setMessage(new String(buf,0,n,"UTF-8")).setPositiveButton("Закрыть",null).show();
            }catch(Exception ignored){}
        });
        setContentView(scroll);draw();
    }
    private boolean granted(String perm){return checkSelfPermission(perm)==PackageManager.PERMISSION_GRANTED;}
    private void draw(){
        final boolean live=Mirror.running,reading=finder.getVisibility()==View.VISIBLE;
        if(live)pairing=null;
        boolean ready=pairing!=null;
        primary.setEnabled(!projecting);
        primary.setText(live?"Остановить показ":reading?"Отмена":ready?"Начать показ":"Сканировать QR");
        clear.setVisibility(ready&&!live?View.VISIBLE:View.GONE);
        sound.setEnabled(!live&&!projecting);
        if(visibleMessage<SystemClock.elapsedRealtime()){
            status.setText(live?Mirror.message:reading?"Наведите камеру на QR-код":ready?
                "Компьютер · "+pairing.split("\\|")[1]+"\nВыберите весь экран или нужное приложение в окне Android.":Mirror.message);
        }
    }
    private void info(String msg){visibleMessage=SystemClock.elapsedRealtime()+6000;status.setText(msg);}
    private void notifyAndShare(){
        if(Build.VERSION.SDK_INT>=33&&!granted(Manifest.permission.POST_NOTIFICATIONS))
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},3);
        else share();
    }
    private void share(){
        if(pairing==null||projecting||Mirror.running)return;
        projecting=true;draw();
        startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(),4);
    }
    public void onRequestPermissionsResult(int code,String[] p,int[] r){
        super.onRequestPermissionsResult(code,p,r);
        if(code==1){
            if(granted(Manifest.permission.CAMERA))beginCamera();
            else info("Для QR-кода нужен доступ к камере. Его можно включить в настройках приложения.");
        }else if(code==2){
            if(!granted(Manifest.permission.RECORD_AUDIO)){
                sound.setChecked(false);info("Доступ к звуку отключён. Нажмите «Начать показ» для передачи без звука.");
            }else notifyAndShare();
        }else if(code==3)share();
    }
    protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=4)return;
        projecting=false;
        if(result==RESULT_OK&&data!=null&&pairing!=null){
            Intent intent=new Intent(this,Mirror.class).putExtra("pair",pairing).putExtra("projection",data)
                .putExtra("sound",sound.isChecked()&&granted(Manifest.permission.RECORD_AUDIO));
            pairing=null;visibleMessage=0;
            try{startForegroundService(intent);moveTaskToBack(true);}
            catch(RuntimeException e){info("Android не разрешил начать трансляцию.");}
        }
        draw();
    }
    private void beginCamera(){
        visibleMessage=0;finder.setVisibility(View.VISIBLE);draw();
    }
    private void stopCamera(){
        Camera old=camera;camera=null;
        if(old!=null){
            try{old.setPreviewCallback(null);old.stopPreview();}catch(RuntimeException ignored){}
            old.release();
        }
        finder.setVisibility(View.GONE);
    }
    public void surfaceCreated(SurfaceHolder holder){
        if(camera!=null||finder.getVisibility()!=View.VISIBLE)return;
        try{
            Camera c=camera=Camera.open();
            Camera.Parameters p=c.getParameters();
            Camera.Size best=null;
            for(Camera.Size s:p.getSupportedPreviewSizes()){
                if(best==null||Math.abs(s.width-960)<Math.abs(best.width-960))best=s;
            }
            p.setPreviewSize(best.width,best.height);p.setPreviewFormat(ImageFormat.NV21);
            if(p.getSupportedFocusModes().contains("continuous-picture"))p.setFocusMode("continuous-picture");
            c.setParameters(p);c.setDisplayOrientation(90);
            c.setPreviewDisplay(holder);
            int w=best.width,h=best.height;
            c.setPreviewCallback((bytes,cam)->{
                if(bytes==null||camera!=cam||!decoding.compareAndSet(false,true))return;
                scan.execute(()->{
                    try{
                        PlanarYUVLuminanceSource src=new PlanarYUVLuminanceSource(bytes,w,h,0,0,w,h,false);
                        String value=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText();
                        new Pair(value);
                        ui.post(()->{if(camera==cam){stopCamera();pairing=value;draw();}});
                    }catch(Exception ignored){}finally{decoding.set(false);}
                });
            });
            c.startPreview();
        }catch(Exception error){stopCamera();draw();info("Не удалось открыть камеру. Закройте другие приложения с камерой.");}
    }
    public void surfaceChanged(SurfaceHolder h,int format,int w,int height){}
    public void surfaceDestroyed(SurfaceHolder holder){stopCamera();}
    private final Runnable update=new Runnable(){public void run(){draw();ui.postDelayed(this,500);}};
    protected void onResume(){super.onResume();ui.post(update);}
    protected void onPause(){ui.removeCallbacks(update);stopCamera();super.onPause();}
    protected void onDestroy(){scan.shutdownNow();super.onDestroy();}
}
