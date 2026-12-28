// Shared primitives for the mailbox and the temporary encrypted parts.
export class Failure extends Error {
  constructor(status,reason){super(reason);this.status=status;}
}
export const invalid=()=>{throw new Failure(400,'invalid');};
export const denied=()=>{throw new Failure(403,'denied');};
export const retry=()=>{throw new Failure(503,'retry');};
export const allowed=(list,target)=>list==='*'||list.split(',').some(v=>v.trim()===target);
export async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
