'use strict';
// No device, network, or release files. Compile the Android downloader with
// a manual UI queue, a fixture reader for flat JSON and an in-memory HTTPS peer.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
function run(tool,args){
 const binary=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',binary):binary;
 const r=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true,timeout:30000});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(tool+' returned '+r.status);
}
const stubs={
 'android.app.Activity':`public class Activity {
  public java.io.File getCacheDir(){return new java.io.File(System.getProperty("java.io.tmpdir"));}
  public Activity getPackageManager(){return this;}
  public String getPackageName(){return "app.frameroom.companion";}
  public Activity getPackageInfo(String name,int flags){return this;}
  public long getLongVersionCode(){return 30;}
 }`,
 'android.os.SystemClock':'public class SystemClock { public static long elapsedRealtime(){return System.nanoTime()/1000000L;} }',
 'android.os.Looper':'public class Looper {public static Looper getMainLooper(){return new Looper();}}',
 'android.os.Handler':`public class Handler {
  public static final java.util.concurrent.BlockingQueue<Runnable> ui=new java.util.concurrent.LinkedBlockingQueue<>();
  public static Runnable timeout;
  public Handler(Looper looper){}
  public boolean post(Runnable task){return ui.add(task);}
  public boolean postDelayed(Runnable task,long delay){timeout=task;return true;}
  public void removeCallbacks(Runnable task){if(timeout==task)timeout=null;}
 }`,
 'android.util.JsonToken':'public enum JsonToken {STRING, NUMBER, END_DOCUMENT, END_OBJECT}',
 'android.util.JsonReader':`import java.io.*;
 public class JsonReader implements Closeable {
  final StreamTokenizer parser;
  public JsonReader(Reader input){
   parser=new StreamTokenizer(input);parser.resetSyntax();parser.quoteChar('"');
   parser.whitespaceChars(0,32);parser.whitespaceChars(',',',');parser.whitespaceChars(':',':');
   parser.wordChars('0','9');parser.wordChars('-','.');parser.wordChars('a','z');
  }
  public void close(){}
  public void beginObject() throws IOException {if(parser.nextToken()!='{')throw new IOException();}
  public void endObject() throws IOException {if(parser.nextToken()!='}')throw new IOException();}
  public boolean hasNext() throws IOException{return peek()!=JsonToken.END_OBJECT;}
  public String nextName() throws IOException {if(peek()!=JsonToken.STRING)throw new IOException();return nextString();}
  public String nextString() throws IOException {parser.nextToken();return parser.sval;}
  public JsonToken peek() throws IOException {
   int kind=parser.nextToken();parser.pushBack();
   return kind=='"'?JsonToken.STRING:kind=='}'?JsonToken.END_OBJECT:kind==-1?JsonToken.END_DOCUMENT:JsonToken.NUMBER;
  }
 }`,
 'app.frameroom.companion.ApkUpdate':`class ApkUpdate {
  int offers;
  boolean deny;
  boolean blocked(String sha){return deny;}
  public boolean busy(){return false;}
  public void offer(java.io.File file,long size,String sha,int code,String name,java.util.function.Consumer<String> reply){
   assert "0.4.14".equals(name);
   assert file.length()==size&&size==4&&code==31&&sha.equals("a".repeat(64));
   assert file.getName().matches("fr-update-.*[.]apk");
   assert file.delete();offers++;reply.accept("cancelled");
  }
 }`
};
const root=path.resolve(os.tmpdir()),prefix='frameroom-github-update-';
const out=fs.mkdtempSync(path.join(root,prefix));
try{
 const files=Object.entries(stubs).map(([type,source])=>{
  const dot=type.lastIndexOf('.'),file=path.join(out,type.slice(dot+1)+'.java');
  fs.writeFileSync(file,'package '+type.slice(0,dot)+'; '+source+'\n');return file;
 });
 const fixtures=path.join(__dirname,'../mesh/tests/routes/fixtures');
 run('javac',['-encoding','UTF-8','--release','11','-proc:none','-d',out,...files,
  path.join(fixtures,'JSONObject.java'),path.join(fixtures,'JSONException.java'),
  path.join(__dirname,'../mobile-android/src/GithubUpdate.java'),path.join(__dirname,'GithubUpdateTest.java')]);
 run('java',['-ea','-Djava.io.tmpdir='+out,'-cp',out,'app.frameroom.companion.GithubUpdateTest']);
}finally{
 if(path.dirname(out)===root&&path.basename(out).startsWith(prefix))fs.rmSync(out,{recursive:true,force:true});
}
