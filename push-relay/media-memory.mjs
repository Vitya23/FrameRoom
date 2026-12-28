// In-process counterpart of the Firestore adapter for isolated client tests.
// Both document versions and chunk creation are checked before any mutation.
export function withMedia(store){
  const mediaDocs=new Map(),mediaChunks=new Map();
  let version=0;
  return Object.assign(store,{
    mediaDocs,mediaChunks,
    async mediaRead(id){
      return structuredClone(mediaDocs.get(id)??{id,value:null,version:null});
    },
    async mediaAccess(target,grantHash){
      return (await store.read(target)).value?.grants.includes(grantHash)===true;
    },
    async mediaBody(key){return mediaChunks.get(key);},
    async mediaCommit(changes,{put,remove=[]}={}){
      if(put&&mediaChunks.has(put.key))return false;
      if(changes.some(d=>(mediaDocs.get(d.id)?.version??null)!==d.version))return false;
      for(const {id,value} of changes){
        if(value===null)mediaDocs.delete(id);
        else mediaDocs.set(id,{id,value:structuredClone(value),version:++version});
      }
      if(put)mediaChunks.set(put.key,put.body);
      for(const key of remove)mediaChunks.delete(key);
      return true;
    },
    async mediaDue(now,limit){
      return structuredClone([...mediaDocs.values()].filter(d=>d.value.expires<=now)
        .sort((a,b)=>a.value.expires-b.value.expires).slice(0,limit));
    }
  });
}
