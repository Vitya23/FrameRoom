// A route is either host -> viewer or host -> volunteer -> viewer.
// The caller supplies only admitted members and commits the resulting routes.
(()=>{
'use strict';
function required(profileMbps){
  if(!Number.isFinite(profileMbps)||profileMbps<=0)throw new RangeError('Invalid video bitrate');
  // Allow for the stereo track and reserve 15% for framing and retransmits.
  return Math.ceil((profileMbps+.16)*115-1e-9)/100;
}
function plan(members,profileMbps,hostLimitMbps=Infinity,previous=new Map(),blocked=new Set()){
  const rate=required(profileMbps);
  const slots=mbps=>Number.isFinite(mbps)&&mbps>0?Math.floor(mbps/rate+1e-9):0;
  const capacity=new Map();
  for(const {id,upload} of members){
    if(typeof id!=='string'||!id)continue;
    capacity.set(id,Math.min(capacity.get(id)??Infinity,slots(upload)));
  }
  const ids=[...capacity.keys()],n=ids.length;
  const limit=Math.min(n,hostLimitMbps===Infinity?n:slots(hostLimitMbps));
  const allowed=(from,to)=>!blocked.size||!blocked.has(JSON.stringify([from,to]));
  // Reuse a healthy branch when possible. A departed or demoted volunteer
  // cannot be selected just because it appeared in the previous plan.
  const priorHelpers=new Set(previous.values());
  const volunteers=ids.filter(id=>capacity.get(id)>0&&allowed(null,id)).sort((a,b)=>
    capacity.get(b)-capacity.get(a)||Number(priorHelpers.has(b))-Number(priorHelpers.has(a)));
  const order=ids.slice().sort((a,b)=>Number(previous.has(b))-Number(previous.has(a)));
  const maxRoots=Math.min(limit,volunteers.length,Math.floor(n/2));
  let best,bestScore;
  function better(score){
    if(!bestScore)return true;
    for(let i=0;i<score.length;i++)if(score[i]!==bestScore[i])return score[i]>bestScore[i];
    return false;
  }
  function evaluate(roots){
    const direct=new Set(roots);
    const branches=roots.map(id=>({id,slots:capacity.get(id),children:[]}));
    const host={id:null,slots:limit-roots.length,children:[]};
    // Capacitated matching. If a link failed, move another viewer to a
    // different branch before giving up on a viewer with fewer options.
    function assign(viewer,seen){
      const choices=branches.filter(b=>!seen.has(b)&&allowed(b.id,viewer));
      const old=previous.get(viewer);
      choices.sort((a,b)=>
        Number(!!a.children.length)-Number(!!b.children.length)||
        Number(b.id===old)-Number(a.id===old)||
        (a.children.length+1)/a.slots-(b.children.length+1)/b.slots);
      if(!seen.has(host)&&allowed(null,viewer))choices.push(host);
      for(const b of choices){
        if(b.children.length<b.slots){b.children.push(viewer);return true;}
      }
      for(const b of choices){
        if(seen.has(b))continue;
        seen.add(b);
        for(let i=b.children.length-1;i>=0;i--){
          if(assign(b.children[i],seen)){b.children[i]=viewer;return true;}
        }
      }
      return false;
    }
    for(const viewer of order)if(!direct.has(viewer))assign(viewer,new Set());
    const parents=new Map(),loads=new Map([[null,(roots.length+host.children.length)*rate]]);
    for(const id of ids)loads.set(id,0);
    for(const id of roots)parents.set(id,null);
    for(const id of host.children)parents.set(id,null);
    let active=0,pressure=0;
    for(const b of branches){
      if(b.children.length)active++;
      loads.set(b.id,b.children.length*rate);
      pressure+=b.children.length**2/b.slots;
      for(const id of b.children)parents.set(id,b.id);
    }
    let retained=0,unchanged=0;
    for(const [id,parent] of parents){
      if(previous.has(id))retained++;
      if(previous.get(id)===parent)unchanged++;
    }
    // Keep the room connected first. Prefer shared work over extra copies
    // from the host, then preserve stable assignments and use faster links.
    const score=[parents.size,retained,active-roots.length-host.children.length,
      active,unchanged,-pressure];
    if(!better(score))return;
    bestScore=score;
    best={parents,loads,required:rate,deferred:ids.filter(id=>!parents.has(id))};
  }
  evaluate([]);
  // Search small friend rooms exactly. Bound subset exploration on the UI
  // thread for larger groups, starting with the fastest eligible volunteers.
  if(volunteers.length<=10&&n<=16){
    const roots=[];
    function visit(start){
      if(roots.length>=maxRoots)return;
      for(let i=start;i<volunteers.length;i++){
        roots.push(volunteers[i]);evaluate(roots);visit(i+1);roots.pop();
      }
    }
    visit(0);
  }else{
    for(let count=1;count<=maxRoots;count++)evaluate(volunteers.slice(0,count));
  }
  for(const [id,mbps] of best.loads)best.loads.set(id,Math.round(mbps*100)/100);
  return best;
}
window.FrameRelayPlan={required,plan};
})();
