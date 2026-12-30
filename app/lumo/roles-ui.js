// Role IDs belong to the current group. Render only local person numbers and
// colours validated here. The state layer checks each mutation independently.
function roleGroup30(r){
 if(!r||r.guest||r.retired)return null;
 if(r.g!=null)return groups[r.g]||null;
 return r.gid&&(r.kind==='group'||r.channels)?r:null;
}
function roleVoice30(r){
 const g=roleGroup30(r);
 return !g||groupRoles30.can(g,'voice');
}
function roleReadOnly30(r){
 const g=roleGroup30(r);
 return !!g&&!groupRoles30.can(g,'write');
}
const roleTint30=color=>/^#[0-9a-f]{6}$/i.test(color)?color:'#9486f4';
function roleBadge30(g,i,compact=false){
 if(!g||g.retired)return '';
 const role=groupRoles30.role(g,i);
 if(!role||compact&&role.id==='member'&&role.name==='Участник')return '';
 return `<span class="roleBadge30" style="--person:${roleTint30(role.color)}" title="${esc(role.name)}"><i></i><span class="cut">${esc(role.name)}</span></span>`;
}
function roleCanRemove30(g,i){
 if(!g||g.retired||i===SELF||people[i]?.uid===g.owner)return false;
 const role=groupRoles30.role(g,i);
 return !!role&&(groupRoles30.isOwner(g)||role.id==='member'&&groupRoles30.can(g,'remove'));
}
const rolePalette30=['#818cf8','#ae87ff','#ec77be','#ed6d76','#f39554','#eeb83d','#78c853','#35be97','#36b6ce','#579cf6'];
const roleGrants30=[
 ['write','Писать сообщения','Текст, файлы и голосовые сообщения','chat'],
 ['voice','Участвовать в звонках','Входить в голосовые разговоры','head'],
 ['inviteVoice','Приглашать в звонок','Гости не получат доступ к переписке','phone'],
 ['inviteGroup','Приглашать в группу','Друзья получат базовую роль','add'],
 ['channels','Управлять каналами','Создавать и настраивать каналы и категории','hash'],
 ['remove','Исключать участников','Только людей с базовой ролью','leaveView']
];
function openRoles30(target,direct,back,selected){
 const active=()=>direct?rooms[target]:groups[target],g=active();
 if(!g||g.retired||!groupRoles30.role(g,SELF))return;
 const owner=groupRoles30.isOwner(g);
 const users=()=>[SELF,...(direct?g.people:g.members).filter(i=>i!==SELF&&people[i])];
 const list=()=>groupRoles30.list(g);
 const current=i=>groupRoles30.role(g,i);
 const peopleFor=id=>users().filter(i=>current(i)?.id===id);
 const valid=()=>!signal.aborted&&active()===g&&!g.retired&&groupRoles30.isOwner(g)===owner&&!!current(SELF);
 const base=()=>list().find(r=>r.id==='member');
 const get=id=>list().find(r=>r.id===id);
 const signature=()=>JSON.stringify([g.version,list(),users().map(i=>[i,current(i)?.id])]);
 const narrow=()=>frMobile||innerWidth<720;
 const grants=roleGrants30.filter(([key])=>!direct||key!=='channels');
 const initial=selected&&get(selected)||(!owner&&current(SELF))||base();
 if(!initial)return;
 let role=initial,draft=null,snapshot=signature(),dirty=false,view=narrow()?'list':'edit',status='';
 const editable=()=>owner&&valid()&&signature()===snapshot;
 const zone=()=>$('.roleArea30',dialog);
 const rootCheck=()=>S.dialog==='roles30'&&dialog.open&&valid();
 const button=(key,label,symbol='',extra='')=>`<button type="button" data-role-action="${key}" ${extra}>${symbol?frIcon(symbol,18):''}<span>${label}</span></button>`;
 const marker=c=>`<i class="roleDot30" style="--person:${roleTint30(c)}"></i>`;
 const row=r=>`<button type="button" data-role-id="${esc(r.id)}" aria-current="${r.id===role?.id}">${marker(r.color)}
  <span class="cut">${esc(r.name)}</span><small>${peopleFor(r.id).length}</small>${frIcon('next',16)}</button>`;
 const listHtml=()=>{
  const roles=list();
  return `<div class="roleList30">
   <div class="roleListHead30"><b>Роли</b><small>${roles.length} из 12</small></div>
   ${owner?button('create','Новая роль','plus',roles.length>=12?'disabled':''):''}
   ${roles.filter(r=>r.id!=='member').map(row).join('')}
   <small class="roleBase30">Базовая роль</small>${row(base())}
   <small>Выдаётся при вступлении в группу.</small>
   ${!owner?'<small class="roleOwner30">Роли меняет владелец группы.</small>':''}
  </div>`;
 };
 const titleHtml=()=>`<div class="roleTabs30">
  ${button('edit','Права','shield','aria-pressed="'+(view==='edit')+'"')}
  ${button('people','Участники · '+users().length,'friends','aria-pressed="'+(view==='people')+'" '+(!role?'disabled':''))}
 </div>`;
 const editHtml=()=>{
  const v=draft||role;
  const samples=rolePalette30.map(c=>`<button type="button" aria-label="Цвет ${c}" data-tint="${c}" style="--person:${c}" aria-pressed="${v.color.toLowerCase()===c}">${frIcon('done',16)}</button>`).join('');
  const grant=([key,label,desc,icon])=>`<button type="button" class="roleGrant30" role="switch" data-grant="${key}" aria-checked="${v.permissions.includes(key)}" ${owner?'':'disabled'}>
   ${frIcon(icon,18)}<span class="grow"><b>${label}</b><small>${desc}</small></span><i></i></button>`;
  return `<section class="roleEdit30">
   <div class="rolePreview30" style="--person:${roleTint30(v.color)}"><i></i><b class="cut">${esc(v.name||'Новая роль')}</b><small>${role?countName(peopleFor(role.id).length):'Новая'}</small></div>
   ${owner?`<label class="roleName30">Название роли<input id="roleName30" maxlength="28" autocomplete="off" spellcheck="false" placeholder="Например, Модератор" value="${esc(v.name)}"></label>
    <div class="roleColor30"><b>Цвет роли</b><input aria-label="Цвет роли в формате HEX" id="roleHex30" maxlength="7" spellcheck="false" value="${roleTint30(v.color)}"></div>
    <div class="roleTints30">${samples}</div>`:''}
   <h3>Общение</h3>${grants.slice(0,3).map(grant).join('')}
   <h3>Управление группой</h3>${grants.slice(3).map(grant).join('')}
   ${owner&&role&&role.id!=='member'?button('delete','Удалить роль','x'):''}
  </section>`;
 };
 const memberRow=i=>{
  const r=current(i);
  if(!r)return '';
  const locked=!owner||i===SELF||r.id==='owner';
  const choices=locked?'':list().map(item=>`<option value="${esc(item.id)}" ${item.id===r.id?'selected':''}>${esc(item.name)}</option>`).join('');
  return `<div class="roleUser30" data-role-user="${i}">${ava(i,32,true)}<span class="grow"><b class="cut">${displayName(i)}</b>
   <small class="cut">${i===SELF?'Вы':esc(people[i].status||'')}</small></span>
   ${locked?roleBadge30(g,i):`<label class="roleAssign30">${marker(r.color)}<select data-assign="${i}" aria-label="Роль · ${displayName(i)}">${choices}</select></label>`}
  </div>`;
 };
 const peopleHtml=()=>{
  const ordered=users().sort((a,b)=>Number(current(b)?.id===role.id)-Number(current(a)?.id===role.id));
  return `<section class="roleUsers30"><small>${owner?'У каждого участника одна роль. Выбор сохраняется сразу.':'Назначать роли может владелец группы.'}</small>
   ${ordered.length>6?'<input type="search" id="roleFind30" placeholder="Найти участника" aria-label="Найти участника">':''}
   ${ordered.map(memberRow).join('')}<small data-empty-roles hidden>Никого не нашли</small></section>`;
 };
 const confirmation=()=>`<section class="roleDelete30"><h3>Удалить роль «${esc(role.name)}»?</h3>
  <p>${peopleFor(role.id).length?'Все с этой ролью получат базовую роль «'+esc(base().name)+'» и её права.':'Эта роль никому не назначена.'}</p>
  ${peopleFor(role.id).map(i=>`<div class="roleUser30">${ava(i,30)}<b class="cut">${displayName(i)}</b></div>`).join('')}</section>`;
 function show(){
  if(!valid()){dismiss();toast('Права доступа изменились.');return;}
  if(!draft&&role)draft={name:role.name,color:role.color,permissions:[...role.permissions]};
  const removing=view==='delete',editing=owner&&view==='edit';
  const content=`<div class="roleFrame30" data-role-view="${view}">${listHtml()}
   <div class="roleArea30 scroll">${view==='list'?'':removing?confirmation():titleHtml()+(view==='people'?peopleHtml():editHtml())}</div>
  </div>`;
  const foot=`<small class="roleFeedback30" role="status">${esc(status)}</small>
   ${button('back',removing?'Отмена':!role?'Отменить':view==='list'||!narrow()?'К группе':'Все роли','back','class="btn quiet"')}
   ${removing?button('confirm','Удалить','','class="btn red"'):editing?button('save',role?'Сохранить':'Создать роль','','class="btn primary" '+(!dirty?'disabled':'')):''}`;
  present('roles30','Роли группы',content,foot,'detail30 rolesSheet30');
  status='';
  const frame=$('.roleFrame30',dialog),footer=$('.sheet-foot',dialog);
  const feedback=(msg,warn=false)=>{
   const note=$('.roleFeedback30',footer);
   note.textContent=msg;note.classList.toggle('error30',warn);
  };
  const outdated=()=>feedback('Состав или права изменились. Откройте роли заново.',true);
  const active=()=>frame.isConnected&&rootCheck();
  const name=$('#roleName30',frame),hex=$('#roleHex30',frame);
  const changed=()=>{
   if(!active()||!editing)return;
   const preview=$('.rolePreview30',frame);
   draft.name=name.value;
   const c=hex.value.trim();
   draft.color=(c.startsWith('#')?c:'#'+c).toLowerCase();
   const correct=/^#[0-9a-f]{6}$/.test(draft.color);
   hex.setAttribute('aria-invalid',String(!correct));
   $('b',preview).textContent=draft.name.trim()||'Новая роль';
   if(correct)preview.style.setProperty('--person',draft.color);
   for(const el of $$('[data-tint]',frame))el.setAttribute('aria-pressed',String(draft.color===el.dataset.tint));
   dirty=!role||role.name!==draft.name||role.color.toLowerCase()!==draft.color||
    role.permissions.length!==draft.permissions.length||role.permissions.some(p=>!draft.permissions.includes(p));
   $('[data-role-action=save]',footer).disabled=!dirty;
   $('[data-role-action=back] span',footer).textContent=dirty||!role?'Отменить':narrow()?'Все роли':'К группе';
   feedback('');
  };
  if(editing){
   name.oninput=changed;hex.oninput=changed;
   if(!role)name.focus({preventScroll:true});
  }
  const find=$('#roleFind30',frame);
  if(find)find.oninput=()=>{
   let shown=0;
   for(const el of $$('[data-role-user]',frame)){
    el.hidden=!people[+el.dataset.roleUser].display.toLowerCase().includes(find.value.trim().toLowerCase());
    if(!el.hidden)shown++;
   }
   $('[data-empty-roles]',frame).hidden=!!shown;
  };
  for(const select of $$('[data-assign]',frame)){
   const id=+select.dataset.assign,previous=select.value;
   select.onchange=()=>{
    if(!active())return;
    const value=select.value;
    if(!editable()||!get(value)||!users().includes(id)||current(id)?.id!==previous||!groupRoles30.assign(g,id,value)){
     select.value=previous;outdated();return;
    }
    const y=zone().scrollTop,q=find?.value;
    status='Роль назначена';snapshot=signature();render();show();
    const next=$('#roleFind30',dialog);
    if(next&&q){next.value=q;next.oninput();}
    zone().scrollTop=y;
    $('[data-assign="'+id+'"]',dialog)?.focus({preventScroll:true});
   };
  }
  frame.onclick=footer.onclick=e=>{
   const el=e.target.closest('button');
   if(!el||el.disabled||!active())return;
   const {roleId,roleAction:a,tint,grant}=el.dataset;
   if(a==='back'&&view==='delete'){view='edit';show();return;}
   if(a==='back'&&view==='list'){back();return;}
   if(!valid()||signature()!==snapshot)return outdated();
   if(editing&&tint){hex.value=tint;changed();return;}
   if(editing&&grant){
    const enabled=!draft.permissions.includes(grant);
    draft.permissions=enabled?[...draft.permissions,grant]:draft.permissions.filter(k=>k!==grant);
    el.setAttribute('aria-checked',String(enabled));changed();return;
   }
   if(a==='save'&&editing){
    const payload={name:chatStore.clean(draft.name,28),color:draft.color,permissions:[...draft.permissions]};
    if(role)payload.id=role.id;
    if(!payload.name){name.focus();return feedback('Введите название роли.',true);}
    if(!/^#[0-9a-f]{6}$/i.test(payload.color)){hex.focus();return feedback('Укажите цвет в формате #AABBCC.',true);}
    const before=list().slice();
    if(payload.name.toLowerCase()==='владелец'||before.some(r=>r.id!==role?.id&&r.name.toLowerCase()===payload.name.toLowerCase()))return feedback('Такое название уже занято.',true);
    if(!editable()||!groupRoles30.save(g,payload))return feedback('Не удалось сохранить роль. Проверьте состав группы.',true);
    role=role?get(role.id):list().find(r=>!before.some(prev=>prev.id===r.id));
    status='Роль сохранена';draft=null;dirty=false;snapshot=signature();render();show();return;
   }
   if(a==='confirm'&&view==='delete'&&role?.id!=='member'&&editable()){
    if(!groupRoles30.remove(g,role.id))return feedback('Не удалось удалить роль.',true);
    status='Роль удалена';role=base();draft=null;dirty=false;snapshot=signature();view=narrow()?'list':'edit';render();show();return;
   }
   if(dirty&&a!=='back')return feedback('Сохраните изменения или отмените их.',true);
   if(a==='back'){
    if(dirty||!role){
     dirty=false;draft=null;role=role||base();view=narrow()?'list':'edit';
    }else if(narrow()){view='list';}
    else return back();
   }else if(roleId&&get(roleId)){role=get(roleId);draft=null;view='edit';}
   else if(a==='create'&&owner&&list().length<12){
    const initial=base();
    role=null;draft={name:'',color:rolePalette30[list().length%rolePalette30.length],permissions:[...initial.permissions]};
    view='edit';
   }else if(a==='delete'&&editing&&role&&role.id!=='member'){view='delete';}
   else if((a==='edit'||a==='people')&&role)view=a;
   else return;
   show();
  };
 }
 show();
}
