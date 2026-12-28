package app.frameroom.mesh;

import java.net.InetAddress;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Standalone test process only. The ticket goes into the private adb pipe.
 * No app data, no external listener, no real friends or profile credentials. */
public final class UsbHost {
    private static RoomHost host;
    private static final CountDownLatch done=new CountDownLatch(1);
    private static int count;
    private static volatile boolean ok;
    private static void event(JSONObject event,Runnable consumed){
        try{
            String type=event.optString("type");
            int epoch=event.optInt("epoch");
            switch(type){
                case "ticket":
                    System.out.println("TEST "+event.optString("ticket"));
                    break;
                case "open":
                    System.out.println("OPEN");
                    if(epoch!=1||!"L".equals(event.optString("mode")))throw new AssertionError();
                    host.rotate(epoch,"f".repeat(64));
                    break;
                case "rotated":
                    host.confirm(epoch);
                    if(!host.connected()||host.ticketForCopy()!=null)throw new AssertionError();
                    break;
                case "data":
                    String data=event.optString("data");
                    if(!host.connected())throw new AssertionError();
                    if("END".equals(data)){
                        if(count!=33)throw new AssertionError();
                        ok=true;done.countDown();break;
                    }
                    if(!data.equals(count==32?"z".repeat(32768):"probe_"+count))throw new AssertionError();
                    host.send(epoch,data);count++;
                    break;
                case "closed":
                case "lost":done.countDown();break;
            }
        }catch(Throwable failure){done.countDown();}
        finally{if(consumed!=null)consumed.run();}
    }
    public static void main(String[] args)throws Exception{
        InetAddress loopback=InetAddress.getByAddress(new byte[]{127,0,0,1});
        host=new RoomHost("abcd5678",Collections.singletonMap(loopback,"L"),UsbHost::event,()->true);
        host.start();
        done.await(45,TimeUnit.SECONDS);
        host.stop("closed");
        System.out.println(ok?"PASS Android received all records":"FAIL Android validation");
        System.exit(ok?0:1);
    }
}
