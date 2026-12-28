'use strict';
// JVM test of the release session. No package installs or changes to a device.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-call-access-'));
const tool=name=>process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name+(process.platform==='win32'?'.exe':'')):name;
const input={
 Manifest:`package android;
 public class Manifest { public static class permission {
  public static final String USE_FULL_SCREEN_INTENT="android.permission.USE_FULL_SCREEN_INTENT";
 }}`,
 Build:`package android.os;
 public class Build { public static class VERSION { public static int SDK_INT; } }`,
 PackageInstaller:`package android.content.pm;
 import java.io.IOException;
 public class PackageInstaller {
  public int attempts,deny;
  public SessionParams accepted;
  public int createSession(SessionParams p)throws IOException {
   attempts++;
   assert "app.frameroom.companion".equals(p.name)&&p.size==1024;
   if(deny==1&&p.permission!=null)throw new SecurityException();
   if(deny==2&&p.permission!=null)throw new IllegalArgumentException();
   if(deny==3)throw new IOException();
   accepted=p;return 88;
  }
  public static class SessionParams {
   public static final int MODE_FULL_INSTALL=1,USER_ACTION_REQUIRED=1,PERMISSION_STATE_GRANTED=1;
   public int action;public String name,permission;public long size;
   public SessionParams(int mode){assert mode==MODE_FULL_INSTALL;}
   public void setAppPackageName(String name){this.name=name;}
   public void setSize(long size){this.size=size;}
   public void setRequireUserAction(int value){action=value;}
   public SessionParams setPermissionState(String perm,int state){
    assert android.os.Build.VERSION.SDK_INT>=34;
    assert "android.permission.USE_FULL_SCREEN_INTENT".equals(perm);
    assert state==PERMISSION_STATE_GRANTED&&permission==null;
    permission=perm;return this;
   }
  }
 }`,
 Check:`package app.frameroom.companion;
 import android.content.pm.PackageInstaller;
 import android.os.Build;
 import java.io.IOException;
 public class Check {
  static final String PACKAGE="app.frameroom.companion";
  public static void main(String[] args)throws Exception {
   int total=0;
   for(int api:new int[]{29,30,31,33,34,35,36}){
    Build.VERSION.SDK_INT=api;
    for(boolean offered:new boolean[]{false,true})for(boolean current:new boolean[]{false,true}){
     for(int deny=0;deny<=2;deny++){
      final boolean[] active={current};
      PackageInstaller pm=new PackageInstaller();pm.deny=deny;
      UpdateSession job=UpdateSession.create(pm,PACKAGE,1024,offered,()->{
       assert Build.VERSION.SDK_INT>=34;
       return active[0];
      });
      boolean requested=api>=34&&offered&&current;
      assert pm.attempts==(requested&&deny!=0?2:1);
      assert pm.accepted.action==(api>=31?1:0);
      assert (pm.accepted.permission!=null)==(requested&&deny==0);
      assert job.id==88&&job.stillAllowed();
      active[0]=false;
      assert job.stillAllowed()==(pm.accepted.permission==null);
      total++;
     }
    }
   }
   PackageInstaller unknown=new PackageInstaller();
   UpdateSession.create(unknown,PACKAGE,1024,true,()->{throw new SecurityException();});
   assert unknown.attempts==1&&unknown.accepted.permission==null;
   unknown.deny=3;
   try{UpdateSession.create(unknown,PACKAGE,1024,true,()->true);throw new AssertionError();}
   catch(IOException expected){assert unknown.attempts==2;}
   System.out.println("PASS "+total+" session cases, revoked access, unsupported parameter, unknown status, I/O failure");
  }
 }`
};
try{
 const sources=Object.entries(input).map(([name,body])=>{
  const file=path.join(work,name+'.java');fs.writeFileSync(file,body);return file;
 });
 const run=(name,args)=>execFileSync(tool(name),args,{stdio:'inherit',windowsHide:true,timeout:30000});
 const source=path.join(__dirname,'../mobile-android/src/UpdateSession.java');
 run('javac',['-encoding','UTF-8','--release','11','-proc:none','-d',work,source,...sources]);
 run('java',['-ea','-cp',work,'app.frameroom.companion.Check']);
 const installer=fs.readFileSync(path.join(__dirname,'../mobile-android/src/ApkUpdate.java'),'utf8');
 assert.equal((installer.match(/!j[.]session[.]stillAllowed[(][)]/g)||[]).length,2);
}finally{
 if(path.dirname(work)===path.resolve(os.tmpdir())&&path.basename(work).startsWith('frameroom-call-access-'))
  fs.rmSync(work,{recursive:true,force:true});
}
