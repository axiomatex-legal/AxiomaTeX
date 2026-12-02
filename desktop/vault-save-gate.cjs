'use strict';
const {randomUUID}=require('node:crypto');

/** One gate per authorized renderer. Both paths use the same VaultStore
 * transaction; invoke may yield during read-only preparation, while final
 * currency checks and atomic writes remain uninterrupted. A newer failed
 * barrier still supersedes older queued autosaves. */
class VaultSaveGate {
  constructor(store){this.store=store;this.session=null;this.sequence=0;}
  begin(){this.session=randomUUID();this.sequence=0;return this.session;}
  barrier({vaultToken,session,sequence}={}){
    const reply={vaultToken,session,sequence};
    if(session!==this.session||!session)return {...reply,ok:false,superseded:true,error:'The editor session changed. This save was superseded.'};
    if(!Number.isSafeInteger(sequence)||sequence<1||typeof vaultToken!=='string')return {...reply,ok:false,error:'Invalid vault save request.'};
    try{
      this.store.assertToken(vaultToken);
      if(sequence<=this.sequence)return {...reply,ok:false,superseded:true,error:'A newer save already superseded this request.'};
      this.sequence=sequence;
      return {...reply,ok:true};
    }catch(error){return {...reply,ok:false,error:error.message||'The vault could not be saved.'};}
  }
  save(request={}){
    const reply=this.barrier(request);if(!reply.ok)return reply;
    const {raw,vaultToken}=request;
    if(typeof raw!=='string')return {...reply,ok:false,error:'Invalid vault save request.'};
    try{
      const ok=this.store.save(raw,vaultToken),info=this.store.info();
      return {...reply,ok,error:ok?'':info.lastError||'Could not save this vault.',historyWarning:info.historyWarning||''};
    }catch(error){return {...reply,ok:false,error:error.message||'The vault could not be saved.'};}
  }
  async saveAsync(request={}){
    const reply=this.barrier(request);if(!reply.ok)return reply;
    const {raw,vaultToken,session,sequence}=request;
    if(typeof raw!=='string')return {...reply,ok:false,error:'Invalid vault save request.'};
    const isCurrent=()=>this.session===session&&this.sequence===sequence;
    try{
      const result=await this.store.saveAsync(raw,vaultToken,{isCurrent});
      if(!isCurrent())return {...reply,ok:false,superseded:true,error:'A newer editor session or save superseded this request.'};
      if(result.superseded)return {...reply,...result};
      const info=this.store.info();return {...reply,...result,error:result.ok?'':result.error||info.lastError||'Could not save this vault.',historyWarning:info.historyWarning||''};
    }catch(error){
      if(!isCurrent())return {...reply,ok:false,superseded:true,error:'A newer editor session or save superseded this request.'};
      return {...reply,ok:false,error:error.message||'The vault could not be saved.'};
    }
  }
}
module.exports={VaultSaveGate};
