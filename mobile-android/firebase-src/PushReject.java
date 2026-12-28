package app.frameroom.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class PushReject extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent intent){
        PushBridge bridge=PushBridge.service(context);
        if(bridge==null||!"decline".equals(intent.getAction()))return;
        PendingResult work=goAsync();
        bridge.rejected(intent.getIdentifier(),work::finish);
    }
}
