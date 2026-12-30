'use strict';
// Run the real routing controller against a deterministic Android audio
// service. No phone, device access, profile storage or system audio changes.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-routes-'));
const files=[];
function source(name,body){
 const file=path.join(dir,name+'.java');files.push(file);
 fs.writeFileSync(file,body);
}
function run(name,args){
 const exe=process.platform==='win32'?name+'.exe':name;
 execFileSync(process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',exe):exe,args,
  {stdio:'inherit',windowsHide:true});
}
try{
 source('Build','package android.os; public class Build {public static class VERSION {public static int SDK_INT;}}');
 source('Looper','package android.os; public class Looper {public static Looper getMainLooper(){return null;}}');
 source('Handler',`package android.os;
 public class Handler {
  public static Runnable delayed;
  public Handler(Looper ignored){}
  public boolean post(Runnable f){f.run();return true;}
  public void postDelayed(Runnable f,long ms){delayed=f;}
  public void removeCallbacks(Runnable f){if(f==delayed)delayed=null;}
 }`);
 source('PowerManager',`package android.os;
 public class PowerManager {
  public static final int PROXIMITY_SCREEN_OFF_WAKE_LOCK=32;
  public boolean supported=true,denied;
  public final WakeLock lock=new WakeLock();
  public boolean isWakeLockLevelSupported(int n){assert n==32;return supported;}
  public WakeLock newWakeLock(int n,String name){assert supported&&n==32;return lock;}
  public class WakeLock {
   boolean held,counted=true;
   public int starts,stops;
   public void setReferenceCounted(boolean value){counted=value;}
   public void acquire(){
    assert !counted&&!held;
    if(denied)throw new SecurityException();
    starts++;held=true;
   }
   public void release(){assert held;stops++;held=false;}
   public boolean isHeld(){return held;}
  }
 }`);
 source('SharedPreferences',`package android.content;
 public class SharedPreferences {
  String value="";
  public String getString(String k,String d){return value;}
  public SharedPreferences edit(){return this;}
  public SharedPreferences putString(String k,String v){value=v;return this;}
  public void apply(){}
 }`);
 source('Context',`package android.content;
 public class Context {
  public static final int MODE_PRIVATE=0;
  public final android.media.AudioManager manager=new android.media.AudioManager();
  public final android.os.PowerManager power=new android.os.PowerManager();
  public final SharedPreferences prefs=new SharedPreferences();
  public SharedPreferences getSharedPreferences(String k,int m){return prefs;}
  public <T>T getSystemService(Class<T> t){return t.cast(t==android.os.PowerManager.class?power:manager);}
 }`);
 source('JSONObject','package org.json; public class JSONObject extends java.util.HashMap<String,Object>{}');
 source('JSONArray','package org.json; public class JSONArray extends java.util.ArrayList<Object>{public int length(){return size();}public void put(Object v){add(v);}}');
 source('RoomTransport',`package app.frameroom.mesh;
 import org.json.JSONObject;
 public class RoomTransport {
  public static JSONObject event(String type,Object...args){
   JSONObject m=new JSONObject();m.put("type",type);
   for(int i=0;i<args.length;i+=2)m.put((String)args[i],args[i+1]);return m;
  }
 }`);
 source('AudioDeviceCallback',`package android.media;
 public class AudioDeviceCallback {
  public void onAudioDevicesAdded(AudioDeviceInfo[] devices){}
  public void onAudioDevicesRemoved(AudioDeviceInfo[] devices){}
 }`);
 source('AudioDeviceInfo',`package android.media;
 public class AudioDeviceInfo {
  public static final int TYPE_BUILTIN_EARPIECE=1, TYPE_BUILTIN_SPEAKER=2, TYPE_WIRED_HEADSET=3,
    TYPE_WIRED_HEADPHONES=4, TYPE_USB_HEADSET=22, TYPE_USB_DEVICE=11, TYPE_BLUETOOTH_SCO=7,
    TYPE_BLE_HEADSET=26, TYPE_BLE_SPEAKER=27, TYPE_HEARING_AID=23;
  final int type;
  public AudioDeviceInfo(int type){this.type=type;}
  public int getType(){return type;}
  public int getId(){return type+40;}
  public boolean isSink(){return true;}
 }`);
 source('AudioManager',`package android.media;
 import java.util.*;
 import java.util.concurrent.Executor;
 public class AudioManager {
  public static final int GET_DEVICES_OUTPUTS=2,MODE_NORMAL=0,MODE_IN_COMMUNICATION=3;
  public List<AudioDeviceInfo> list=new ArrayList<>();
  public AudioDeviceInfo current;
  public boolean fail,slow,sco,loud;
  public int mode,cleared;
  public AudioDeviceCallback watch;
  public interface OnCommunicationDeviceChangedListener{void onCommunicationDeviceChanged(AudioDeviceInfo d);}
  public OnCommunicationDeviceChangedListener listener;
  public int getMode(){return mode;}
  public void setMode(int v){mode=v;}
  public boolean isSpeakerphoneOn(){return loud;}
  public void setSpeakerphoneOn(boolean on){loud=on;}
  public boolean isBluetoothScoAvailableOffCall(){return true;}
  public boolean isBluetoothScoOn(){return sco;}
  public void startBluetoothSco(){sco=true;}
  public void stopBluetoothSco(){sco=false;}
  public void setBluetoothScoOn(boolean on){sco=on;}
  public void registerAudioDeviceCallback(AudioDeviceCallback cb,android.os.Handler h){watch=cb;}
  public void unregisterAudioDeviceCallback(AudioDeviceCallback cb){assert watch==cb;watch=null;}
  public void addOnCommunicationDeviceChangedListener(Executor ex,OnCommunicationDeviceChangedListener cb){listener=cb;}
  public void removeOnCommunicationDeviceChangedListener(OnCommunicationDeviceChangedListener cb){assert listener==cb;listener=null;}
  public List<AudioDeviceInfo> getAvailableCommunicationDevices(){assert android.os.Build.VERSION.SDK_INT>=31;return list;}
  public AudioDeviceInfo[] getDevices(int type){assert android.os.Build.VERSION.SDK_INT<31;return list.toArray(new AudioDeviceInfo[0]);}
  public AudioDeviceInfo getCommunicationDevice(){return current;}
  public boolean setCommunicationDevice(AudioDeviceInfo d){assert list.contains(d);if(fail)return false;if(!slow)current=d;return true;}
  public void clearCommunicationDevice(){cleared++;current=list.get(0);}
 }`);
 source('CheckRoutes',`package app.frameroom.companion;
 import android.content.Context;
 import android.media.*;
 import android.os.*;
 import org.json.JSONObject;
 public class CheckRoutes {
  static JSONObject last;
  static void test(int api){
   Build.VERSION.SDK_INT=api;
   Context context=new Context();AudioManager a=context.manager;
   for(int type:new int[]{1,2,7})a.list.add(new AudioDeviceInfo(type));
   CallAudioRoutes r=new CallAudioRoutes(context,m->last=m);
   r.watch(true);r.choose("speaker",true);r.watch(false);
   assert a.mode==0&&a.watch==null&&!a.loud&&a.current==null;
   PowerManager.WakeLock lock=context.power.lock;
   r.call(true,true);assert a.mode==3&&a.watch!=null&&!lock.isHeld();
   assert "speaker".equals(last.get("current"));
   String bt=api>=31?"bluetooth.47":"bluetooth";
   r.choose(bt,false);assert bt.equals(last.get("current"))&&!lock.isHeld();
   assert "speaker".equals(last.get("saved"));
   a.list.remove(2);a.watch.onAudioDevicesRemoved(null);
   assert "removed".equals(last.get("error"))&&!a.sco&&"".equals(last.get("selected"));
   r.choose(bt,false);assert "removed".equals(last.get("error"))&&lock.isHeld();
   if(api>=31){
    a.fail=true;r.choose("speaker",false);assert "failed".equals(last.get("error"));
    a.fail=false;a.slow=true;r.choose("speaker",false);
    assert "speaker".equals(last.get("pending"))&&!lock.isHeld();Handler.delayed.run();
    assert "failed".equals(last.get("error"))&&Handler.delayed==null&&lock.isHeld();
    r.choose("speaker",false);a.current=a.list.get(1);a.listener.onCommunicationDeviceChanged(a.current);
    assert Handler.delayed==null&&"speaker".equals(last.get("current"));
   }else{
    a.list.add(new AudioDeviceInfo(3));a.watch.onAudioDevicesAdded(null);
    r.choose("phone",false);assert "removed".equals(last.get("error"));
    r.choose("wired",false);assert "wired".equals(last.get("current"));
   }
   assert !lock.isHeld();
   r.call(false,false);r.reset();
   assert !a.sco&&!a.loud&&a.mode==0&&a.watch==null&&a.listener==null&&Handler.delayed==null;
   if(api>=31)assert a.cleared>0;
  }
  static void proximity(int api,boolean supported,boolean denied){
   Build.VERSION.SDK_INT=api;
   Context c=new Context();AudioManager a=c.manager;
   c.power.supported=supported;c.power.denied=denied;
   PowerManager.WakeLock lock=c.power.lock;
   boolean available=supported&&!denied;
   AudioDeviceInfo ear=new AudioDeviceInfo(1),speaker=new AudioDeviceInfo(2),usb=new AudioDeviceInfo(22);
   a.list.add(ear);a.list.add(speaker);a.current=ear;
   CallAudioRoutes r=new CallAudioRoutes(c,m->last=m);
   r.watch(true);r.call(true,false); // Settings, ringing and connecting.
   assert !lock.isHeld()&&r.active();
   r.call(true,true);r.call(true,true);a.watch.onAudioDevicesAdded(null);
   assert lock.isHeld()==available&&lock.starts==(available?1:0);
   r.choose("speaker",false);assert !lock.isHeld()&&"speaker".equals(last.get("current"));
   r.call(true,false);r.call(true,true);
   assert !lock.isHeld()&&"speaker".equals(last.get("selected"));
   r.choose("phone",false);assert lock.isHeld()==available;
   r.call(true,false);assert !lock.isHeld()&&a.mode==3; // Camera or screen sharing.
   r.call(true,true);assert lock.isHeld()==available;
   a.list.add(usb);a.current=usb;a.watch.onAudioDevicesAdded(null);
   assert !lock.isHeld();
   a.list.remove(usb);a.current=ear;a.watch.onAudioDevicesRemoved(null);
   assert lock.isHeld()==available;
   if(api>=31){
    a.current=null;a.listener.onCommunicationDeviceChanged(null);assert !lock.isHeld();
    a.current=ear;a.listener.onCommunicationDeviceChanged(ear);assert lock.isHeld()==available;
   }else{
    AudioDeviceInfo aid=new AudioDeviceInfo(23);
    a.list.add(aid);a.watch.onAudioDevicesAdded(null);assert !lock.isHeld();
    a.list.remove(aid);a.watch.onAudioDevicesRemoved(null);assert lock.isHeld()==available;
   }
   r.call(false,false);a.watch.onAudioDevicesAdded(null);
   assert !r.active()&&!lock.isHeld()&&a.mode==0;
   r.call(true,true);assert lock.isHeld()==available;
   r.reset();assert !lock.isHeld()&&lock.starts==lock.stops&&a.watch==null;
  }
  public static void main(String[] args){
   for(int api:new int[]{29,30,31,35}){
    test(api);
    proximity(api,true,false);proximity(api,false,false);proximity(api,true,true);
   }
   System.out.println("PASS proximity only during connected earpiece audio, automatic USB, camera, no hardware, denied, hangup and reset");
   System.out.println("PASS native routes API 29/30/31/35, idle preference, SCO, wired, unplug, failure, timeout, callbacks and teardown");
  }
 }`);
 files.push(path.resolve(__dirname,'../mobile-android/src/CallAudioRoutes.java'));
 run('javac',['--release','11','-encoding','UTF-8','-d',dir,...files]);
 run('java',['-ea','-cp',dir,'app.frameroom.companion.CheckRoutes']);
}finally{
 if(path.dirname(dir)===path.resolve(os.tmpdir())&&/^frameroom-routes-\w{6}$/.test(path.basename(dir)))
  fs.rmSync(dir,{recursive:true,force:true});
}
