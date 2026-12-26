const $=(q,scope=root)=>scope.querySelector(q);
const $$=(q,scope=root)=>Array.from(scope.querySelectorAll(q));
const app=$('#app'),dialog=$('#dialog'),popup=$('#popup'),hint=$('#tooltip');
const S=state, here=()=>rooms[S.room];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(id,n=20)=>`<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" class="icon" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${ICONS[id]||''}</svg>`;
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
const ava=(id,size=36,status=false)=>`<span class="avatar" style="--size:${size}px"><img src="${esc(personAvatar(people[id]))}" alt="" draggable="false">${status&&(id===SELF?people[id].uid:people[id]?.friend)?presenceDot(id):''}</span>`;
function groupMark(id,size=33){
 const symbols=[
 '<path fill="#fff" d="M9 4h6v2h3v3h2v11h-3v-2h-3v2h-4v-2H7v2H4V9h2V6h3Z"/><path fill="#5844D6" d="M8 10h2.8v4H8zm5.2 0H16v4h-2.8z"/>',
 '<g fill="#451b10">'+Array.from({length:10},(_,i)=>'<rect x="10.45" y="2" width="3.1" height="11" transform="rotate('+36*i+' 12 12)"/>').join('')+'</g>',
 '<path d="M2 17 8.4 5H12L5.6 17Zm5.5 0 6.3-12 6.6 12h-4l-2.6-5.6-2.4 5.6Z" fill="#082c30"/><circle cx="19.4" cy="6.1" r="2.2" fill="#082c30"/>',
 '<path d="M12 2q0 10 10 10-10 0-10 10 0-10-10-10Q12 12 12 2" fill="#311845"/>'
 ];
 return `<span class="gmark theme-${id%4}" style="--size:${size}px"><svg viewBox="0 0 24 24" width="78%" height="78%">${symbols[id%4]}</svg></span>`;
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
