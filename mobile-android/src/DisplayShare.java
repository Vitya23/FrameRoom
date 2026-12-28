package app.frameroom.companion;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import android.util.Base64;
import android.util.DisplayMetrics;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicBoolean;

/** One explicit Android consent result, one virtual display. No image is stored on disk. */
public final class DisplayShare extends Service {
    interface Frames { void image(String data); void stopped(); }
    static final class Session {
        final Frames sink;
        final AtomicBoolean waiting=new AtomicBoolean();
        boolean audio;
        volatile boolean closed;
        DisplayShare running;
        Session(Frames sink,boolean audio){this.sink=sink;this.audio=audio;}
        void end(){
            if(closed)return;
            closed=true;
            if(current==this)current=null;
            if(running!=null)running.finishShare();
            sink.stopped();
        }
        void audioChanged(boolean active){
            if(closed||audio==active)return;
            if(running!=null)running.foreground(active);
            audio=active;
        }
    }
    private static Session current;
    private static final String CHANNEL="display",STOP="app.frameroom.companion.STOP_DISPLAY";
    private static final int NOTIFICATION=56;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final HandlerThread encoder=new HandlerThread("FrameRoom display");
    private Handler worker;
    private Session session;
    private MediaProjection projection;
    private VirtualDisplay display;
    private volatile ImageReader reader;
    private boolean done;
    private int width,height,dpi;
    private long last;
    private boolean scheduled;
    private String latest;
    private Bitmap padded,cropped;
    private final ByteArrayOutputStream buffer=new ByteArrayOutputStream(262144);
    static void start(Activity host,Intent consent,Session token){
        if(current!=null){token.end();return;}
        current=token;
        try{
            host.startForegroundService(new Intent(host,DisplayShare.class).putExtra("consent",consent));
        }catch(RuntimeException e){token.end();}
    }
    @Override public IBinder onBind(Intent intent){return null;}
    private void foreground(boolean audio){
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Показ экрана",NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,DisplayShare.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent open=PendingIntent.getActivity(this,2,new Intent(this,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification note=new Notification.Builder(this,CHANNEL).setContentTitle("FrameRoom · Захват экрана")
            .setContentText("Вернуться в разговор или остановить захват").setSmallIcon(R.drawable.lumo)
            .setOngoing(true).setContentIntent(open).addAction(new Notification.Action.Builder(
                (android.graphics.drawable.Icon)null,"Остановить",stop).build()).build();
        int types=ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        if(audio&&Build.VERSION.SDK_INT>=30)types|=ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        startForeground(NOTIFICATION,note,types);
    }
    @Override public int onStartCommand(Intent start,int flags,int startId){
        if(start==null||STOP.equals(start.getAction())){
            if(session!=null)session.end();else stopSelf();
            return START_NOT_STICKY;
        }
        if(session!=null)return START_NOT_STICKY;
        session=current;
        try{
            if(session==null||session.closed){stopSelf();return START_NOT_STICKY;}
            session.running=this;
            foreground(session.audio);
            Intent consent=start.getParcelableExtra("consent");
            projection=getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK,consent);
            if(projection==null)throw new IllegalStateException();
            encoder.start();worker=new Handler(encoder.getLooper());
            projection.registerCallback(new MediaProjection.Callback(){
                @Override public void onStop(){session.end();}
                @Override public void onCapturedContentResize(int w,int h){
                    if(!done&&w>0&&h>0)try{resize(w,h);}catch(RuntimeException e){session.end();}
                }
            },main);
            DisplayMetrics metrics=getResources().getDisplayMetrics();
            dpi=metrics.densityDpi;
            resize(metrics.widthPixels,metrics.heightPixels);
            // Secure windows can keep a device from delivering any image
            // until the user has switched to the selected app.
            worker.postDelayed(this::waitingCard,800);
        }catch(RuntimeException e){if(session!=null)session.end();else stopSelf();}
        return START_NOT_STICKY;
    }
    private void waitingCard(){
        if(session.closed||latest!=null)return;
        Bitmap card=Bitmap.createBitmap(640,360,Bitmap.Config.ARGB_8888);
        try{
            android.graphics.Canvas canvas=new android.graphics.Canvas(card);
            canvas.drawColor(0xff181829);
            android.graphics.Paint paint=new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            paint.setColor(0xffc3baff);paint.setTextSize(24);
            paint.setTextAlign(android.graphics.Paint.Align.CENTER);
            canvas.drawText("Ожидание изображения с Android",320,187,paint);
            buffer.reset();
            if(card.compress(Bitmap.CompressFormat.JPEG,79,buffer)){
                latest=Base64.encodeToString(buffer.toByteArray(),Base64.NO_WRAP);
                emit(session);
            }
        }finally{card.recycle();}
    }
    private void resize(int w,int h){
        double scale=Math.min(1,Math.min(1280.0/Math.max(w,h),720.0/Math.min(w,h)));
        int x=Math.max(2,((int)(w*scale))&~1),y=Math.max(2,((int)(h*scale))&~1);
        if(width==x&&height==y)return;
        width=x;height=y;
        ImageReader old=reader;
        reader=ImageReader.newInstance(x,y,PixelFormat.RGBA_8888,3);
        reader.setOnImageAvailableListener(this::available,worker);
        if(display==null){
            display=projection.createVirtualDisplay("FrameRoom",x,y,dpi,DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.getSurface(),null,main);
            if(display==null)throw new IllegalStateException();
        }else{
            display.resize(x,y,dpi);
            display.setSurface(reader.getSurface());
        }
        if(old!=null)worker.post(old::close);
    }
    // Consume the newest frame after backpressure instead of dropping the
    // final image of a static display. A new preview or viewer may attach
    // after the first image has already passed through the video generator.
    private final Runnable repeat=this::repeatFrame;
    private void repeatFrame(){
        if(latest==null||session.closed)return;
        if(!session.waiting.get())emit(session);
        else worker.postDelayed(repeat,200);
    }
    private void emit(Session owner){
        if(latest==null||owner.closed||!owner.waiting.compareAndSet(false,true))return;
        last=SystemClock.elapsedRealtime();
        String frame=latest;
        main.post(()->{if(!owner.closed)owner.sink.image(frame);});
        worker.removeCallbacks(repeat);
        worker.postDelayed(repeat,650);
    }
    private void available(ImageReader source){
        if(scheduled||session.closed||source!=reader)return;
        scheduled=true;
        worker.postDelayed(()->{
            scheduled=false;
            if(session.closed)return;
            if(session.waiting.get()){available(reader);return;}
            capture(reader);
        },Math.max(12,65-(SystemClock.elapsedRealtime()-last)));
    }
    private void capture(ImageReader source){
        Session owner=session;
        if(owner==null||owner.closed)return;
        try(Image image=source.acquireLatestImage()){
            if(image==null)return;
            int w=image.getWidth(),h=image.getHeight();
            Image.Plane plane=image.getPlanes()[0];
            if(plane.getPixelStride()!=4)return;
            int stride=plane.getRowStride(),columns=stride/4;
            if(columns<w||columns>w+1024||w>1280||h>1280)return;
            if(padded==null||padded.getWidth()!=columns||padded.getHeight()!=h||cropped.getWidth()!=w){
                freeBitmaps();
                padded=Bitmap.createBitmap(columns,h,Bitmap.Config.ARGB_8888);
                cropped=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
            }
            ByteBuffer pixels=plane.getBuffer();
            if(pixels.remaining()<stride*h){
                ByteBuffer tmp=ByteBuffer.allocateDirect(stride*h);
                tmp.put(pixels);tmp.rewind();pixels=tmp;
            }
            padded.copyPixelsFromBuffer(pixels);
            Bitmap result=padded;
            if(columns!=w){
                new android.graphics.Canvas(cropped).drawBitmap(padded,0,0,null);
                result=cropped;
            }
            buffer.reset();
            if(!result.compress(Bitmap.CompressFormat.JPEG,79,buffer)||buffer.size()>750000)return;
            latest=Base64.encodeToString(buffer.toByteArray(),Base64.NO_WRAP);
            emit(owner);
        }catch(RuntimeException problem){
            if(!owner.closed)main.post(owner::end);
        }
    }
    private void freeBitmaps(){
        if(padded!=null)padded.recycle();
        if(cropped!=null)cropped.recycle();
        padded=cropped=null;
    }
    private void finishShare(){
        if(done)return;
        done=true;
        if(display!=null){display.release();display=null;}
        if(projection!=null){projection.stop();projection=null;}
        if(worker!=null){
            worker.post(()->{if(reader!=null)reader.close();latest=null;freeBitmaps();});
            encoder.quitSafely();
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onDestroy(){
        if(session!=null)session.end();
        finishShare();
        super.onDestroy();
    }
}