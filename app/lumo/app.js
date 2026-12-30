const $=(q,scope=root)=>scope.querySelector(q);
const $$=(q,scope=root)=>Array.from(scope.querySelectorAll(q));
const app=$('#app'),dialog=$('#dialog'),popup=$('#popup'),hint=$('#tooltip');
const S=state, here=()=>rooms[S.room];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(id,n=20)=>typeof frActions!=="undefined"&&frActions[id]?frIcon(frActions[id],n).replace('<svg ','<svg class="icon" '):`<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" class="icon" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${ICONS[id]||''}</svg>`;
const act=(action,v='',tip='')=>`data-do="${action}" data-val="${esc(v)}"${tip?` title="" data-tip="${esc(tip)}" aria-label="${esc(tip)}"`:''}`;
const ib=(a,ic,tip,v='',cl='',n=20)=>`<button type="button" class="ib ${cl}" ${act(a,v,tip)}>${icon(ic,n)}</button>`;
const nameOf=id=>esc(people[id]?.name);
const displayName=id=>esc(people[id]?.display||people[id].name);
const presenceLabels={online:'В сети',away:'Отошёл',dnd:'Не беспокоить',invisible:'Невидимый'};
function presenceOf(id){
 const mode=people[id]?.presence;
 if(id===SELF&&people[id]?.reachable===false)return 'offline';
 if(id!==SELF&&(!online(id)||mode==='invisible'))return 'offline';
 if(Object.hasOwn(presenceLabels,mode))return mode;
 return online(id)?'online':'offline';
}
function presenceDot(id){
 const mode=presenceOf(id),name=presenceLabels[mode]||'Не в сети';
 return `<i class="status ${mode}" data-presence="${mode}" role="img" aria-label="${name}"></i>`;
}
const ava=(id,size=36,status=false,still=false)=>{
 if(!still&&id===SELF&&typeof ownAvatar3==='function'){const custom=ownAvatar3(size,status);if(custom)return custom;}
 const motion=!still&&typeof motionAvatar30==='function'?motionAvatar30(id):'';
 return `<span class="avatar av" style="--size:${size}px">${motion||'<img src="'+esc(personAvatar(people[id]))+'" alt="" draggable="false">'}${status&&(id===SELF?people[id].uid:people[id]?.friend)?presenceDot(id):''}</span>`;
};
// Vector emblems from the FrameRoom 3.0 kit, shared by both clients.
const groupEmblems30=(()=>{
const colors=['#6556b3','#eea65d','#58c7bd','#68b9e4','#f17658','#d99ada','#c6e390','#bbb3ff'],art=[
`<path fill="#bca2ff" d="M0 34 10 21 18 30 29 16 48 33V48H0Z"/><circle cx="19" cy="15" r="9" fill="#ffde90"/><path d="M22 6a9 9 0 0 0 6 14A10 10 0 1 0 22 6" fill="#6556b3"/><path d="M0 29 10 25 24 34 38 22 48 29V48H0Z" fill="#372d71"/><path d="M0 38 18 33 30 38 41 32 48 35V48H0Z" fill="#211945"/><path fill="#fff" d="m34 7 1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/>`,
`<g fill="#3c151e" transform="rotate(-10 24 24)"><rect x="10" y="19" rx="3" width="28" height="19"/><path d="M10 17 8 11l27-4 1 6Z"/><path d="m21 23 9 5-9 5Z" fill="#ffd6ae"/><path stroke="#ffd6ae" stroke-width="3" d="m14 10 4 6m5-7 4 6"/></g>`,
`<g fill="none" stroke="#203e32" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="30" r="7"/><circle cx="35" cy="30" r="7"/><path d="M13 30l7-12 5 12H13m12 0 6-12H20l-2-4m-4 0h7m14 16-6-18h6"/></g>`,
`<circle cx="24" cy="24" r="16" fill="#142c50"/><circle cx="24" cy="24" r="6.5" fill="#e0f6fc"/><circle cx="24" cy="24" r="2" fill="#142c50"/><path fill="none" stroke="#68b9e4" stroke-width="1.4" d="M13 22q1-8 10-9m3 22q8-2 9-10"/>`]
art[6]=art[2];art[4]=art[1]
const mark=(d,c='#342546')=>'<path d="'+d+'" stroke="'+c+'" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'
art[1]=mark('M24 16Q18 10 8 12V34Q18 32 24 37Q31 32 40 34V12Q29 10 24 16V37M13 18l6 1M13 24l6 1M29 19l6-1M29 25l6-1')
art[2]=mark('M5 30q5-5 10 0t10 0t10 0t9 0M7 36q5-5 10 0t10 0t10 0M10 20h28l-6 8M17 25l13-14','#134142')
art[5]=mark('M10 13h28v24H10ZM16 19h1M31 19h1M16 31h1M31 31h1M24 25h1')
art[7]=mark('M7 23l17-14 17 14M12 20v18h24V20M21 38V26h6v12')
return art.map((path,i)=>`<rect width="48" height="48" fill="${colors[i]}"/>${path}`);
})();
function groupMark(id,size=33){
 const n=Number.isSafeInteger(id)&&id>=0?id%groupEmblems30.length:0;
 return `<svg aria-hidden="true" class="gmark groupIcon" style="--size:${size}px" viewBox="0 0 48 48" width="${size}" height="${size}">${groupEmblems30[n]}</svg>`;
}
function groupName(id){return esc(groups[id].name)}
function roomLabel(key){
 const r=rooms[key];
 return r.g!=null?groupName(r.g)+' / '+esc(r.name):esc(r.name)
}
function note(id){
 if(id===SELF)return people[SELF].bio;
 return esc(people[id].bio);
}
function countName(n,words=['участник','участника','участников']){
 return n+' '+words[(n%100>10&&n%100<20)?2:n%10===1?0:n%10>=2&&n%10<=4?1:2];
}
