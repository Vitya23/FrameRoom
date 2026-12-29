package app.frameroom.companion;

import android.Manifest;
import app.frameroom.mesh.RoomTransport;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Private, foreground-only QR reader. Neither camera access nor frames reach the WebView. */
@SuppressWarnings("deprecation")
public final class Scan extends Activity implements SurfaceHolder.Callback {
    private static final int CAMERA_PERMISSION=82;
    private final ExecutorService decoder=Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy=new AtomicBoolean();
    private Camera camera;
    private boolean active,ready,room,mirror;
    private String prefix;
    private FrameLayout frame;
    private SurfaceView preview;
    private TextView hint;

    static boolean valid(String value,String prefix){
        return value!=null&&value.length()==47&&("FR1-".equals(prefix)||"FR3-".equals(prefix)||"FR4-".equals(prefix))&&value.startsWith(prefix)
            &&value.substring(4).matches("[A-Za-z0-9_-]{43}");
    }

    private int dp(int size){return Math.round(getResources().getDisplayMetrics().density*size);}
    private TextView text(String value,int size,int color){
        TextView view=new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        view.setPadding(0,dp(12),0,dp(12));
        return view;
    }
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        room=getIntent().getBooleanExtra("room",false);
        mirror=getIntent().getBooleanExtra("localMirror",false);
        prefix=getIntent().getStringExtra("prefix");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(0xff19192b);
        Main.fitWindow(this,root);
        LinearLayout layout=new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(22),dp(16),dp(22),dp(16));
        root.addView(layout,-1,-1);
        layout.addView(text(mirror?"Подключить экран":room?"Подключиться к собеседнику":"FR4-".equals(prefix)?"Вход на компьютере":"Вход на телефоне",23,0xfff4f4ff),-1,-2);
        frame=new FrameLayout(this);
        preview=new SurfaceView(this);
        preview.setSecure(true);
        preview.getHolder().addCallback(this);
        frame.addView(preview,-1,-1);
        layout.addView(frame,new LinearLayout.LayoutParams(-1,0,1));
        hint=text(mirror?"Сканируйте QR-код из раздела «Экран телефона» только на своём ПК.":room?"Наведите камеру на QR-код прямого чата в FrameRoom.":
            "FR4-".equals(prefix)?"На ПК нажмите «Войти по QR-коду» и наведите камеру на код.":
            "Наведите камеру на QR-код в разделе «Аккаунт и устройства» на ПК.",16,0xffccc9df);
        layout.addView(hint,-1,-2);
        Button cancel=new Button(this,null,android.R.attr.borderlessButtonStyle);
        cancel.setText("Отмена");
        cancel.setAllCaps(false);
        cancel.setTextColor(0xffb3a2ff);
        cancel.setOnClickListener(v->finish());
        layout.addView(cancel,-1,dp(52));
        setContentView(root);
        if(!granted()&&state==null)requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA_PERMISSION);
    }

    private boolean granted(){
        return checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED;
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] result){
        super.onRequestPermissionsResult(code,names,result);
        if(code!=CAMERA_PERMISSION)return;
        if(granted())start();
        else{
            Toast.makeText(this,"Для сканирования разрешите доступ к камере в настройках Android.",Toast.LENGTH_LONG).show();
            finish();
        }
    }
    @Override public void surfaceCreated(SurfaceHolder holder){ready=true;start();}
    @Override public void surfaceChanged(SurfaceHolder holder,int format,int width,int height){}
    @Override public void surfaceDestroyed(SurfaceHolder holder){ready=false;stop();}
    @Override protected void onResume(){super.onResume();active=true;start();}
    @Override protected void onPause(){active=false;stop();super.onPause();}
    @Override protected void onDestroy(){decoder.shutdownNow();super.onDestroy();}

    private void start(){
        if(!active||!ready||!granted()||camera!=null||isFinishing())return;
        try{
            Camera.CameraInfo info=new Camera.CameraInfo();
            for(int id=0;id<Camera.getNumberOfCameras();id++){
                Camera.getCameraInfo(id,info);
                if(info.facing==Camera.CameraInfo.CAMERA_FACING_BACK){camera=Camera.open(id);break;}
            }
            if(camera==null)throw new IOException();
            Camera.Parameters params=camera.getParameters();
            Camera.Size best=null;
            for(Camera.Size size:params.getSupportedPreviewSizes()){
                if(best==null||Math.abs(size.width-1280)<Math.abs(best.width-1280))best=size;
            }
            if(best==null)throw new IOException();
            int w=best.width,h=best.height;
            params.setPreviewSize(w,h);
            params.setPreviewFormat(ImageFormat.NV21);
            if(params.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(params);
            int angle=(info.orientation+360-getWindowManager().getDefaultDisplay().getRotation()*90)%360;
            camera.setDisplayOrientation(angle);
            int pw=angle%180==0?w:h,ph=angle%180==0?h:w;
            float scale=Math.min((float)frame.getWidth()/pw,(float)frame.getHeight()/ph);
            if(scale>0)preview.setLayoutParams(new FrameLayout.LayoutParams(
                Math.round(scale*pw),Math.round(scale*ph),Gravity.CENTER));
            camera.setPreviewDisplay(preview.getHolder());
            camera.setPreviewCallback((bytes,source)->{
                if(source!=camera||bytes==null||!busy.compareAndSet(false,true))return;
                decoder.execute(()->read(bytes,w,h,source));
            });
            camera.startPreview();
        }catch(IOException|RuntimeException unavailable){
            stop();
            hint.setText("Не удалось открыть заднюю камеру. Закройте другие приложения с камерой и повторите попытку.");
        }
    }
    private void stop(){
        Camera old=camera;
        camera=null;
        if(old==null)return;
        try{old.setPreviewCallback(null);old.stopPreview();}catch(RuntimeException ignored){}
        old.release();
    }

    private void read(byte[] bytes,int width,int height,Camera source){
        try{
            PlanarYUVLuminanceSource image=new PlanarYUVLuminanceSource(bytes,width,height,0,0,width,height,false);
            String value=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(image))).getText();
            runOnUiThread(()->{
                if(source!=camera||!active||isFinishing())return;
                if(mirror?!app.frameroom.mobile.LocalMirror.valid(value):room?!RoomTransport.invitation(value):!valid(value,prefix)){
                    hint.setText(mirror?"Нужен код показа экрана. Коды входа и чата не подходят.":room?"Нужен QR-код чата или встречи FrameRoom.":
                        "FR4-".equals(prefix)?"Нужен QR-код входа на ПК.":"Нужен QR-код входа на телефон.");
                    return;
                }
                stop();
                setResult(RESULT_OK,new Intent().putExtra("ticket",value));
                finish();
            });
        }catch(ReaderException|RuntimeException ignored){
            // Ignore incomplete frames and malformed codes. Never log their content.
        }finally{busy.set(false);}
    }
}
