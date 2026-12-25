// Desktop JVM fixture. Reads the locally rendered QR and H.264 samples from stdin.
// Do not log the QR, credentials or private LAN address.
package app.frameroom.mobile;

import java.io.*;
import java.net.*;
import javax.net.ssl.SSLSocket;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

public class PhoneSender {
    static byte[] bytes(DataInputStream input)throws Exception{
        int n=input.readInt();
        if(n<=0||n>8388608)throw new IOException();
        byte[] data=new byte[n];input.readFully(data);return data;
    }
    public static void main(String[] args)throws Exception{
        DataInputStream input=new DataInputStream(System.in);
        byte[] image=bytes(input);
        int side=(int)Math.sqrt(image.length);
        PlanarYUVLuminanceSource src=new PlanarYUVLuminanceSource(image,side,side,0,0,side,side,false);
        String value=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText();
        if(args.length==1&&args[0].equals("--adbqr")){
            String expected=new String(bytes(input),java.nio.charset.StandardCharsets.US_ASCII);
            if(!value.equals(expected)||!value.matches("WIFI:T:ADB;S:studio-[A-Z2-9]{10};P:[A-Z2-9]{16};;"))
                throw new AssertionError("Wireless debugging QR mismatch");
            System.out.println("Android wireless debugging QR decoded and matched");
            return;
        }
        Pair pair=new Pair(value);
        if(NetworkInterface.getByInetAddress(pair.pc)==null)throw new AssertionError("Local machine only");
        try(Socket raw=new Socket();SSLSocket socket=pair.connect(raw)){
            DataInputStream reply=new DataInputStream(socket.getInputStream());
            if(reply.readUnsignedShort()!=1080||reply.readUnsignedByte()!=30)throw new AssertionError("Settings");
            System.out.println("Ready");
            DataOutputStream stream=new DataOutputStream(socket.getOutputStream());
            stream.writeByte('.');stream.writeInt(0);stream.flush();
            if(reply.read()!='.')throw new AssertionError("Missing heartbeat");
            byte[] sample=new byte[3840];
            for(int i=0;i<sample.length;i+=4)sample[i+1]=sample[i+3]=(byte)(12*Math.sin(i*0.02));
            for(int orientation=0;orientation<2;orientation++){
                byte[] video=bytes(input);
                for(int i=0;i<48;i++){
                    stream.writeByte('K');stream.writeInt(video.length);stream.write(video);
                    stream.writeByte('A');stream.writeInt(sample.length);stream.write(sample);
                    stream.flush();Thread.sleep(35);
                }
            }
            stream.writeByte('E');stream.writeInt(0);stream.flush();
        }
        System.out.println("Phone connection OK");
    }
}
