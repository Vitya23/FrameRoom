package app.frameroom.companion;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;

public final class PushAndroidCodec {
    public static void main(String[] args)throws Exception {
        String id="a".repeat(32),grant="b".repeat(64);
        long now=1893456000000L,deadline=now+72L*3600000;
        if(!PushCodec.validForSend("message",id,grant,deadline+5000,now)
            ||PushCodec.validForSend("message",id,grant,deadline+5001,now)
            ||PushCodec.validForSend("message",id,grant,deadline,deadline)
            ||!PushCodec.valid("message",id,grant,now+7L*86400000,now)
            ||PushCodec.validForSend("call",id,grant,now+37001,now))
            throw new AssertionError("Invalid message or call lifetime");
        BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
        System.out.println(PushCodec.target(input.readLine()));
        String line;
        while((line=input.readLine())!=null){
            String[] fields=line.split(" ");
            try{
                String text=PushCodec.open(fields[0],fields[1],fields[2],fields[3],Long.parseLong(fields[4]),fields[5]);
                System.out.println(Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8)));
            }catch(IllegalArgumentException|GeneralSecurityException rejected){System.out.println("REJECT");}
        }
    }
}
