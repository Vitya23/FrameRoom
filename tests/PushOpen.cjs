'use strict';
// Compile the original Activity against a tiny local lifecycle and a manual
// main looper. No Android SDK, emulator, network or real-time sleep.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');

function run(tool,args){
 const bin=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',bin):bin;
 const r=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(tool+' failed with status '+r.status);
}
const stubs={
 'android.os.Bundle':'',
 'android.os.Looper':'public static Looper getMainLooper(){return new Looper();}',
 'android.os.SystemClock':'public static long elapsedRealtime(){return Handler.now;}',
 'android.os.Handler':`
  private static final java.util.TreeMap<Long,java.util.List<Runnable>> jobs=new java.util.TreeMap<>();
  static long now;
  public Handler(Looper looper){}
  public boolean postDelayed(Runnable task,long delay){
   jobs.computeIfAbsent(now+delay,k->new java.util.ArrayList<>()).add(task);return true;
  }
  public void removeCallbacks(Runnable task){for(var group:jobs.values())group.removeIf(item->item==task);}
  public static void advance(long delta){
   long end=now+delta;
   while(!jobs.isEmpty()&&jobs.firstKey()<=end){
    now=jobs.firstKey();
    for(Runnable job:jobs.pollFirstEntry().getValue())job.run();
   }
   now=end;
  }
  public static boolean idle(){return jobs.values().stream().allMatch(java.util.List::isEmpty);}
 `,
 'android.content.Intent':`
  private final String action,id;
  public Intent(String action,String id){this.action=action;this.id=id;}
  public String getAction(){return action;}
  public String getIdentifier(){return id;}
 `,
 'android.app.KeyguardManager':`
  public boolean keyguard,device;
  public boolean isKeyguardLocked(){return keyguard;}
  public boolean isDeviceLocked(){return device;}
 `,
 'android.content.Context':`
  public final android.app.KeyguardManager keys=new android.app.KeyguardManager();
  public <T>T getSystemService(Class<T> type){return type.cast(keys);}
 `,
 'android.view.Gravity':'public static final int CENTER=17;',
 'android.view.WindowManager':'public static class LayoutParams {public static final int FLAG_SECURE=8192;}',
 'android.view.Window':'public int flags; public void addFlags(int value){flags|=value;}',
 'android.widget.TextView':`
  public TextView(android.content.Context context){}
  public void setGravity(int value){}
  public void setBackgroundColor(int value){}
  public void setTextColor(int value){}
  public void setTextSize(int value){}
  public void setText(String value){}
 `,
 'android.app.Activity':`
  private final android.view.Window window=new android.view.Window();
  public android.view.Window getWindow(){return window;}
  public void setContentView(android.widget.TextView view){}
  private android.content.Intent intent;
  private boolean focused,finished,destroyed;
  public android.content.Intent getIntent(){return intent;}
  public void setIntent(android.content.Intent value){intent=value;}
  public boolean hasWindowFocus(){return focused;}
  public boolean isFinishing(){return finished;}
  public boolean isDestroyed(){return destroyed;}
  public void finish(){finished=true;}
  protected void onCreate(android.os.Bundle state){}
  protected void onResume(){}
  protected void onPause(){}
  protected void onNewIntent(android.content.Intent value){}
  protected void onDestroy(){destroyed=true;}
  public void focus(boolean value){focused=value;onWindowFocusChanged(value);}
  public void onWindowFocusChanged(boolean value){}
 `
};
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-open-'));
try{
 const files=Object.entries(stubs).map(([type,body])=>{
  const name=type.slice(type.lastIndexOf('.')+1),pkg=type.slice(0,type.lastIndexOf('.'));
  const parent=name==='Activity'?' extends android.content.Context':'';
  const file=path.join(temp,name+'.java');
  fs.writeFileSync(file,`package ${pkg}; public class ${name}${parent} {${body}}\n`);
  return file;
 });
 const probe=path.join(temp,'PushOpenTest.java');
 fs.writeFileSync(probe,fs.readFileSync(path.join(__dirname,'PushOpenTest.java'),'utf8')
  .replace('void tapped(Activity page,String handle){taps.add(handle);}',
   'void tapped(Activity page,String handle,String action){taps.add("message".equals(action)?handle:action+"-"+handle);}'));
 run('javac',['--release','11','-encoding','UTF-8','-proc:none','-d',temp,...files,
  path.join(__dirname,'../mobile-android/firebase-src/PushCodec.java'),
  path.join(__dirname,'../mobile-android/firebase-src/PushOpen.java'),probe,path.join(__dirname,'PushMissedOpenTest.java')]);
 run('java',['-ea','-cp',temp,'app.frameroom.companion.PushOpenTest']);
 run('java',['-ea','-cp',temp,'app.frameroom.companion.PushMissedOpenTest']);
}finally{fs.rmSync(temp,{recursive:true,force:true});}
