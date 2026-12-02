import {createLanguageEngine} from './language-engine.mjs';
const engine=createLanguageEngine();
self.addEventListener('message',async event=>{
  const {id,method,args}=event.data||{};
  if(!Number.isSafeInteger(id)||!['check','suggest','lookup'].includes(method)||!Array.isArray(args))return;
  try {self.postMessage({id,result:await engine[method](...args)});}
  catch(error){self.postMessage({id,error:error?.message||'The bundled English files could not be opened.'});}
});
