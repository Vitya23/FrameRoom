// Exercise the update controller and the panel's real readiness callbacks.
// No network, GUI, disk installation, profiles or media devices.
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const read=file=>fs.readFileSync(require.resolve('../app/stream/'+file),'utf8');
const controller=read('updates.js'),panel=read('panel.js');
const wire=panel.slice(panel.indexOf('const restartSafe='),panel.lastIndexOf('  hotkeys();'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const version='2.4.0';
async function setup(history=false){
  const f={call:true,requests:[],writes:[],snapshots:0,interrupts:0,restores:0,reloads:0,checks:0};
  const nodes={};
  const get=id=>nodes[id]??={dataset:{},open:false,classList:{toggle(){}},setAttribute(){},
    showModal(){this.open=true;},close(){this.open=false;}};
  const dialog=get('updateDialog'),body=get('body');
  const page={
    window:{FrameLumoCanRestart:()=>!f.pending},
    social:{talking:()=>f.call,notifyUpdate:()=>false,flash(){}},
    hasHost:true,updateIdle:()=>!f.call&&!f.sharing,
    updateSnapshot(){f.snapshots++;return null;},
    interruptUpdate(){f.interrupts++;},restoreUpdate(){f.restores++;},
    document:{body,getElementById:get,querySelector:q=>f.otherDialog||dialog.open&&!q.includes(':not')},
    MutationObserver:class{observe(){}},AbortSignal,
    location:{reload(){f.reloads++;}},
    sessionStorage:{getItem(){},setItem:(k,v)=>f.writes.push([k,v])},
    setInterval(fn,ms){if(ms===4000)f.poll=fn;else f.refresh=fn;},
    clearTimeout(token){if(token===f.transferTimer)f.transferTimer=null;},
    setTimeout(fn,ms){if((ms===250||ms===350)&&fn.name==='poll'){f.transferTimer=fn;return fn;}if(ms===1700)f.initial=fn;else queueMicrotask(fn);},
    async fetch(url,options){
      const action=url.slice(2);
      f.requests.push({url,options});
      let result;
      if(action==='version')result={current:f.restarting?version:'2.3.0',notes:'Список изменений на ПК'};
      if(action==='check'){
        f.checks++;
        result=history?(f.offline?{error:'network'}:{available:false,latest:'2.3.0'}):
          {available:true,latest:version,notes:'Новые функции'};
      }
      if(action==='progress')result={received:37,total:100};
      if(action==='prepare'){
        if(f.hold)await f.hold;
        result=f.prepared||{prepared:true,version};
      }
      if(action==='apply'){
        result=f.reply||{restarting:true};f.restarting=!!result.restarting;
      }
      if(action==='discard')result={discarded:true};
      return {ok:true,json:async()=>result};
    }
  };
  vm.runInNewContext(controller+'\n'+wire,page);
  await tick();f.initial();await tick();
  f.open=()=>get('updatesButton').onclick();
  f.close=()=>get('updateClose').onclick();
  f.update=()=>get('installButton').onclick();
  f.cancel=()=>get('cancelUpdate').onclick();
  f.step=async()=>{f.poll();await tick();};
  f.check=(expected,restarts=0)=>{
    const paths=f.requests.map(r=>r.url).filter(u=>u!=='./version'&&u!=='./check');
    assert.deepEqual(paths,expected.map(a=>'./'+a));
    for(const {url,options} of f.requests){
      assert.equal(options.method,'POST');assert.equal(options.body,undefined);
      assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      assert.equal(options.headers['X-Update'],'1');
      if(!['./check','./version'].includes(url))assert.equal(options.headers['X-Version'],version);
    }
    assert.equal(f.snapshots+f.interrupts+f.restores,0);
    assert.equal(f.reloads,restarts);assert.equal(f.checks,1);
    assert.deepEqual(f.writes,restarts?[['frameroom-updated',version]]:[]);
    if(!restarts)assert.equal(body.dataset.updating,undefined);
  };
  f.open();assert(dialog.open);
  if(history){
    await tick();
    assert.equal(dialog.dataset.state,'current');
    assert.equal(get('updateNotes').textContent,'Список изменений на ПК');
    assert(get('installButton').hidden);
    f.offline=true;await f.refresh();await tick();
    assert.equal(dialog.dataset.state,'error');
    assert.equal(get('updateNotes').textContent,'Список изменений на ПК');
    return;
  }
  assert.equal(get('updateNotes').textContent,'Новые функции');
  assert(!get('installButton').disabled);
  assert.match(get('installButton').textContent,/^Установить после разговора$/);
  f.dialog=dialog;f.cancelButton=get('cancelUpdate');
  f.check([]);return f;
}
async function waitForIdle(){
  const f=await setup();
  f.sharing=true;
  await f.update();assert.equal(f.dialog.dataset.state,'ready');assert(!f.cancelButton.hidden);
  f.close();await f.refresh();await f.step();f.check(['prepare']);
  f.call=false;await f.step();f.check(['prepare']); // still sharing
  f.sharing=false;f.pending=true;await f.step();f.check(['prepare']); // chat has unsaved work
  f.pending=false;f.otherDialog=true;await f.step();f.check(['prepare']);
  f.otherDialog=false;f.open();await f.step();f.check(['prepare']); // can still cancel
  f.close();f.reply={error:'busy'};await f.step();f.check(['prepare','apply']);
  assert(!f.dialog.open);
  f.call=true;f.reply=null;await f.step();f.check(['prepare','apply']);
  f.call=false;await f.step();f.check(['prepare','apply','apply'],1);
}
async function cancellation(){
  for(const pending of [false,true]){
    const f=await setup();let release;
    if(pending)f.hold=new Promise(resolve=>{release=resolve;});
    const loading=f.update();await tick();
    if(pending){await f.transferTimer();assert.equal(f.dialog.dataset.progress,'37');}
    f.close();f.open();assert(!f.cancelButton.hidden);await f.cancel();
    if(pending){f.check(['prepare','progress']);release();}
    await loading;f.close();f.call=false;await f.step();
    assert.equal(f.dialog.dataset.progress,undefined);
    f.check(pending?['prepare','progress','discard']:['prepare','discard']);
  }
}
async function rejected(){
  for(const failed of ['prepare','apply','version']){
    const f=await setup();
    if(failed==='version')f.prepared={prepared:true,version:'3.0.0'};
    else if(failed==='prepare')f.prepared={error:'verification'};
    else f.reply={error:'verification'};
    await f.update();
    if(failed==='apply'){f.close();f.call=false;await f.step();}
    assert.equal(f.dialog.dataset.state,'error');
    f.close();f.call=false;await f.step();
    f.check(failed==='apply'?['prepare','apply','discard']:['prepare','discard']);
  }
}
(async()=>{
  await setup(true);await waitForIdle();await cancellation();await rejected();
  console.log('Call updates OK: explicit prepare, no call state, cancel, wait for idle, busy retry, signature refusal, bodyless apply');
})().catch(e=>{console.error(e);process.exitCode=1;});
