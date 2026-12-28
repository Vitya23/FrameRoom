package android.net;
public class InetAddresses {
    public static java.net.InetAddress parseNumericAddress(String address){
        if(!address.matches("[a-fA-F0-9:]+|[0-9]+(\\.[0-9]+){3}"))throw new IllegalArgumentException();
        try{
            if(address.indexOf(':')>=0)return java.net.InetAddress.getByName(address);
            String[] fields=address.split("\\.");
            byte[] ip=new byte[4];
            for(int i=0;i<4;i++){
                int part=Integer.parseInt(fields[i]);
                if(part<0||part>255)throw new IllegalArgumentException();
                ip[i]=(byte)part;
            }
            return java.net.InetAddress.getByAddress(ip);
        }catch(java.io.IOException ex){throw new IllegalArgumentException();}
    }
}
