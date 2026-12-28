package app.frameroom.companion;

import android.Manifest;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageInstaller.SessionParams;
import android.os.Build;
import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Installer parameters for an already verified, same-package update. */
final class UpdateSession {
    final int id;
    private final boolean requested;
    private final BooleanSupplier fullScreen;

    private UpdateSession(int id,boolean requested,BooleanSupplier fullScreen){
        this.id=id;
        this.requested=requested;
        this.fullScreen=fullScreen;
    }
    static boolean canKeepCalls(BooleanSupplier fullScreen){
        if(Build.VERSION.SDK_INT<34)return false;
        try{return fullScreen.getAsBoolean();}
        catch(RuntimeException unavailable){return false;}
    }
    // If access was revoked while writing the APK, discard the prepared session.
    boolean stillAllowed(){return !requested||canKeepCalls(fullScreen);}

    private static SessionParams params(String ownPackage,long bytes){
        SessionParams p=new SessionParams(SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(ownPackage);
        p.setSize(bytes);
        if(Build.VERSION.SDK_INT>=31)p.setRequireUserAction(SessionParams.USER_ACTION_REQUIRED);
        return p;
    }
    static UpdateSession create(PackageInstaller installer,String ownPackage,long bytes,
            boolean offered,BooleanSupplier fullScreen)throws IOException {
        // Only carry forward current OS access described in the confirmation.
        // Never use a cached WebView preference to request new access.
        if(Build.VERSION.SDK_INT>=34&&offered&&canKeepCalls(fullScreen)){
            SessionParams p=params(ownPackage,bytes);
            try{
                p.setPermissionState(Manifest.permission.USE_FULL_SCREEN_INTENT,SessionParams.PERMISSION_STATE_GRANTED);
                return new UpdateSession(installer.createSession(p),true,fullScreen);
            }catch(IllegalArgumentException|SecurityException unsupported){
                // A vendor installer can restrict this optional parameter. Retry
                // the ordinary user-confirmed update with fresh parameters.
            }
        }
        return new UpdateSession(installer.createSession(params(ownPackage,bytes)),false,fullScreen);
    }
}
