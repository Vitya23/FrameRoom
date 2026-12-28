package app.frameroom.companion;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** A foreground-only update of this app. No file path or intent comes from the WebView. */
@SuppressWarnings("deprecation")
public final class ApkUpdate {
    private static final int SETTINGS=85, MAX=16*1024*1024;
    private static final String ACTION="app.frameroom.companion.INSTALL.";
    private static WeakReference<ApkUpdate> receiving=new WeakReference<>(null);
    private final Activity owner;
    private final BooleanSupplier interactive,fullScreen;
    private final PackageManager packages;
    private Job job;
    private Runnable next;
    private AlertDialog dialog;

    private static final class Job {
        final File file;
        final long size;
        final String sha;
        final Consumer<String> done;
        String version,action;
        boolean settings;
        UpdateSession session;
        PendingIntent callback;
        Job(File file,long size,String sha,Consumer<String> done){
            this.file=file;this.size=size;this.sha=sha;this.done=done;
        }
    }

    ApkUpdate(Activity activity,BooleanSupplier interactive,BooleanSupplier fullScreen){
        this.fullScreen=fullScreen;
        owner=activity;this.interactive=interactive;packages=activity.getPackageManager();
    }
    boolean busy(){return job!=null;}

    // The caller creates a fresh File.createTempFile("fr-update-", ".apk", getCacheDir())
    // and closes it before transferring ownership here.
    private boolean ours(File file){
        return file!=null&&owner.getCacheDir().equals(file.getParentFile())&&
            file.getName().matches("fr-update-[a-zA-Z0-9_-]{1,120}\\.apk")&&
            !Files.isSymbolicLink(file.toPath())&&file.isFile();
    }
    void offer(File file,long size,String sha256,int target,Consumer<String> done){
        if(!ours(file)){done.accept("invalid");return;}
        if(job!=null){
            if(!file.equals(job.file))file.delete();
            done.accept("busy");return;
        }
        if(size<=0||size>MAX||target<1||sha256==null||!sha256.matches("[a-fA-F0-9]{64}")){
            file.delete();done.accept("invalid");return;
        }
        Job j=job=new Job(file,size,sha256,done);
        new Thread(()->{
            try{
                checkBytes(j,null);
                PackageInfo current=packages.getPackageInfo(owner.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
                PackageInfo apk=packages.getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
                String status=inspect(current,apk,owner.getPackageName(),target);
                if(status!=null){fail(j,status);return;}
                String name=apk.versionName;
                String label=name!=null&&name.matches("[0-9]+(?:\\.[0-9]+){1,3}")&&name.length()<=24?
                    name:"сборка "+apk.getLongVersionCode();
                owner.runOnUiThread(()->{
                    if(job!=j)return;
                    j.version=label;
                    foreground(()->prompt(j));
                });
            }catch(Exception invalid){fail(j,"invalid");}
        },"FrameRoom-Verify").start();
    }
    private static Signature onlySigner(PackageInfo info){
        if(info.signingInfo==null)return null;
        Signature[] signers=info.signingInfo.getApkContentsSigners();
        return signers!=null&&signers.length==1?signers[0]:null;
    }
    // The transport's hash checks completeness. Trust comes from the *installed*
    // package's current signer. Do not accept a key merely listed in its history.
    private static String inspect(PackageInfo current,PackageInfo apk,String name,int target){
        if(current==null||apk==null||apk.getLongVersionCode()!=target||!name.equals(current.packageName)||!name.equals(apk.packageName)||
           apk.splitNames!=null&&apk.splitNames.length!=0)return "invalid";
        Signature signer=onlySigner(current);
        if(signer==null||!signer.equals(onlySigner(apk)))return "invalid";
        if(apk.getLongVersionCode()==current.getLongVersionCode())return "current";
        return apk.getLongVersionCode()>current.getLongVersionCode()?null:"invalid";
    }
    // Check again while writing the actual bytes handed to PackageInstaller.
    private static void checkBytes(Job j,OutputStream to)throws Exception {
        if(j.file.length()!=j.size)throw new IOException();
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        long left=j.size;
        try(FileInputStream input=new FileInputStream(j.file)){
            byte[] buffer=new byte[65536];
            while(left>0){
                int count=input.read(buffer,0,(int)Math.min(left,buffer.length));
                if(count<=0)throw new IOException();
                hash.update(buffer,0,count);
                if(to!=null)to.write(buffer,0,count);
                left-=count;
            }
            if(input.read()!=-1)throw new IOException();
        }
        StringBuilder hex=new StringBuilder(64);
        for(byte b:hash.digest())hex.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
        if(!j.sha.equalsIgnoreCase(hex.toString()))throw new IOException();
    }

    private void foreground(Runnable action){next=action;resume();}
    void resume(){
        if(job==null||next==null||!interactive.getAsBoolean())return;
        Runnable action=next;next=null;
        try{action.run();}catch(RuntimeException failed){finish("unavailable");}
    }
    private void prompt(Job j){
        boolean allowed=packages.canRequestPackageInstalls();
        boolean keepCalls=allowed&&UpdateSession.canKeepCalls(fullScreen);
        String text="FrameRoom Mobile · "+j.version+"\n\nПодпись совпадает с установленным приложением. "+
            (allowed?"Android запросит подтверждение. При обновлении приложение закроется.":
                "Для обновления разрешите FrameRoom устанавливать приложения из этого источника. "+
                "Затем вернитесь и подтвердите обновление.");
        if(keepCalls)text+="\n\nПопросим Android сохранить включённые полноэкранные звонки.";
        dialog=new AlertDialog.Builder(owner)
            .setTitle(allowed?"Обновить FrameRoom?":"Разрешить установку?")
            .setMessage(text)
            .setNegativeButton("Отмена",(d,w)->{if(job==j)finish("cancelled");})
            .setOnCancelListener(d->{if(job==j)finish("cancelled");})
            .setPositiveButton(allowed?"Обновить":"Открыть настройки",(d,w)->{
                if(job!=j)return;
                dialog=null;
                if(allowed){prepare(j,keepCalls);return;}
                try{
                    j.settings=true;
                    owner.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:"+owner.getPackageName())),SETTINGS);
                }catch(RuntimeException unavailable){finish("permission");}
            }).show();
    }
    boolean result(int code){
        if(code!=SETTINGS)return false;
        Job j=job;
        if(j!=null&&j.settings){
            j.settings=false;
            foreground(()->{
                if(!packages.canRequestPackageInstalls()){finish("permission");return;}
                prompt(j);
            });
        }
        return true;
    }

    private void prepare(Job j,boolean keepCalls){
        new Thread(()->{
            int id=-1;
            try{
                PackageInstaller installer=packages.getPackageInstaller();
                UpdateSession update=UpdateSession.create(installer,owner.getPackageName(),j.size,keepCalls,fullScreen);
                id=update.id;
                try(PackageInstaller.Session session=installer.openSession(id);
                    OutputStream out=session.openWrite("base.apk",0,j.size)){
                    checkBytes(j,out);
                    session.fsync(out);
                }
                j.file.delete();
                owner.runOnUiThread(()->{
                    if(job!=j){abandon(owner,update.id);return;}
                    j.session=update;
                    foreground(()->commit(j));
                });
            }catch(Exception failed){
                if(id>=0)abandon(owner,id);
                fail(j,"unavailable");
            }
        },"FrameRoom-Install").start();
    }
    private void commit(Job j){
        if(!packages.canRequestPackageInstalls()){finish("permission");return;}
        if(!j.session.stillAllowed()){finish("cancelled");return;}
        j.action=ACTION+UUID.randomUUID();
        Intent address=new Intent(owner,Result.class).setAction(j.action);
        // PackageInstaller supplies status and the confirmation Intent. Android 15
        // rejects immutable receivers. Limit the capability to this private component.
        int flags=PendingIntent.FLAG_CANCEL_CURRENT|(Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
        j.callback=PendingIntent.getBroadcast(owner,j.session.id,address,flags);
        receiving=new WeakReference<>(this);
        try(PackageInstaller.Session session=packages.getPackageInstaller().openSession(j.session.id)){
            session.commit(j.callback.getIntentSender());
        }catch(Exception failure){finish("unavailable");}
    }

    public static final class Result extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent event){
            String action=event.getAction();
            if(action==null||!action.startsWith(ACTION))return;
            int id=event.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
            int status=event.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
            ApkUpdate target=receiving.get();
            Job j=target==null?null:target.job;
            if(id<0||j==null||j.session==null||j.session.id!=id||!action.equals(j.action)){
                // The process or original page disappeared. Never open an installer
                // from the background or after an unrelated activity relaunch.
                if(id>=0&&status==PackageInstaller.STATUS_PENDING_USER_ACTION)abandon(context,id);
                return;
            }
            if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
                target.foreground(()->{
                    if(!j.session.stillAllowed()){target.finish("cancelled");return;}
                    Intent confirm=event.getParcelableExtra(Intent.EXTRA_INTENT);
                    if(confirm==null){target.finish("unavailable");return;}
                    target.owner.startActivity(confirm);
                });
                return;
            }
            target.finish(status==PackageInstaller.STATUS_SUCCESS?"installed":
                status==PackageInstaller.STATUS_FAILURE_ABORTED?"cancelled":
                status==PackageInstaller.STATUS_FAILURE_BLOCKED?"permission":"unavailable");
        }
    }

    private static void abandon(Context context,int id){
        try{context.getPackageManager().getPackageInstaller().abandonSession(id);}
        catch(RuntimeException alreadyClosed){}
    }
    private void fail(Job j,String status){
        owner.runOnUiThread(()->{if(job==j)finish(status);});
    }
    void interruptForCall(){if(job!=null)finish("busy");}
    void reset(){finish(null);}
    private void finish(String status){
        Job j=job;
        if(j==null)return;
        job=null;next=null;
        if(receiving.get()==this)receiving.clear();
        if(dialog!=null){dialog.dismiss();dialog=null;}
        if(j.callback!=null)j.callback.cancel();
        if(j.session!=null&&!"installed".equals(status))abandon(owner,j.session.id);
        j.file.delete();
        if(status!=null)j.done.accept(status);
    }
}
