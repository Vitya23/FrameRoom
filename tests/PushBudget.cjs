'use strict';
// Usage: node tests/PushBudget.cjs old.log new.log
// Both files must come from the same PushFull scenario with FR_PUSH_USAGE=1.
const fs=require('node:fs'),assert=require('node:assert/strict');
const metrics=['attempts','requests','reads','writes','deletes','notifications',
 'requestBytes','responseBytes','readBytes','writeBytes','peakBytes','notificationBytes'];
function load(file){
 const prefix='LOCAL_RELAY_USAGE ';
 const lines=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(s=>s.startsWith(prefix));
 assert.equal(lines.length,1,'Expected one complete run per log');
 return JSON.parse(lines[0].slice(prefix.length));
}
const [old,next]=process.argv.slice(2).map(load);
assert.deepEqual(Object.keys(next.scenarios).sort(),Object.keys(old.scenarios).sort(),'Different workloads');
const errors=[];
function compare(name,a,b){
 const fields=[];
 for(const k of metrics){
  assert([a[k],b[k]].every(n=>Number.isSafeInteger(n)&&n>=0),name+' invalid '+k);
  if(b[k]>a[k])errors.push(name+' '+k+' '+a[k]+' -> '+b[k]);
  fields.push(a[k]===b[k]?a[k]:a[k]+'->'+b[k]);
 }
 for(const [op,n] of Object.entries(b.byOp))
  if(n>(a.byOp[op]||0))errors.push(name+' '+op+' '+(a.byOp[op]||0)+' -> '+n);
 console.log(name,fields.join(' '));
}
console.log('scenario',metrics.join(' '));
for(const name of Object.keys(old.scenarios))compare(name,old.scenarios[name],next.scenarios[name]);
compare('total',old,next);
assert.deepEqual(errors,[],'Increased local relay usage: '+errors.join(', '));
console.log('PASS no individual counter or byte increase, per operation and scenario');
