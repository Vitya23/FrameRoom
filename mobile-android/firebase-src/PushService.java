package app.frameroom.companion;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** No WebView, microphone or camera is started in response to a push. */
public final class PushService extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message){
        PushBridge bridge=PushBridge.service(this);
        if(bridge!=null)bridge.receive(message.getData(),message.getPriority()==RemoteMessage.PRIORITY_HIGH);
    }
    @Override public void onNewToken(String token){
        PushBridge bridge=PushBridge.service(this);
        if(bridge!=null)bridge.refreshed(token);
    }
}
