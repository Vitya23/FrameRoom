'use strict';
// Real WebMessagePort handler and native request/response validators. No app,
// credentials, emulator or HTTP endpoint is needed.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vm=require('node:vm'),{webcrypto}=require('node:crypto'),{spawnSync}=require('node:child_process');
const android=path.join(__dirname,'../mobile-android');
async function portTest(){
 const window=new EventTarget(),document=new EventTarget(),sent=[],timers=new Map();
 const port={postMessage:m=>sent.push(JSON.parse(m))};
 vm.runInNewContext(fs.readFileSync(path.join(android,'android-port.js'),'utf8'),{
  window,document,top:window,location:{href:'https://appassets.androidplatform.net/'},
  crypto:webcrypto,navigator:{},Event,CustomEvent,setTimeout(fn,ms){timers.set(fn,ms);return fn;},
  clearTimeout(fn){timers.delete(fn);}
 });
 window.dispatchEvent(Object.assign(new Event('message'),{data:'FrameRoomCompanion/1',ports:[port]}));
 const receive=m=>port.onmessage({data:JSON.stringify(m)});
 const profile='a'.repeat(32),id='b'.repeat(32),secret='c'.repeat(64),body='A'.repeat(699088);
 const push=request=>window.FrameAndroid.push('pushMedia',{profile,request});
 const get={op:'mediaGet',id,secret,index:15},put={...get,op:'mediaPut',body};
 receive({type:'pushCapabilities',profile:''});
 assert.equal((await push(get)).error,'profile');
 const upload=push(put);
 assert.deepEqual(sent[0].request,put);assert.equal([...timers.values()][0],40000);
 receive({type:'pushResult',rid:sent[0].rid,ok:true,state:'ready'});
 assert.equal((await upload).state,'ready');
 const release=push({op:'mediaAck',id,secret});
 receive({type:'pushResult',rid:sent[1].rid,ok:true,state:'ack'});
 assert.equal((await release).state,'ack');
 receive({type:'pushCapabilities',profile:'d'.repeat(32)});
 assert.equal((await push(put)).error,'profile');
 receive({type:'pushCapabilities',profile});
 const download=push(get);
 receive({type:'pushResult',rid:sent[2].rid,ok:true,body});
 assert.equal((await download).body,body);
 const stale=push(get);
 receive({type:'pushCapabilities',profile:'d'.repeat(32)});
 receive({type:'pushResult',rid:sent[3].rid,ok:true,body});
 assert.equal((await stale).error,'profile');
 receive({type:'pushCapabilities',profile});
 const timeout=push(get);[...timers.keys()][0]();
 assert.equal((await timeout).retryable,true);
 assert.equal((await push({...put,body:'A'.repeat(704*1024)})).ok,false);
 assert.equal((await window.FrameAndroid.push('pushOut',{profile,request:put})).ok,false);
 assert.equal((await window.FrameAndroid.push('pushSync',{profile,peers:[body]})).ok,false);
 assert.equal(sent.length,5);assert.equal(timers.size,0);
 console.log('PASS Android attachment port, profile isolation, 512 KiB chunk, timeout and non-media limits');
}
function javaTest(){
 const jar=process.env.ANDROID_JAR||path.resolve(__dirname,'../../work/mobile-sdk/platform/android-35/android.jar');
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'fr-android-media-'));
 function run(tool,args){
  const exe=process.platform==='win32'?tool+'.exe':tool;
  const command=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',exe):exe;
  const result=spawnSync(command,args,{windowsHide:true,stdio:'inherit',timeout:30000});
  if(result.error)throw result.error;
  assert.equal(result.status,0,tool);
 }
 try{
  const source=name=>path.join(android,'firebase-src',name+'.java');
  run('javac',['--release','11','-encoding','UTF-8','-cp',jar,'-d',work,
   source('PushRelay'),source('PushCodec'),path.join(__dirname,'PushMediaAndroidTest.java')]);
  // Platform jars throw on actual method calls. Substitute just the JSON
  // containers used by this probe after compiling against the real API.
  const stub=(name,source)=>{
   const file=path.join(work,name+'.java');
   fs.writeFileSync(file,'package org.json; public class '+name+' {'+source+'}');
   return file;
  };
  // Model the platform's escaped slashes and parse the compact synthetic
  // replies. This fixture accepts only the JSON forms used by these tests.
  const object=stub('JSONObject',String.raw`
   private final java.util.Map<String,Object> m=new java.util.LinkedHashMap<>();
   public JSONObject(){}
   public JSONObject(String json){
    Reader r=new Reader(json);m.putAll(((JSONObject)r.read()).m);
    if(r.i!=json.length())throw new AssertionError();
   }
   static final class Reader{
    final String s;int i;
    Reader(String text){s=text;}
    boolean take(char c){if(i==s.length()||s.charAt(i)!=c)return false;i++;return true;}
    Object read(){
     if(take('{')){
      JSONObject o=new JSONObject();
      if(!take('}')){
       do{String key=(String)read();if(!take(':'))throw new AssertionError();o.put(key,read());}while(take(','));
       if(!take('}'))throw new AssertionError();
      }
      return o;
     }
     if(take('[')){
      JSONArray a=new JSONArray();
      if(!take(']')){do{a.put(read());}while(take(','));if(!take(']'))throw new AssertionError();}
      return a;
     }
     if(take('"')){
      int end=s.indexOf('"',i);String value=s.substring(i,end);i=end+1;
      return value.replace("\\/","/");
     }
     int start=i;while(i<s.length()&&",]}".indexOf(s.charAt(i))<0)i++;
     String text=s.substring(start,i);
     if(text.equals("true")||text.equals("false"))return Boolean.valueOf(text);
     return Long.valueOf(text);
    }
   }
   static String render(Object v){return v instanceof String?"\""+v.toString().replace("/","\\/")+"\"":v.toString();}
   public String optString(String k){return (String)m.getOrDefault(k,"");}
   public String toString(){
    java.util.StringJoiner j=new java.util.StringJoiner(",","{","}");
    m.forEach((k,v)->j.add(render(k)+":"+render(v)));return j.toString();
   }
   public JSONObject put(String k,Object v){m.put(k,v);return this;} public Object opt(String k){return m.get(k);}
   public JSONObject optJSONObject(String k){return m.get(k) instanceof JSONObject?(JSONObject)m.get(k):null;}
   public JSONArray optJSONArray(String k){return m.get(k) instanceof JSONArray?(JSONArray)m.get(k):null;}
   public boolean has(String k){return m.containsKey(k);} public int length(){return m.size();}
  `);
  const array=stub('JSONArray','private final java.util.List<Object> a=new java.util.ArrayList<>();'+
   'public JSONArray put(Object v){a.add(v);return this;} public Object opt(int i){return a.get(i);} public int length(){return a.size();}'+
   'public String toString(){java.util.StringJoiner j=new java.util.StringJoiner(",","[","]");'+
   'for(Object v:a)j.add(JSONObject.render(v));return j.toString();}');
  const clock=path.join(work,'SystemClock.java');
  fs.writeFileSync(clock,'package android.os; public class SystemClock {public static long elapsedRealtime(){return System.nanoTime()/1000000;}}');
  run('javac',['--release','11','-d',work,object,array,clock]);
  run('java',['-ea','-cp',work+path.delimiter+jar,'app.frameroom.companion.PushMediaAndroidTest']);
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
portTest().then(javaTest).catch(error=>{console.error(error);process.exitCode=1;});
