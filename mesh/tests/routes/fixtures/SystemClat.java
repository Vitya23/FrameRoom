package app.frameroom.mesh;

import java.net.InetAddress;

/** Fake only the system interface lookup. All route policy runs in CellularRoute. */
final class SystemClat {
    static InetAddress address;
    static InetAddress source(String base){
        return "rmnet0".equals(base)||"wlan0".equals(base)?address:null;
    }
}
