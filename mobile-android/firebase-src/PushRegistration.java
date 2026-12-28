package app.frameroom.companion;

import com.google.android.gms.common.GoogleApiAvailabilityLight;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.installations.FirebaseInstallations;
import com.google.firebase.installations.FirebaseInstallationsException;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.BiConsumer;

/** Invoked only on the registration executor after explicit opt-in. */
final class PushRegistration {
    static String acquire(BiConsumer<String,Integer> status,BooleanSupplier active)throws PushEnrollment.Failure{
        PushEnrollment e=new PushEnrollment(PushEnrollment.REAL,135000L,active,status);
        // A timeout in Tasks.await does not cancel SDK registration. Keep the
        // original task until it finishes or the overall budget runs out.
        // Retry only if the SDK actually completed with a transient error.
        // getId alone can be local. Wait for the SDK to finish registering
        // the installation before asking Play services for a messaging token.
        e.run("installation",3,left->{
            try{
                Tasks.await(FirebaseInstallations.getInstance().getToken(false),left,TimeUnit.MILLISECONDS);
                return true;
            }catch(InterruptedException stop){throw stop;}
            catch(Exception|LinkageError ex){throw failure(ex,true);}
        });
        return e.run("token",3,left->{
            String token;
            try{
                token=Tasks.await(FirebaseMessaging.getInstance().getToken(),left,TimeUnit.MILLISECONDS);
            }catch(InterruptedException stop){throw stop;}
            catch(Exception|LinkageError ex){throw failure(ex,false);}
            if(token==null||token.isEmpty())throw new PushEnrollment.Failure("fcm");
            return token;
        });
    }
    private static PushEnrollment.Failure failure(Throwable ex,boolean installation){
        return new PushEnrollment.Failure(code(ex,installation));
    }
    private static String code(Throwable failure,boolean installation){
        for(int n=0;n<8&&failure!=null;n++,failure=failure.getCause()){
            if(failure instanceof FirebaseInstallationsException){
                switch(((FirebaseInstallationsException)failure).getStatus()){
                    case BAD_CONFIG:return "config";
                    case TOO_MANY_REQUESTS:return "throttled";
                    default:return "installation";
                }
            }
            if(failure instanceof java.net.UnknownHostException)return "dns";
            if(failure instanceof javax.net.ssl.SSLException)return "tls";
            if(failure instanceof TimeoutException||failure instanceof java.net.SocketTimeoutException)return "timeout";
            if(failure instanceof java.net.SocketException)return "network";
            if(failure instanceof IllegalArgumentException||failure instanceof IllegalStateException||
               failure instanceof LinkageError)return "config";
            String message=failure.getMessage();
            if("MISSING_INSTANCEID_SERVICE".equals(message))return "play";
            if("AUTHENTICATION_FAILED".equals(message)||"FIS_AUTH_ERROR".equals(message))return "fcmAuth";
            if("INVALID_SENDER".equals(message)||"INVALID_PARAMETERS".equals(message))return "config";
            if("TOO_MANY_REGISTRATIONS".equals(message)||"QUOTA_EXCEEDED".equals(message))return "throttled";
        }
        if(installation)return "installation";
        try{
            if(GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(
                    FirebaseApp.getInstance().getApplicationContext())!=0)return "play";
        }catch(RuntimeException|LinkageError ignored){return "config";}
        return "fcm";
    }
}
