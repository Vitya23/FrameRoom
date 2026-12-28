'use strict';
// Real update and receipt code on the JVM. Only Android framework APIs are
// simulated. The "APK" is a few test bytes, never installed or sent anywhere.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const stubs={
 'android.Manifest':`public class Manifest {public static class permission {
  public static final String USE_FULL_SCREEN_INTENT="android.permission.USE_FULL_SCREEN_INTENT";
 }}`,
 'android.os.Build':'public class Build {public static class VERSION {public static int SDK_INT=34;}}',
 'android.net.Uri':'public class Uri {public static Uri parse(String s){return new Uri();}}',
 'android.provider.Settings':'public class Settings {public static final String ACTION_MANAGE_UNKNOWN_APP_SOURCES="settings";}',
 'android.content.SharedPreferences':`public class SharedPreferences {
  private final java.util.HashMap<String,Object> data=new java.util.HashMap<>();
  public String getString(String k,String d){return (String)data.getOrDefault(k,d);}
  public boolean getBoolean(String k,boolean d){return (boolean)data.getOrDefault(k,d);}
  public int getInt(String k,int d){return (int)data.getOrDefault(k,d);}
  public Editor edit(){return new Editor();}
  public class Editor {
   public Editor putString(String k,String v){data.put(k,v);return this;}
   public Editor putInt(String k,int v){data.put(k,v);return this;}
   public Editor putBoolean(String k,boolean v){data.put(k,v);return this;}
   public Editor remove(String k){data.remove(k);return this;}
   public void apply(){}
  }
 }`,
 'android.content.Context':`public class Context {
  public static final int MODE_PRIVATE=0;
  private static final SharedPreferences data=new SharedPreferences();
  public SharedPreferences getSharedPreferences(String key,int mode){assert mode==0;return data;}
  public final android.content.pm.PackageManager manager=new android.content.pm.PackageManager();
  public android.content.pm.PackageManager getPackageManager(){return manager;}
  public String getPackageName(){return "app.frameroom.companion";}
 }`,
 'android.content.Intent':`public class Intent {
  public String action;
  public int session,status;
  public Intent confirm;
  public Intent(){}
  public Intent(Context c,Class<?> target){}
  public Intent(String action,android.net.Uri uri){}
  public Intent setAction(String key){action=key;return this;}
  public String getAction(){return action;}
  public int getIntExtra(String name,int d){return name.equals("id")?session:status;}
  public Intent getParcelableExtra(String name){return confirm;}
  public static final String EXTRA_INTENT="confirm";
 }`,
 'android.content.BroadcastReceiver':'public abstract class BroadcastReceiver {public abstract void onReceive(Context c,Intent i);}',
 'android.app.Activity':`import android.content.Intent;
 public class Activity extends android.content.Context {
  public final java.util.concurrent.BlockingQueue<Runnable> ui=new java.util.concurrent.LinkedBlockingQueue<>();
  public void runOnUiThread(Runnable task){ui.add(task);}
  public int confirmations,settings;
  public void startActivity(Intent intent){confirmations++;}
  public void startActivityForResult(Intent intent,int code){settings++;}
  public java.io.File getCacheDir(){return new java.io.File(System.getProperty("java.io.tmpdir"));}
 }`,
 'android.app.AlertDialog':`public class AlertDialog {
  public static Runnable positive,negative;
  public void dismiss(){}
  public interface Click {void onClick(Object d,int w);}
  public interface Cancel {void onCancel(Object d);}
  public static class Builder{
   public Builder(Activity a){}
   public Builder setTitle(String text){return this;}
   public Builder setMessage(String text){return this;}
   public Builder setNegativeButton(String title,Click c){negative=()->c.onClick(null,0);return this;}
   public Builder setPositiveButton(String title,Click c){positive=()->c.onClick(null,0);return this;}
   public Builder setOnCancelListener(Cancel c){return this;}
   public AlertDialog show(){return new AlertDialog();}
  }
 }`,
 'android.app.PendingIntent':`import android.content.Intent;
 public class PendingIntent {
  public static final int FLAG_CANCEL_CURRENT=1,FLAG_MUTABLE=2;
  private Intent event;
  public static PendingIntent getBroadcast(Activity a,int id,Intent i,int flags){
   assert flags==3;i.session=id;PendingIntent p=new PendingIntent();p.event=i;return p;
  }
  public Intent getIntentSender(){return event;}
  public void cancel(){}
 }`,
 'android.content.pm.ApplicationInfo':`public class ApplicationInfo {
  public static final int FLAG_DEBUGGABLE=2,FLAG_TEST_ONLY=256;
  public int flags;
 }`,
 'android.content.pm.Signature':'public class Signature {}',
 'android.content.pm.PackageInfo':`public class PackageInfo {
  public long code=31;
  public long getLongVersionCode(){return code;}
  public String versionName="0.4.14",packageName="app.frameroom.companion";
  public String[] splitNames;
  public ApplicationInfo applicationInfo=new ApplicationInfo();
  public static final Signature cert=new Signature();
  public final static class Signing {
   public Signature[] certificates={cert};
   public Signature[] getApkContentsSigners(){return certificates;}
  }
  public Signing signingInfo=new Signing();
 }`,
 'android.content.pm.PackageManager':`public class PackageManager {
  public static final int GET_SIGNING_CERTIFICATES=1;
  public PackageInfo current=new PackageInfo(),archive=new PackageInfo();
  public boolean allowed=true;
  public PackageManager(){current.code=30;}
  public PackageInfo getPackageInfo(String name,int flags){assert flags==1;return current;}
  public PackageInfo getPackageArchiveInfo(String file,int flags){assert flags==1;return archive;}
  public boolean canRequestPackageInstalls(){return allowed;}
  public final PackageInstaller pm=new PackageInstaller();
  public PackageInstaller getPackageInstaller(){return pm;}
 }`,
 'android.content.pm.PackageInstaller':`import android.content.Intent;
 public class PackageInstaller {
  public static final int STATUS_PENDING_USER_ACTION=-1,STATUS_SUCCESS=0,STATUS_FAILURE=1,
   STATUS_FAILURE_BLOCKED=2,STATUS_FAILURE_ABORTED=3,STATUS_FAILURE_INVALID=4,STATUS_FAILURE_STORAGE=6;
  public static final String EXTRA_SESSION_ID="id",EXTRA_STATUS="status";
  public int attempts,abandoned,commits;
  public Intent event;
  public int createSession(SessionParams p) throws java.io.IOException {
   assert p.action==1&&p.bytes>0&&p.name.equals("app.frameroom.companion");return ++attempts;
  }
  public void abandonSession(int id){abandoned++;}
  public Session openSession(int id){return new Session();}
  public static class SessionParams {
   public static final int MODE_FULL_INSTALL=1,USER_ACTION_REQUIRED=1,PERMISSION_STATE_GRANTED=1;
   public int action;public String name;public long bytes;
   public SessionParams(int mode){assert mode==1;}
   public void setAppPackageName(String n){name=n;}
   public void setSize(long n){bytes=n;}
   public void setRequireUserAction(int n){action=n;}
   public void setPermissionState(String permission,int state){}
  }
  public class Session implements AutoCloseable {
   public java.io.OutputStream openWrite(String n,long off,long size){return new java.io.ByteArrayOutputStream();}
   public void fsync(java.io.OutputStream out){}
   public void close(){}
   public void commit(Intent i){event=i;commits++;}
  }
 }`
};
const cache=path.resolve(os.tmpdir()),dir=fs.mkdtempSync(path.join(cache,'frameroom-apk-check-'));
function run(cmd,args){
 const exe=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',cmd+(process.platform==='win32'?'.exe':'')):cmd;
 execFileSync(exe,args,{stdio:'inherit',windowsHide:true,timeout:30000});
}
try{
 const files=Object.entries(stubs).map(([name,body])=>{
  const pos=name.lastIndexOf('.'),p=path.join(dir,name.slice(pos+1)+'.java');
  fs.writeFileSync(p,'package '+name.slice(0,pos)+'; '+body+'\n');return p;
 });
 const client=path.join(__dirname,'../mobile-android/src');
 run('javac',['-encoding','UTF-8','--release','11','-proc:none','-d',dir,...files,
  path.join(client,'ApkUpdate.java'),path.join(client,'UpdateSession.java'),path.join(__dirname,'ApkInstallTest.java')]);
 run('java',['-ea','-Djava.io.tmpdir='+dir,'-cp',dir,'app.frameroom.companion.ApkInstallTest']);
}finally{
 if(path.dirname(dir)===cache&&path.basename(dir).startsWith('frameroom-apk-check-'))
  fs.rmSync(dir,{recursive:true,force:true});
}
