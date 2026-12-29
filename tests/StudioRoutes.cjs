'use strict';
// The Android 3.0 inbox and the current conversation occupy separate screens.
// Use the same navigation a person would use. Never change app state directly.
const ui=(p,q)=>p.locator('#frameLumo '+q).first();
async function listIfNeeded(p){
 const back=ui(p,'#app.android [data-do=list30]:visible');
 if(await back.isVisible())await back.click();
}
async function settings(p){
 await listIfNeeded(p);
 const account=ui(p,'#app .phNav [data-val=account]');
 if(await account.isVisible())await account.click();
 await ui(p,'#app [data-do=settings]:visible').click();
}
async function direct(p){
 if(!await ui(p,'#compose').isVisible()){
  await ui(p,'#app .navlist [data-val=friends]:visible').click();
  await ui(p,'#app [data-val=all]:visible').click();
  await ui(p,'#app .friend-row [data-do=dm]:visible').click();
 }
 await ui(p,'#compose').waitFor();
}
// F02 deliberately separates opening an incoming request from accepting it.
// Legacy test clients bypass this helper explicitly in the calling scenario.
async function confirmFriend(p){
 const form=ui(p,'#dialog[open] .verifyFriend30');
 await form.waitFor();
 if(!/[A-F0-9]{8}\b/i.test(await form.innerText()))throw Error('Missing friend code suffix');
 await ui(p,'#dialog[open] [data-id="F02.confirm"]').click();
 await form.waitFor({state:'hidden'});
}
module.exports={settings,listIfNeeded,direct,confirmFriend};
