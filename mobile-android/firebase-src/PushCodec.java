package app.frameroom.companion;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Receiver half of the WebCrypto AES-GCM envelope. The routing token never
 * derives the encryption key. Neither key is included in the FCM message. */
final class PushCodec {
    private static final SecureRandom RANDOM=new SecureRandom();
    static String hex(byte[] bytes){
        StringBuilder text=new StringBuilder(bytes.length*2);
        for(byte b:bytes)text.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
        return text.toString();
    }
    static String random(){
        byte[] bytes=new byte[32];RANDOM.nextBytes(bytes);return hex(bytes);
    }
    static String target(String owner) throws GeneralSecurityException {
        return hex(MessageDigest.getInstance("SHA-256").digest(owner.getBytes(StandardCharsets.UTF_8)));
    }
    static boolean identity(String value){return value!=null&&value.matches("[0-9a-f]{64}");}
    static boolean id(String value){return value!=null&&value.matches("[0-9a-f]{32}");}
    private static final long MESSAGE_LIFE=3L*86400000, CLOCK_SKEW=5000;
    static boolean validForSend(String kind,String id,String grant,long until,long now){
        return valid(kind,id,grant,until,now)&&until<=now+MESSAGE_LIFE+CLOCK_SKEW;
    }
    static boolean valid(String kind,String id,String grant,long until,long now){
        if(!id(id)||!identity(grant)||until<=now)return false;
        // Match the relay's permitted clock skew. The visible call is still
        // capped at 32 seconds and never extends past the signed deadline.
        if("call".equals(kind))return until<=now+32000L+CLOCK_SKEW;
        // Older senders authenticate the original deadline in the ciphertext.
        // Accept it only on receipt. The relay enforces the shorter delivery window.
        return "message".equals(kind)&&until<=now+7L*86400000+CLOCK_SKEW;
    }
    static String open(String key,String kind,String id,String grant,long until,String body) throws GeneralSecurityException {
        if(!identity(key)||!valid(kind,id,grant,until,System.currentTimeMillis())||
            body==null||body.length()>24576||!body.matches("[a-zA-Z0-9_-]{39,}"))throw new IllegalArgumentException();
        byte[] raw=Base64.getUrlDecoder().decode(body),secret=new byte[32];
        for(int i=0;i<32;i++)secret[i]=(byte)Integer.parseInt(key.substring(i*2,i*2+2),16);
        try{
            Cipher aes=Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.DECRYPT_MODE,new SecretKeySpec(secret,"AES"),new GCMParameterSpec(128,raw,0,12));
            String aad="fr1:"+kind+":"+id+":"+grant+":"+until;
            aes.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
            return new String(aes.doFinal(raw,12,raw.length-12),StandardCharsets.UTF_8);
        }finally{Arrays.fill(secret,(byte)0);}
    }
}
