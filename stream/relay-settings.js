// Hosting and volunteering are separate permissions, both off by default.
// A viewer may decline to forward for one room without changing the next one.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const key='frameroom-distribution-v1';
  const cast=$('relayCast'),help=$('relayHelp'),upload=$('relayUpload'),limit=$('relayHostLimit');
  const notice=$('relayNotice'),choice=$('relayJoinHelp');
  const allowed=(input,value)=>[...input.options].some(o=>o.value===value);
  const showText=(el,text)=>{el.textContent=text;el.hidden=!text;};
  let prefs={cast:false,help:false,upload:'20',limit:'off',percent:100},busy=false,storageError=false;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(saved&&typeof saved.cast==='boolean'&&typeof saved.help==='boolean'&&
      allowed(upload,saved.upload)&&allowed(limit,saved.limit)){
      prefs={cast:saved.cast,help:saved.help,upload:saved.upload,limit:saved.limit,
        percent:Number.isInteger(saved.percent)&&saved.percent>=0&&saved.percent<=100?saved.percent:100};
    }
  }catch{} // A missing or invalid record cannot enable sharing.

  function render(){
    cast.checked=prefs.cast;help.checked=prefs.help;
    upload.value=prefs.upload;limit.value=prefs.limit;
    cast.disabled=help.disabled=busy;
    upload.disabled=busy||!prefs.help;
    limit.disabled=busy||!prefs.cast;
    $('relayHostBox').hidden=!prefs.cast;
    $('standardVideoBudget').hidden=$('budgetHint').hidden=prefs.cast;
    $('adaptive').closest('label').hidden=$('qualityModeHint').hidden=prefs.cast;
    const note=storageError?'Не удалось сохранить выбор. Проверьте настройки при следующем запуске.':
      busy?'Изменения доступны после выхода из комнаты.':'';
    showText($('relayHelpState'),note);showText($('relayCastState'),note);
  }
  function change(e){
    // Host controls live in #options but do not change the capture settings.
    e.stopPropagation();
    if(!busy&&allowed(upload,upload.value)&&allowed(limit,limit.value)){
      prefs={...prefs,cast:cast.checked,help:help.checked,upload:upload.value,limit:limit.value};
      try{localStorage.setItem(key,JSON.stringify(prefs));storageError=false;}
      catch{
        storageError=true;
        // Don't preserve stale consent if an updated record no longer fits.
        try{localStorage.removeItem(key);}catch{}
      }
    }
    render();
    if(e.target===cast||e.target===limit)cast.dispatchEvent(new Event('hostchange'));
  }
  for(const field of [cast,limit,help,upload])field.addEventListener('change',change);

  // The chosen cap, not a guessed broadband speed, defines 100%.
  const capacity=()=>prefs.help?Number(prefs.upload)*prefs.percent/100:0;
  choice.onchange=()=>{$('relayWatchOnly').hidden=choice.checked;};
  function confirmJoin({room,host,hideIp,directOnly},onConfirm){
    if(busy||notice.open)return;
    const offered=directOnly?0:capacity();
    $('relayNoticeTitle').textContent=directOnly?'Стабильный битрейт':'Распределённый показ';
    $('relayJoinSource').textContent=directOnly?'Видео и звук передаёт только ведущий.':
      'Видео может прийти от другого зрителя, даже если его нет у вас в друзьях. Звук передаёт ведущий.';
    $('relayJoinSlots').hidden=directOnly;
    $('relayNoticeDetail').textContent='«'+room+'» · '+host;
    $('relayJoinPrivacy').textContent=hideIp
      ?'Скрытие IP включено. Если TURN недоступен, прямого подключения не будет.'
      :(directOnly?'При прямом соединении ведущему может быть виден ваш IP.':'При прямом соединении другим участникам может быть виден ваш IP.')+
        ' Скрытие IP можно включить в разделе «Безопасность» до входа.';
    $('relayJoinChoice').hidden=!offered;
    choice.disabled=!offered;choice.checked=!!offered;
    $('relayJoinHint').textContent='Пересылать видео другим зрителям. Лимит отдачи — '+offered+' Мбит/с.';
    $('relayWatchOnly').hidden=choice.checked;
    $('relayJoinAccept').onclick=()=>{
      if(!notice.open||busy)return;
      const amount=choice.checked?Math.min(offered,capacity()):0;
      notice.close();
      onConfirm(amount);
    };
    notice.showModal();
  }
  notice.addEventListener('close',()=>{
    if(!notice.open)$('relayJoinAccept').onclick=null;
  });
  window.FrameRelaySettings={
    casting:()=>prefs.cast,
    help:capacity,
    percent:()=>prefs.percent,
    setPercent(n){
      if(busy||!prefs.help||!Number.isInteger(n)||n<0||n>100)return false;
      prefs.percent=n;change({stopPropagation(){},target:upload});return !storageError;
    },
    hostLimit:()=>prefs.limit==='off'?Infinity:Number(prefs.limit),
    setBusy(on){
      if(!!on===busy)return;
      busy=!!on;
      if(busy&&notice.open)notice.close();
      render();
    },
    status(text){showText($('relayStats'),text||'');},
    confirmJoin
  };
  render();
})();
