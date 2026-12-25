// Only offer tabs on which the user invoked this extension while the picker
// was open. No tab enumeration, content scripts, network or persistent data.
'use strict';
const panels=new Set();
chrome.runtime.onConnectExternal.addListener(port=>{
  const s=port.sender;
  if(port.name!=='source'||s.frameId!==0||!s.tab?.id||s.tab.incognito||
    !/^http:\/\/127\.0\.0\.1:57861\/[0-9a-f]{32}\/$/.test(s.url))return port.disconnect();
  const panel={port,tab:s.tab.id,offers:new Map()};
  const send=data=>port.postMessage(data);
  panels.add(panel);
  port.onDisconnect.addListener(()=>panels.delete(panel));
  port.onMessage.addListener(async msg=>{
    if(msg?.type==='ping')return send({type:'ready'});
    if(msg?.type!=='take')return;
    const entry=panel.offers.get(msg.key);
    panel.offers.delete(msg.key);
    let id=null;
    try{
      if(entry&&entry.until>Date.now()&&panels.size===1){
        const tab=await chrome.tabs.get(entry.tab);
        if(tab.url===entry.url&&!tab.pendingUrl)
          id=await chrome.tabCapture.getMediaStreamId({targetTabId:entry.tab,consumerTabId:panel.tab});
      }
    }catch{}
    if(panels.has(panel))send({type:'result',id,key:msg.key});
  });
  send({type:'ready'});
});
chrome.action.onClicked.addListener(tab=>{
  const [panel]=panels;
  if(!tab.id||tab.incognito||tab.pendingUrl||!/^https?:\/\//.test(tab.url))return;
  const valid=panels.size===1&&panel.tab!==tab.id;
  chrome.action.setBadgeText({tabId:tab.id,text:valid?'✓':'?'});
  chrome.action.setTitle({tabId:tab.id,title:valid?'Добавлено в FrameRoom':'Сначала откройте «Вкладка» в FrameRoom'});
  setTimeout(()=>{
    chrome.action.setBadgeText({tabId:tab.id,text:''}).catch(()=>{});
    chrome.action.setTitle({tabId:tab.id,title:'Добавить вкладку в FrameRoom'}).catch(()=>{});
  },3000);
  if(!valid)return;
  const key=crypto.randomUUID();
  for(const [k,e] of panel.offers)if(e.tab===tab.id||e.until<=Date.now()){
    panel.offers.delete(k);panel.port.postMessage({type:'remove',key:k});
  }
  if(panel.offers.size>=24)return;
  panel.offers.set(key,{tab:tab.id,until:Date.now()+120000,url:tab.url});
  panel.port.postMessage({type:'offer',key,title:(tab.title||'Вкладка').slice(0,180),site:new URL(tab.url).hostname});
});
function forget(tab){
  for(const panel of panels)for(const [key,e] of panel.offers)if(e.tab===tab){
    panel.offers.delete(key);panel.port.postMessage({type:'remove',key});
  }
}
chrome.tabs.onRemoved.addListener(forget);
chrome.tabs.onUpdated.addListener((id,info)=>{if(info.status==='loading')forget(id);});
