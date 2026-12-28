// Six virtual participants in this window. The graph is simulated, while
// each edge is an actual pair of WebRTC connections with no ICE services.
// No phone sessions, profile data or simulated measurements are used here.
async function exerciseGraph(run,notify){
 const edges=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[0,3],[1,4],[2,5]];
 const localIPs=app.addresses.map(a=>a.ip);
 const connections=[],routes=Array.from({length:6},()=>new Map());
 const pending=new Map();
 let connected=0,passed=0,stopped=false;
 const update=(state,detail)=>{if(!stopped)notify({state,connected,passed,detail});};
 function clean(){
  stopped=true;
  for(const finish of pending.values())finish(false);
  for(const pc of connections)pc.close();
 }
 run.cancel=clean;
 function pair(){
  const pc=new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0});
  connections.push(pc);
  return pc;
 }
 function timeout(task,ms){
  let timer;
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Test timeout')),ms);});
  return Promise.race([limit,task]).finally(()=>clearTimeout(timer));
 }
 async function link([a,b]){
  const left=pair(),right=pair();
  const open=pc=>{
   const dc=pc.createDataChannel('local',{negotiated:true,id:0});
   return new Promise(resolve=>{dc.onopen=()=>resolve(dc);});
  };
  const ca=open(left),cb=open(right);
  const offer=await localDescription(left);
  await right.setRemoteDescription(directDescription(offer,localIPs));
  const answer=await localDescription(right);
  await left.setRemoteDescription(directDescription(answer,localIPs));
  const [ab,ba]=await Promise.all([ca,cb]);
  await Promise.all([inspectChannel(left,remoteFingerprint(answer)),inspectChannel(right,remoteFingerprint(offer))]);
  routes[a].set(b,ab);routes[b].set(a,ba);
  ab.onmessage=event=>forward(a,b,event.data);
  ba.onmessage=event=>forward(b,a,event.data);
  connected++;update('running','Проверяем прямые соединения между шестью узлами.');
 }
 // Explicit consent to lab probes only. Withdrawing either endpoint
 // removes its links from the same snapshot the real planner consumes.
 function snapshot(live){
  const now=Date.now(),expires=now+3000;
  const devices=new Map(live.map(id=>[id,{trusted:true,relayUntil:{probe:expires}}]));
  const links=edges.map(([a,b])=>({a,b,expires,verified:
   routes[a].get(b)?.readyState==='open'&&routes[b].get(a)?.readyState==='open'}));
  return {devices,links,traffic:'probe',now};
 }
 function forward(at,previous,data){
  if(stopped)return;
  const {id,chain,i}=JSON.parse(data);
  if(!pending.has(id)||chain[i]!==at||chain[i-1]!==previous)return;
  if(i===chain.length-1)return pending.get(id)(true);
  const dc=routes[at].get(chain[i+1]);
  if(dc?.readyState==='open')dc.send(JSON.stringify({id,chain,i:i+1}));
 }
 function echo(p){
  const id=nonce(),chain=p.concat(p.slice(0,-1).reverse());
  return new Promise((ok,no)=>{
   pending.set(id,success=>{pending.delete(id);if(success)ok();else no(Error('Stopped'));});
   routes[p[0]].get(p[1]).send(JSON.stringify({id,chain,i:1}));
  });
 }
 try{
  update('running','Создаём шесть тестовых узлов на этом ПК.');
  await timeout(Promise.all(edges.map(link)),20000);
  for(let i=0;i<6;i++)for(let j=i+1;j<6;j++){
   if(stopped)return;
   const live=[0,1,2,3,4,5].filter(n=>n!==i&&n!==j);
   const probes=[],graph=snapshot(live);
   for(const a of live)for(const b of live)if(a<b){
    const path=FrameMeshRoutes.path(a,b,graph);
    if(!path)throw Error('No verified route');
    probes.push(echo(path));
   }
   await timeout(Promise.all(probes),3000);
   passed++;update('running','Проверяем маршруты без узлов '+(i+1)+' и '+(j+1)+'.');
   await new Promise(done=>setTimeout(done,65));
  }
  update('ok','Все 90 проб вернулись. Проверены пути между четырьмя узлами при исключении любых двух.');
 }catch{
  update('error',connected<9?'Не удалось создать все локальные каналы WebRTC. Проверьте WebView2 и повторите.':'Одна из проб не вернулась. Повторите проверку.');
 }finally{clean();}
}
