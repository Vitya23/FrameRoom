package app.frameroom.companion;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.mesh.RoomTransport.event;

/** Call-scoped routing. Never set a stream volume, default system device or microphone mute. */
@SuppressWarnings("deprecation")
final class CallAudioRoutes {
    private final AudioManager manager;
    private final SharedPreferences prefs;
    private final PowerManager.WakeLock earLock;
    private boolean audioOnly,legacyHearingAid;
    private final Consumer<JSONObject> reply;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final boolean modern=Build.VERSION.SDK_INT>=31;
    private boolean active,watching,registered,modeOwned,routeOwned,oldSpeaker,sco;
    private String selected="",pending="";
    private Runnable removeListener;
    private final Runnable timeout=()->{
        if(active&&!pending.isEmpty())refresh(true);
    };
    private final AudioDeviceCallback callback=new AudioDeviceCallback(){
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added){refresh(false);}
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed){refresh(false);}
    };

    CallAudioRoutes(Context context,Consumer<JSONObject> sink){
        manager=context.getSystemService(AudioManager.class);
        earLock=proximityLock(context);
        prefs=context.getSharedPreferences("call-output",Context.MODE_PRIVATE);
        reply=sink;
    }
    private static PowerManager.WakeLock proximityLock(Context context){
        try{
            PowerManager pm=context.getSystemService(PowerManager.class);
            int level=PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK;
            if(pm!=null&&pm.isWakeLockLevelSupported(level)){
                PowerManager.WakeLock lock=pm.newWakeLock(level,"FrameRoom:CallProximity");
                lock.setReferenceCounted(false);
                return lock;
            }
        }catch(RuntimeException unavailable){/* Optional hardware. */}
        return null;
    }
    // The OS turns the display off and back on. Never force a screen wake,
    // poll the sensor or retain the lock while another output is being selected.
    private void proximity(boolean on){
        if(earLock==null)return;
        try{
            if(on&&!earLock.isHeld())earLock.acquire();
            else if(!on&&earLock.isHeld())earLock.release();
        }catch(RuntimeException unavailable){/* Routing must still work. */}
    }
    // Isolate listener types absent from Android 10 and 11.
    private static class Modern {
        static Runnable listen(AudioManager manager,Handler ui,Runnable update){
            AudioManager.OnCommunicationDeviceChangedListener listener=device->update.run();
            manager.addOnCommunicationDeviceChangedListener(ui::post,listener);
            return ()->manager.removeOnCommunicationDeviceChangedListener(listener);
        }
    }
    private static String kind(AudioDeviceInfo d){
        switch(d.getType()){
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE:return "phone";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:return "speaker";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:return "wired";
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_USB_DEVICE:return "usb";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER:return "bluetooth";
            case AudioDeviceInfo.TYPE_HEARING_AID:return "aid";
            default:return "other";
        }
    }
    private String id(AudioDeviceInfo device){
        if(device==null)return "";
        String type=kind(device);
        if(!modern||"phone".equals(type)||"speaker".equals(type))return type;
        return type+"."+device.getId();
    }
    private Map<String,AudioDeviceInfo> devices(){
        Map<String,AudioDeviceInfo> out=new LinkedHashMap<>();
        List<AudioDeviceInfo> list=modern?manager.getAvailableCommunicationDevices():
            Arrays.asList(manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS));
        legacyHearingAid=false;
        for(AudioDeviceInfo d:list){
            if(!d.isSink())continue;
            String key=id(d);
            // Older Android cannot identify the active hearing-aid route.
            if(!modern&&"aid".equals(key))legacyHearingAid=true;
            if(!modern&&("other".equals(key)||"aid".equals(key)||
                "bluetooth".equals(key)&&!manager.isBluetoothScoAvailableOffCall()))continue;
            out.put(key,d);
        }
        // Legacy Android only offers speaker, SCO and the system's default
        // private output. It cannot force the earpiece over a plugged cable.
        if(!modern&&(out.containsKey("wired")||out.containsKey("usb")))out.remove("phone");
        if(!modern&&out.containsKey("usb"))out.remove("wired");
        return out;
    }
    private String actual(Map<String,AudioDeviceInfo> out){
        if(!active)return "";
        if(modern)return id(manager.getCommunicationDevice());
        if(manager.isBluetoothScoOn())return "bluetooth";
        if(manager.isSpeakerphoneOn())return "speaker";
        for(String type:new String[]{"usb","wired","phone"})if(out.containsKey(type))return type;
        return "";
    }
    private void observe(){
        if(active||watching){
            if(registered)return;
            manager.registerAudioDeviceCallback(callback,ui);registered=true;
            if(modern)removeListener=Modern.listen(manager,ui,()->refresh(false));
        }else{
            if(registered){manager.unregisterAudioDeviceCallback(callback);registered=false;}
            if(removeListener!=null){removeListener.run();removeListener=null;}
        }
    }
    void watch(boolean on){
        watching=on;
        try{observe();if(on)refresh(false);}catch(RuntimeException unavailable){error();}
    }
    boolean active(){return active;}
    void call(boolean on,boolean audioConversation){
        if(!on){release();return;}
        if(active){
            if(audioOnly!=audioConversation){
                audioOnly=audioConversation;
                if(audioOnly)refresh(false);else proximity(false);
            }
            return;
        }
        active=true;audioOnly=audioConversation;
        try{
            oldSpeaker=manager.isSpeakerphoneOn();
            if(manager.getMode()==AudioManager.MODE_NORMAL){
                manager.setMode(AudioManager.MODE_IN_COMMUNICATION);modeOwned=true;
            }
            observe();
            String key=prefs.getString("route","");
            choose(devices().containsKey(key)?key:"",false);
        }catch(RuntimeException unavailable){error();}
    }
    void choose(String key,boolean save){
        if(!active&&!save)return;
        try{
            AudioDeviceInfo device=devices().get(key);
            if(!key.isEmpty()&&device==null){refresh(false,"removed");return;}
            if(active){
                clear();
                if(device!=null){
                    if(modern){
                        if(!manager.setCommunicationDevice(device)){refresh(false,"failed");return;}
                    }else{
                        manager.setSpeakerphoneOn("speaker".equals(key));routeOwned=true;
                        if("bluetooth".equals(key)){
                            manager.startBluetoothSco();sco=true;manager.setBluetoothScoOn(true);
                        }
                    }
                    routeOwned=true;selected=pending=key;
                    ui.postDelayed(timeout,15000);
                }
            }
            if(save)prefs.edit().putString("route",key).apply();
            refresh(false);
        }catch(RuntimeException unavailable){clear();error();}
    }
    private void refresh(boolean expired){refresh(expired,"");}
    private void refresh(boolean expired,String problem){
        if(!active&&!watching)return;
        try{
            Map<String,AudioDeviceInfo> out=devices();
            String current=actual(out);
            if(!pending.isEmpty()&&current.equals(pending)){
                pending="";ui.removeCallbacks(timeout);
            }
            if(!selected.isEmpty()&&!out.containsKey(selected)||expired&&!pending.isEmpty()){
                problem=expired?"failed":"removed";
                clear();current=actual(out);
            }
            proximity(active&&audioOnly&&pending.isEmpty()&&!legacyHearingAid&&
                "phone".equals(current)&&out.containsKey("phone"));
            JSONArray rows=new JSONArray();
            for(Map.Entry<String,AudioDeviceInfo> e:out.entrySet()){
                if(rows.length()>=32)break;
                rows.put(event(kind(e.getValue()),"id",e.getKey()));
            }
            reply.accept(event("callRoutes","devices",rows,"active",active,"current",current,
                "saved",prefs.getString("route",""),"selected",selected,"pending",pending,"error",problem));
        }catch(RuntimeException unavailable){error();}
    }
    private void error(){
        proximity(false);
        reply.accept(event("callRoutes","error","failed"));
    }
    private void clear(){
        proximity(false);
        ui.removeCallbacks(timeout);selected=pending="";
        if(sco){
            try{manager.setBluetoothScoOn(false);}catch(RuntimeException ignored){}
            try{manager.stopBluetoothSco();}catch(RuntimeException ignored){}
            sco=false;
        }
        if(routeOwned)try{
            if(modern)manager.clearCommunicationDevice();
            else manager.setSpeakerphoneOn(oldSpeaker);
        }catch(RuntimeException ignored){}
        routeOwned=false;
    }
    private void release(){
        active=false;audioOnly=false;
        clear();
        if(modeOwned)try{manager.setMode(AudioManager.MODE_NORMAL);}catch(RuntimeException ignored){}
        modeOwned=false;
        try{observe();}catch(RuntimeException ignored){}
    }
    void reset(){watching=false;release();}
}
