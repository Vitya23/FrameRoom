package app.frameroom.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.Rect;
import android.hardware.display.*;
import android.media.*;
import android.media.projection.*;
import android.net.*;
import android.os.*;
import android.util.DisplayMetrics;
import android.view.*;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import javax.net.ssl.SSLSocket;

@SuppressWarnings("deprecation")
public final class Mirror extends Service {
    static volatile boolean running;
    static volatile String message="Готово к подключению";
    private volatile boolean closed;
    private volatile Socket socket;
    private volatile MediaProjection projection;
    private volatile long bounds;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private int height,fps,density;
    private DataOutputStream out;
    private MediaCodec encoder;
    private Surface surface;
    private VirtualDisplay display;
    private int currentWidth,currentHeight;
    private byte[] config;
    private static final byte[] EMPTY=new byte[0];

    public IBinder onBind(Intent i){return null;}
    private Notification notification(String title){
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,Mirror.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,"screen").setSmallIcon(R.drawable.room)
            .setContentTitle(title).setContentText("FrameRoom · Нажмите, чтобы остановить")
            .setOngoing(true).setContentIntent(stop)
            .addAction(new Notification.Action.Builder(null,"Остановить",stop).build()).build();
    }
    public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null||"stop".equals(intent.getAction())){stopSelf();return START_NOT_STICKY;}
        if(running)return START_NOT_STICKY;
        running=true;
        message="Подключение к ПК…";
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("screen","Показ экрана",NotificationManager.IMPORTANCE_LOW));
        try{
            startForeground(1,notification(message),ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            Intent grant=intent.getParcelableExtra("projection");
            projection=getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK,grant);
            if(projection==null)throw new IllegalStateException();
            projection.registerCallback(new MediaProjection.Callback(){
                public void onStop(){if(!closed)stopSelf();}
                public void onCapturedContentResize(int width,int height){resize(width,height);}
            },ui);
            screenSize();
            new Thread(()->run(intent.getStringExtra("pair"),intent.getBooleanExtra("sound",false)),"FrameRoom screen").start();
        }catch(RuntimeException e){message="Android отменил доступ к экрану.";stopSelf();}
        return START_NOT_STICKY;
    }
    private void resize(int w,int h){
        if(w>0&&h>0)bounds=((long)w<<32)|(h&0xffffffffL);
    }
    private void screenSize(){
        WindowManager wm=getSystemService(WindowManager.class);
        density=getResources().getDisplayMetrics().densityDpi;
        if(Build.VERSION.SDK_INT>=30){
            Rect r=wm.getMaximumWindowMetrics().getBounds();resize(r.width(),r.height());
        }else{
            DisplayMetrics m=new DisplayMetrics();wm.getDefaultDisplay().getRealMetrics(m);resize(m.widthPixels,m.heightPixels);
        }
    }
    public void onConfigurationChanged(android.content.res.Configuration cfg){
        super.onConfigurationChanged(cfg);
        if(Build.VERSION.SDK_INT<34)screenSize();
    }
    private Socket wifi()throws IOException{
        ConnectivityManager manager=getSystemService(ConnectivityManager.class);
        for(Network network:manager.getAllNetworks()){
            NetworkCapabilities caps=manager.getNetworkCapabilities(network);
            if(caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)&&!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
                return network.getSocketFactory().createSocket();
        }
        throw new IOException();
    }
    private void run(String qr,boolean audio){
        boolean paired=false;
        try{
            Pair pair=new Pair(qr);
            Socket raw=socket=wifi();
            if(closed)return;
            SSLSocket tls=pair.connect(raw);
            DataInputStream input=new DataInputStream(tls.getInputStream());
            height=input.readUnsignedShort();fps=input.readUnsignedByte();
            if((height!=720&&height!=1080&&height!=1440)||(fps!=30&&fps!=60))throw new IOException();
            out=new DataOutputStream(new BufferedOutputStream(tls.getOutputStream(),16384));
            paired=true;
            if(closed)return;
            tls.setSoTimeout(9000);
            // No control channel. The only permitted reply is the heartbeat.
            new Thread(()->{
                try{while(!closed&&input.read()=='.'){} }catch(IOException ignored){}
                if(!closed)ui.post(this::stopSelf);
            },"FrameRoom connection").start();
            if(audio)new Thread(this::audioLoop,"FrameRoom media audio").start();
            else send('M',EMPTY);
            long previous=0,pulse=0;
            while(!closed){
                long size=bounds;
                if(size!=previous){
                    configure((int)(size>>>32),(int)size);
                    previous=size;
                    ui.post(()->{
                        if(closed)return;
                        message="Показ на ПК · "+currentWidth+" × "+currentHeight;
                        getSystemService(NotificationManager.class).notify(1,notification(message));
                    });
                }
                drain();
                long now=SystemClock.elapsedRealtime();
                if(now-pulse>=1000){send('.',EMPTY);pulse=now;}
            }
        }catch(Exception e){
            if(!closed)message=paired?"Показ прерван. Попробуйте 720p и 30 FPS.":"Нет связи с ПК. Проверьте Wi-Fi и отсканируйте новый QR-код.";
        }finally{
            disconnect();
            try{if(display!=null)display.release();}catch(RuntimeException ignored){}
            releaseEncoder();
            if(!closed)ui.post(this::stopSelf);
        }
    }
    private synchronized void send(int type,byte[] bytes)throws IOException{
        if(closed)throw new IOException();
        out.writeByte(type);out.writeInt(bytes.length);out.write(bytes);out.flush();
    }
    private void audioLoop(){
        AudioRecord record=null;
        try{
            AudioPlaybackCaptureConfiguration cfg=new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).build();
            AudioFormat fmt=new AudioFormat.Builder().setSampleRate(48000).setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build();
            int n=AudioRecord.getMinBufferSize(48000,AudioFormat.CHANNEL_IN_STEREO,AudioFormat.ENCODING_PCM_16BIT);
            record=new AudioRecord.Builder().setAudioFormat(fmt).setAudioPlaybackCaptureConfig(cfg)
                .setBufferSizeInBytes(Math.max(7680,n*2)).build();
            record.startRecording();
            if(record.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
            byte[] buf=new byte[1920];
            while(!closed){
                int len=record.read(buf,0,buf.length,AudioRecord.READ_BLOCKING);
                if(len<=0)throw new IOException();
                send('A',len==buf.length?buf:java.util.Arrays.copyOf(buf,len));
            }
        }catch(Exception e){
            try{send('M',EMPTY);}catch(IOException ignored){}
        }finally{if(record!=null)record.release();}
    }
    private void releaseEncoder(){
        if(encoder!=null){
            try{encoder.stop();}catch(RuntimeException ignored){}
            encoder.release();encoder=null;
        }
        if(surface!=null){surface.release();surface=null;}
        config=null;
    }
    private void configure(int w,int h)throws IOException{
        if(display!=null)display.setSurface(null);
        releaseEncoder();
        for(int target:new int[]{1440,1080,720,540}){
            if(target>height)continue;
            double scale=Math.min(1,Math.min((target*16.0/9)/Math.max(w,h),(double)target/Math.min(w,h)));
            int a=Math.max(16,(int)(w*scale/8)*8),b=Math.max(16,(int)(h*scale/8)*8);
            for(int rate=fps;rate>=30;rate-=30){
                try{
                    MediaFormat format=MediaFormat.createVideoFormat("video/avc",a,b);
                    format.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
                    format.setInteger(MediaFormat.KEY_BIT_RATE,Math.max(1400000,Math.min(26000000,(int)(a*b*rate*0.14))));
                    format.setInteger(MediaFormat.KEY_FRAME_RATE,rate);
                    format.setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER,rate);
                    format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
                    format.setInteger(MediaFormat.KEY_PRIORITY,0);
                    format.setInteger(MediaFormat.KEY_MAX_B_FRAMES,0);
                    format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER,500000);
                    encoder=MediaCodec.createEncoderByType("video/avc");
                    encoder.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
                    surface=encoder.createInputSurface();encoder.start();
                    currentWidth=a;currentHeight=b;
                    break;
                }catch(IOException|RuntimeException e){releaseEncoder();}
            }
            if(encoder!=null)break;
        }
        if(encoder==null||closed)throw new IOException();
        if(display==null){
            display=projection.createVirtualDisplay("FrameRoom",currentWidth,currentHeight,density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,surface,null,ui);
            if(display==null)throw new IOException();
        }else{
            // A MediaProjection grant permits only one virtual display.
            display.resize(currentWidth,currentHeight,density);display.setSurface(surface);
        }
    }
    private static byte[] bytes(ByteBuffer buf){
        if(buf==null)return EMPTY;
        ByteBuffer in=buf.duplicate();
        byte[] result=new byte[in.remaining()];in.get(result);return result;
    }
    private static byte[] join(byte[] a,byte[] b){
        if(a==null||a.length==0)return b;
        byte[] result=java.util.Arrays.copyOf(a,a.length+b.length);
        System.arraycopy(b,0,result,a.length,b.length);return result;
    }
    private final MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
    private void drain()throws IOException{
        int index=encoder.dequeueOutputBuffer(info,10000);
        if(index==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
            MediaFormat fmt=encoder.getOutputFormat();
            config=join(bytes(fmt.getByteBuffer("csd-0")),bytes(fmt.getByteBuffer("csd-1")));
        }
        if(index<0)return;
        byte[] frame;
        try{
            ByteBuffer buf=encoder.getOutputBuffer(index);
            if(buf==null||info.size<=0)return;
            buf.position(info.offset);buf.limit(info.offset+info.size);
            frame=bytes(buf);
        }finally{encoder.releaseOutputBuffer(index,false);}
        if((info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)!=0){config=frame;return;}
        boolean key=(info.flags&MediaCodec.BUFFER_FLAG_KEY_FRAME)!=0;
        send(key?'K':'V',key?join(config,frame):frame);
    }
    private void disconnect(){
        try{if(socket!=null)socket.close();}catch(IOException ignored){}
    }
    public void onDestroy(){
        closed=true;disconnect();
        if(projection!=null)projection.stop();
        if(message.startsWith("Показ на ПК")||message.startsWith("Подключение"))message="Показ завершён";
        running=false;stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
    }
}
