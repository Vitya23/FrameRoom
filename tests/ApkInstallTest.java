package app.frameroom.companion;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.Signature;
import java.io.File;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import static android.content.pm.PackageInstaller.*;

public class ApkInstallTest {
    private final Activity host=new Activity();
    private final PackageInstaller os=host.manager.pm;
    private final ApkUpdate.Result receiver=new ApkUpdate.Result();
    private boolean focused=true;
    private final ApkUpdate client=new ApkUpdate(host,()->focused,()->false);
    private String status;
    private String sha;
    private File file;

    private void next()throws Exception {
        Runnable task=host.ui.poll(3,TimeUnit.SECONDS);
        if(task==null)throw new AssertionError("Missing UI callback");
        task.run();
    }
    private void offer(String contents,String name)throws Exception {
        status=null;AlertDialog.positive=null;AlertDialog.negative=null;
        file=File.createTempFile("fr-update-",".apk",host.getCacheDir());
        byte[] bytes=contents.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Files.write(file.toPath(),bytes);
        StringBuilder digest=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(bytes))digest.append(String.format("%02x",b));
        sha=digest.toString();
        client.offer(file,bytes.length,sha,31,name,answer->{assert status==null;status=answer;});
        if(client.busy())next();
    }
    private void check(String expected){
        assert expected.equals(status):status;
        assert !client.busy()&&!file.exists()&&host.ui.isEmpty();
    }
    private void invalid(Consumer<PackageInfo> change)throws Exception {
        change.accept(host.manager.archive);
        offer("sample","0.4.14");check("invalid");
        assert AlertDialog.positive==null&&os.commits==0&&os.attempts==0;
        host.manager.archive=new PackageInfo();
    }
    private Intent confirm(String contents)throws Exception {
        int before=os.commits;
        offer(contents,"0.4.14");
        assert AlertDialog.positive!=null&&status==null&&os.commits==before;
        AlertDialog.positive.run();next();
        assert !file.exists()&&os.commits==before+1&&client.busy();
        return os.event;
    }
    private void answer(Intent event,int result){
        event.status=result;receiver.onReceive(host,event);
    }
    private void run()throws Exception {
        invalid(p->p.versionName="0.4.13");
        invalid(p->p.versionName=null);
        invalid(p->p.code=32);
        invalid(p->p.packageName="other.application");
        invalid(p->p.splitNames=new String[]{"optional"});
        invalid(p->p.signingInfo.certificates[0]=new Signature());
        invalid(p->p.signingInfo.certificates=new Signature[]{PackageInfo.cert,PackageInfo.cert});
        invalid(p->p.signingInfo=null);
        invalid(p->p.applicationInfo.flags=ApplicationInfo.FLAG_DEBUGGABLE);
        invalid(p->p.applicationInfo.flags=ApplicationInfo.FLAG_TEST_ONLY);
        offer("sample",null);AlertDialog.negative.run();check("cancelled");
        assert os.attempts==0&&!client.blocked(sha);
        offer("sample","0.4.14");
        Files.writeString(file.toPath(),"change"); // same length, after initial verification
        AlertDialog.positive.run();next();
        check("invalid");assert os.abandoned==1&&os.commits==0;
        System.out.println("PASS signed identity, exact label, package, code, release flags, cancellation and recheck on write");

        Intent first=confirm("sample");
        Intent wrong=new Intent().setAction(first.action+"x");wrong.session=first.session;
        answer(wrong,STATUS_FAILURE_BLOCKED);
        wrong.action=first.action;wrong.session++;
        answer(wrong,STATUS_FAILURE_BLOCKED);
        assert status==null&&!client.blocked(sha)&&os.abandoned==1;
        first.confirm=new Intent();
        answer(first,STATUS_PENDING_USER_ACTION);
        assert host.confirmations==1&&client.busy();
        answer(first,STATUS_FAILURE_ABORTED);
        check("stopped");assert !client.blocked(sha);
        answer(first,STATUS_FAILURE_BLOCKED);assert !client.blocked(sha);
        answer(confirm("sample"),STATUS_FAILURE_STORAGE);check("storage");assert !client.blocked(sha);
        answer(confirm("sample"),STATUS_FAILURE_INVALID);check("invalid");assert !client.blocked(sha);
        answer(confirm("sample"),STATUS_FAILURE);check("stopped");assert !client.blocked(sha);
        System.out.println("PASS explicit confirmation, stale and unrelated callbacks ignored, abort, storage and invalid APK");

        int prior=os.commits;
        host.manager.allowed=false;
        offer("allowed","0.4.14");
        assert host.settings==0;
        AlertDialog.positive.run();
        assert host.settings==1&&client.result(85);
        check("permission");assert !client.blocked(sha)&&os.commits==prior;
        host.manager.allowed=true;
        offer("allowed","0.4.14");
        AlertDialog.positive.run();
        host.manager.allowed=false;next();
        check("permission");assert !client.blocked(sha)&&os.commits==prior;
        host.manager.allowed=true;
        Intent interrupted=confirm("interrupted");
        focused=false;
        interrupted.confirm=new Intent();answer(interrupted,STATUS_PENDING_USER_ACTION);
        assert host.confirmations==1;
        client.interruptForCall();check("busy");
        focused=true;client.resume();
        answer(interrupted,STATUS_PENDING_USER_ACTION);
        assert host.confirmations==1&&os.commits==prior+1&&!client.blocked(sha);
        System.out.println("PASS denied and revoked install permission, incoming call and stale system confirmation");

        Intent denied=confirm("sample");
        answer(denied,STATUS_FAILURE_BLOCKED);check("blocked");
        int commits=os.commits;
        String blocked=sha;
        assert new ApkUpdate(new Activity(),()->true,()->false).blocked(blocked.toUpperCase(java.util.Locale.ROOT));
        offer("sample","0.4.14");check("blocked");
        offer("sample",null);check("blocked");
        assert os.commits==commits&&AlertDialog.positive==null;
        Intent other=confirm("next release");
        answer(denied,STATUS_FAILURE_BLOCKED);assert client.busy()&&!client.blocked(sha);
        answer(other,STATUS_SUCCESS);check("installed");assert client.blocked(blocked);
        // A new process can receive the final result without a live Activity.
        Intent orphan=confirm("closed app");
        java.lang.reflect.Field field=ApkUpdate.class.getDeclaredField("receiving");
        field.setAccessible(true);
        ((java.lang.ref.WeakReference<?>)field.get(null)).clear();
        orphan.status=STATUS_FAILURE_BLOCKED;
        new ApkUpdate.Result().onReceive(new Activity(),orphan);
        assert new ApkUpdate(new Activity(),()->true,()->false).blocked(sha);
        assert host.confirmations==1;
        System.out.println("PASS explicit block survives Activity loss, same digest refused, other file requires new confirmation");
    }
    public static void main(String[] args)throws Exception {new ApkInstallTest().run();}
}
