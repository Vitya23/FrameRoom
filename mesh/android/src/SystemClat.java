package app.frameroom.mesh;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.Enumeration;

/** Only a positive observation of the Android CLAT child for this exact link
 * enables IPv4 on a v6-only interface. Absence or vendor-specific naming is
 * not proof of translation. Never bind a socket directly to this interface. */
final class SystemClat {
    private SystemClat(){}
    static InetAddress source(String base){
        if(base==null||base.isEmpty())return null;
        try{
            NetworkInterface child=NetworkInterface.getByName("v4-"+base);
            if(child==null||!child.isUp()||child.isLoopback())return null;
            InetAddress found=null;
            Enumeration<InetAddress> addresses=child.getInetAddresses();
            while(addresses.hasMoreElements()){
                InetAddress address=addresses.nextElement();
                if(!(address instanceof Inet4Address))continue;
                byte[] b=address.getAddress();
                // RFC 7335 service continuity space. Do not accept a generic
                // private IPv4, or infer the presence of CLAT from the IP alone.
                if(found!=null||(b[0]&255)!=192||b[1]!=0||b[2]!=0||(b[3]&248)!=0)return null;
                found=address;
            }
            return found;
        }catch(SocketException|RuntimeException unavailable){return null;}
    }
}
