package app.frameroom.companion;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Only this installation can decrypt its device credential, peer keys and
 * short-lived notification handles. Never include these in profile exports. */
final class PushVault {
    private static final String ALIAS="frameroom.push.1";
    private final SharedPreferences prefs;
    private final String prefix;
    PushVault(Context app,String endpoint){
        prefs=app.getSharedPreferences("frameroom_push_1",Context.MODE_PRIVATE);
        prefix=endpoint+"#";
    }
    private SecretKey key() throws Exception {
        KeyStore keys=KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if(keys.containsAlias(ALIAS))return (SecretKey)keys.getKey(ALIAS,null);
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    JSONObject read(String field){
        try{
            String saved=prefs.getString(field,null);
            if(saved==null)return null;
            byte[] data=Base64.getDecoder().decode(saved);
            Cipher aes=Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,data,0,12));
            aes.updateAAD((prefix+field).getBytes(StandardCharsets.UTF_8));
            return new JSONObject(new String(aes.doFinal(data,12,data.length-12),StandardCharsets.UTF_8));
        }catch(Exception unavailable){return null;}
    }
    boolean write(String field,JSONObject payload){
        try{
            if(payload==null)return prefs.edit().remove(field).commit();
            Cipher aes=Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.ENCRYPT_MODE,key());
            aes.updateAAD((prefix+field).getBytes(StandardCharsets.UTF_8));
            byte[] iv=aes.getIV();
            if(iv.length!=12)return false;
            byte[] sealed=aes.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));
            byte[] data=new byte[12+sealed.length];
            System.arraycopy(iv,0,data,0,12);System.arraycopy(sealed,0,data,12,sealed.length);
            return prefs.edit().putString(field,Base64.getEncoder().encodeToString(data)).commit();
        }catch(Exception unavailable){return false;}
    }
}
