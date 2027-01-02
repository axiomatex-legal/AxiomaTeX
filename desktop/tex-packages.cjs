'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const {randomBytes}=require('node:crypto');
const {publicAddress}=require('./fonts.cjs');
const {LIMITS,NAME,sha512,runtimePath,xzDecode,parseTlpdb,extractRuntimeTar}=require('./tex-archive.cjs');
// Keep the historic repository generation compatible with the frozen kernel.
const REPOSITORIES=Object.freeze([
  'https://ftp.tu-chemnitz.de/pub/tug/historic/systems/texlive/2023/tlnet-final/',
  'https://texlive.texjp.org/2023/tlnet/',
  'https://ftp.tug.org/historic/systems/texlive/2023/tlnet-final/',
  'https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2023/tlnet-final/',
]);
const UNSUPPORTED=Object.freeze({fontspec:'requires XeLaTeX or LuaLaTeX','unicode-math':'requires XeLaTeX or LuaLaTeX',polyglossia:'requires XeLaTeX or LuaLaTeX',luaotfload:'requires LuaLaTeX',luacode:'requires LuaLaTeX',luatexbase:'requires LuaLaTeX',luamplib:'requires LuaLaTeX',minted:'requires an external Pygments executable',pythontex:'requires external Python execution',sagetex:'requires an external Sage executable'});
const UNICODE_ENGINE_PACKAGES=new Set(['fontspec','unicode-math','polyglossia']);
const LUA_ENGINE_PACKAGES=new Set(['luaotfload','luacode','luatexbase','luamplib']);
const ENGINE_BRIDGE_PACKAGES=Object.freeze(['cancel','braket','slashed','tensor','bm','physics','mathtools']);
function normalizeCompilerId(compiler){return compiler==='xelatex'||compiler==='lualatex'||compiler==='texyon'?compiler:'pdflatex';}
function unsupportedReasonFor(name,compiler='pdflatex'){
  const reason=UNSUPPORTED[name];
  if(!reason)return null;
  const engine=normalizeCompilerId(compiler);
  if(engine==='pdflatex')return name+' '+reason+'. AxiomaTeX uses PDFLaTeX.';
  if(UNICODE_ENGINE_PACKAGES.has(name))return null;
  if(LUA_ENGINE_PACKAGES.has(name)){
    if(engine==='lualatex')return null;
    const label=engine==='texyon'?'TeXyoN':'XeLaTeX';
    return name+' '+reason+'. Switch this note\'s compiler to LuaLaTeX instead of '+label+'.';
  }
  return name+' '+reason+'. AxiomaTeX runs sandboxed offline engines without external shell execution.';
}
const BUILTIN_CORE={latex:'latex.ltx','latex-bin':'pdflatex.fmt',l3kernel:'expl3.sty',l3packages:'xparse.sty',pdftex:'pdflatex.fmt',kpathsea:'pdflatex.fmt',tex:'plain.tex'};
function normalizeNames(names) {
  if(!Array.isArray(names)||names.length>200)throw new Error('Enter at most 200 LaTeX package names.');
  return [...new Set(names.map(name=>{if(typeof name!=='string'||!NAME.test(name)||name.endsWith('.sty'))throw new Error('Enter package names only, such as amsmath, graphicx or hyperref.');return name;}))];
}
function errorMessage(error){return error?.name==='AbortError'||error?.name==='TimeoutError'?'The package server timed out. Try again when the internet connection is available.':String(error?.message||error);}
function validatePackageUrl(value,base){
  let parsed;
  try{parsed=base?new URL(value,base):new URL(String(value));}
  catch{throw new Error('The package server returned an invalid redirect.');}
  if(parsed.protocol!=='https:'||parsed.username||parsed.password)throw new Error('The package server redirected to an insecure connection.');
  const host=parsed.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  if(!host||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||(!net.isIP(host)&&!host.includes('.'))||(net.isIP(host)&&!publicAddress(host))){
    throw new Error('The package server redirected to a private or invalid host.');
  }
  return parsed;
}
function literalPackageDependencies(resources,entryNames,compiler='pdflatex') {
  const result=new Set(),styles=new Map(),seen=new Set();
  for(const resource of resources)if(/\.(?:sty|cls)$/.test(resource.path))styles.set(path.posix.basename(resource.path),resource);
  // Follow only relevant entry points and their local style references. An
  // archive can contain obsolete wrappers which the requested package never uses.
  const pending=entryNames?[...entryNames].flatMap(name=>[name+'.sty',name+'.cls']).filter(name=>styles.has(name)):[...styles.keys()];
  for(let i=0;i<pending.length;i++) {
    const file=pending[i];if(seen.has(file))continue;seen.add(file);const resource=styles.get(file);
    const text=Buffer.from(resource.base64,'base64').toString('utf8').replace(/(?<!\\)%[^\r\n]*/g,'');
    for(const match of text.matchAll(/\\(?:RequirePackage(?:WithOptions)?|usepackage|LoadClass(?:WithOptions)?)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g))for(const name of match[1].split(',').map(x=>x.trim()))if(NAME.test(name)&&!unsupportedReasonFor(name,compiler)){result.add(name);if(styles.has(name+'.sty')&&!seen.has(name+'.sty'))pending.push(name+'.sty');if(styles.has(name+'.cls')&&!seen.has(name+'.cls'))pending.push(name+'.cls');}
    for(const match of text.matchAll(/\\(?:input|InputIfFileExists)\s*\{\s*([^{}]+\.sty)\s*\}/g)){const name=path.posix.basename(match[1].trim());if(styles.has(name)&&!seen.has(name))pending.push(name);}
  }
  return [...result];
}
const RESERVED_WINDOWS_NAMES=/^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
const RENAME_RETRY_DELAYS=[15,30,60,120];
async function renameWithRetryAsync(temp,destination){
  for(let attempt=0;;attempt++){
    try{await fs.rename(temp,destination);return;}
    catch(error){
      if(process.platform!=='win32'||(error?.code!=='EPERM'&&error?.code!=='EBUSY')||attempt>=RENAME_RETRY_DELAYS.length)throw error;
      await new Promise(resolve=>setTimeout(resolve,RENAME_RETRY_DELAYS[attempt]));
    }
  }
}
class TexPackageManager {
  constructor({root,builtInIndexPath,fetchImpl=globalThis.fetch,timeoutMs=45000,mirrorDelayMs=1500}={}) {
    if(!root||!path.isAbsolute(root)||!builtInIndexPath)throw new Error('A dedicated package folder and bundled TeX index are required.');
    this.root=path.resolve(root);this.builtInIndexPath=builtInIndexPath;this.fetchImpl=fetchImpl;this.timeoutMs=timeoutMs;this.mirrorDelayMs=Number.isFinite(mirrorDelayMs)&&mirrorDelayMs>=0?mirrorDelayMs:1500;this.repository=REPOSITORIES[0];this._queue=Promise.resolve();this._catalog=null;this._builtins=null;this._engineBuiltins=null;
  }
  async _builtIn(compiler='pdflatex'){
    const engine=normalizeCompilerId(compiler);
    if(engine==='pdflatex'){
      if(!this._builtins)this._builtins=new Set(Object.keys(JSON.parse(await fs.readFile(this.builtInIndexPath,'utf8'))));
      return this._builtins;
    }
    if(!this._engineBuiltins){
      try{
        const raw=JSON.parse(await fs.readFile(path.join(path.dirname(this.builtInIndexPath),'engine-builtins.json'),'utf8'));
        const makeSet=list=>{
          const set=new Set(Object.values(BUILTIN_CORE));
          for(const name of list||[]){set.add(name+'.sty');set.add(name+'.cls');set.add(name+'.bst');}
          for(const name of ENGINE_BRIDGE_PACKAGES){set.add(name+'.sty');}
          return set;
        };
        this._engineBuiltins={texyon:makeSet(raw.texyon),busytex:makeSet(raw.busytex)};
      }catch{
        const fallback=new Set(Object.values(BUILTIN_CORE));
        this._engineBuiltins={texyon:fallback,busytex:fallback};
      }
    }
    return engine==='texyon'?this._engineBuiltins.texyon:this._engineBuiltins.busytex;
  }
  async _folder(){await fs.mkdir(this.root,{recursive:true});const stat=await fs.lstat(this.root);if(stat.isSymbolicLink()||!stat.isDirectory())throw new Error('The package folder must be a real local directory.');}
  async _safePath(relative,{directory=false,create=true}={}) {
    if(typeof relative!=='string'||relative.split('/').some(x=>!x||x==='.'||x==='..'||!/^[A-Za-z0-9_+.-]+$/.test(x)||/[. ]$/.test(x)||RESERVED_WINDOWS_NAMES.test(x)))throw new Error('Invalid package storage path.');
    const parts=relative.split('/');let current=this.root;const rootStat=await fs.lstat(current);
    if(rootStat.isSymbolicLink()||!rootStat.isDirectory())throw new Error('The package folder is not a safe directory.');
    for(let i=0;i<parts.length;i++) {
      current=path.join(current,parts[i]);const isDir=i<parts.length-1||directory;let stat;
      try{stat=await fs.lstat(current);}catch(error){if(error.code!=='ENOENT'||!create)throw error;if(isDir)await fs.mkdir(current);continue;}
      if(stat.isSymbolicLink()||(isDir?!stat.isDirectory():!stat.isFile()))throw new Error('A package cache path has been replaced by a link or another file type.');
    }
    return current;
  }
  async _write(relative,bytes){const destination=await this._safePath(relative),temporary=path.join(path.dirname(destination),'.tmp-'+randomBytes(6).toString('hex'));let handle;try{handle=await fs.open(temporary,'wx',0o600);await handle.writeFile(bytes);await handle.sync().catch(err=>{if(!['EINVAL','EPERM','ENOTSUP'].includes(err?.code))throw err;});await handle.close();handle=undefined;await renameWithRetryAsync(temporary,destination);}finally{if(handle)await handle.close().catch(()=>{});await fs.unlink(temporary).catch(()=>{});}}
  async _read(relative,maxBytes){const filename=await this._safePath(relative,{create:false}),stat=await fs.stat(filename);if(stat.size>maxBytes)throw new Error('A package cache file exceeds its size limit.');return fs.readFile(filename);}
  async _fetch(url,maxBytes,{signal}={}) {
    const timeout=AbortSignal.timeout(this.timeoutMs),requestSignal=signal?AbortSignal.any([timeout,signal]):timeout;
    let currentUrl=validatePackageUrl(url).href,response=null,reader;
    try{
      for(let redirects=0;;redirects++){
        response=await this.fetchImpl(currentUrl,{signal:requestSignal,redirect:'manual'});
        requestSignal.throwIfAborted();
        if([301,302,303,307,308].includes(response.status)){
          await response.body?.cancel?.().catch(()=>{});
          if(redirects>=5)throw new Error('The package server redirected too many times.');
          const location=response.headers?.get?.('location')||response.headers?.get?.('Location');
          if(!location)throw new Error('The package server returned an invalid redirect.');
          currentUrl=validatePackageUrl(location,currentUrl).href;
          continue;
        }
        break;
      }
      if(!response.ok)throw new Error('The package server returned HTTP '+response.status+'.');
      if(response.url)validatePackageUrl(response.url);
      const declared=Number(response.headers?.get?.('content-length'));if(Number.isFinite(declared)&&declared>maxBytes)throw new Error('The package download exceeds its size limit.');
      reader=response.body?.getReader();if(!reader)throw new Error('The package server returned an empty response.');
      let total=0;const chunks=[];
      for(;;){const {done,value}=await reader.read();requestSignal.throwIfAborted();if(done)break;total+=value.byteLength;if(total>maxBytes)throw new Error('The package download exceeds its size limit.');chunks.push(Buffer.from(value));}
      return Buffer.concat(chunks,total);
    }catch(error){if(reader)await reader.cancel().catch(()=>{});else await response?.body?.cancel?.().catch(()=>{});throw error;}
    finally{reader?.releaseLock();}
  }
  // A stalled historic mirror must not hold the next one behind a 45-second
  // timeout. Start one extra pinned mirror every 1.5 seconds, at most four;
  // immediate failures advance immediately. The operation verifies its bytes
  // before it can win. Only that winner is written to the package cache.
  _mirrors(repositories,operation) {
    return new Promise((resolve,reject)=>{
      const controllers=[],failures=[];let next=0,active=0,settled=false,timer;
      const launch=()=>{
        if(settled||next>=repositories.length)return;clearTimeout(timer);
        const index=next++,repository=repositories[index],controller=new AbortController();controllers.push(controller);active++;
        if(next<repositories.length)timer=setTimeout(launch,this.mirrorDelayMs);
        Promise.resolve().then(()=>operation(repository,controller.signal)).then(value=>{
          active--;if(settled)return;settled=true;clearTimeout(timer);
          for(const other of controllers)if(other!==controller)other.abort();
          resolve({repository,value});
        },error=>{
          active--;controller.abort();if(settled)return;failures[index]=errorMessage(error);
          if(next<repositories.length)launch();
          else if(!active){settled=true;clearTimeout(timer);reject(new Error(failures.filter(Boolean).join(' ')));}
        });
      };
      launch();
    });
  }
  async _catalogue({network=true}={}) {
    if(this._catalog)return this._catalog;
    try {
      const saved=JSON.parse((await this._read('catalogue.json',LIMITS.catalogBytes+2048)).toString());
      if(saved.release!=='2023'||!REPOSITORIES.includes(saved.repository)||typeof saved.text!=='string'||sha512(saved.text)!==saved.sha512)throw new Error('The saved package catalogue failed its checksum.');
      this.repository=saved.repository;this._catalog=parseTlpdb(saved.text);return this._catalog;
    }catch(error){if(!network)throw error;}
    try {
      const {repository,value}=await this._mirrors(REPOSITORIES,async(repository,signal)=>{
        const [compressed,hashBytes]=await Promise.all([this._fetch(repository+'tlpkg/texlive.tlpdb.xz',16*1024*1024,{signal}),this._fetch(repository+'tlpkg/texlive.tlpdb.sha512',1024,{signal})]);
        const expected=hashBytes.toString('ascii').trim().split(/\s+/)[0];if(!/^[a-fA-F0-9]{128}$/.test(expected))throw new Error('The repository did not provide a valid SHA-512 catalogue checksum.');
        const plain=await xzDecode(compressed,LIMITS.catalogBytes);if(sha512(plain)!==expected.toLowerCase())throw new Error('The TeX package catalogue checksum did not match.');
        signal.throwIfAborted();const text=plain.toString('utf8');return {text,catalog:parseTlpdb(text),sha512:expected.toLowerCase()};
      });
      await this._write('catalogue.json',JSON.stringify({release:'2023',repository,sha512:value.sha512,text:value.text}));
      this.repository=repository;this._catalog=value.catalog;return this._catalog;
    }catch(error){throw new Error('Could not reach the TeX Live 2023 package archive. Existing installed packages still work offline. '+errorMessage(error));}
  }
  _owner(catalog,name){return catalog.owners.get(name+'.sty')||catalog.owners.get(name+'.cls')||catalog.owners.get(name+'.bst')||null;}
  _closure(catalog,owner,builtins,compiler='pdflatex') {
    const needed=[],visited=new Set();
    const visit=name=>{
      if(visited.has(name))return;visited.add(name);if(visited.size>LIMITS.packages)throw new Error('This package has more than 100 dependencies; use a smaller LaTeX package set.');
      const unsupported=unsupportedReasonFor(name,compiler);
      if(unsupported)throw new Error(unsupported);
      if(BUILTIN_CORE[name]&&builtins.has(BUILTIN_CORE[name]))return;
      if(/(?:\.ARCH$|^(?:00texlive|texlive-|collection-|scheme-)|^setting_)/.test(name)||/^[A-Za-z0-9+_-]+\.(?:win32|windows|.*-linux|.*-darwin)$/.test(name))return;
      const item=catalog.packages.get(name);if(!item)throw new Error('The package catalogue has an unresolved dependency: '+name);
      for(const dependency of item.depends)visit(dependency);
      const files=item.files.filter(file=>runtimePath(file));if(!files.length||files.every(file=>builtins.has(file.slice(file.lastIndexOf('/')+1))))return;needed.push(item);
    };
    visit(owner);return needed;
  }
  _cacheName(item){return 'installed/'+item.name+'/'+item.checksum.slice(0,24);}
  _packageWork(catalog,owner,name,builtins,compiler='pdflatex') {
    const items=this._closure(catalog,owner,builtins,compiler);
    return {items,known:new Set(items.map(x=>x.name)),pending:new Set(items.map(x=>x.name)),processed:new Set(),roots:new Map([[owner,new Set([name])]])};
  }
  _appendLiteralDependencies(catalog,item,entries,builtins,work,compiler='pdflatex') {
    work.pending.delete(item.name);work.processed.add(item.name);
    if(!work.roots.has(item.name))work.roots.set(item.name,new Set());
    const seeds=work.roots.get(item.name);seeds.add(item.name);
    for(const dependency of literalPackageDependencies(entries,seeds,compiler)) {
      if(builtins.has(dependency+'.sty')||builtins.has(dependency+'.cls')||builtins.has(dependency+'.bst'))continue;const owner=this._owner(catalog,dependency);if(!owner)continue;
      let extra;try{extra=this._closure(catalog,owner,builtins,compiler);}catch{continue;}
      if(!work.roots.has(owner))work.roots.set(owner,new Set());
      const roots=work.roots.get(owner),newRoot=!roots.has(dependency);roots.add(dependency);
      for(const candidate of extra)if(!work.known.has(candidate.name)){if(work.known.size>=LIMITS.packages)throw new Error('The package and its literal dependencies exceed the 100-package limit.');work.known.add(candidate.name);work.pending.add(candidate.name);work.items.push(candidate);}
      if(newRoot&&owner!==item.name&&work.processed.has(owner)&&!work.pending.has(owner)){work.pending.add(owner);work.items.push(catalog.packages.get(owner));}
    }
  }
  async _installed(item) {
    try {
      const relative=this._cacheName(item),manifest=JSON.parse((await this._read(relative+'/manifest.json',4*1024*1024)).toString());
      if(manifest.package!==item.name||manifest.archiveSHA512!==item.checksum||!Array.isArray(manifest.files)||manifest.files.length>LIMITS.files)return null;
      const expected=new Set(item.files.map(runtimePath).filter(Boolean)),resources=[];let total=0;
      for(const entry of manifest.files){if(!entry||!expected.has(entry.path)||!/^[a-f0-9]{128}$/.test(entry.sha512))return null;expected.delete(entry.path);const bytes=await this._read(relative+'/files/'+entry.path,LIMITS.fileBytes);total+=bytes.length;if(total>LIMITS.unpackedBytes||sha512(bytes)!==entry.sha512)return null;resources.push({path:entry.path,base64:bytes.toString('base64')});}
      return expected.size?null:resources;
    }catch{return null;}
  }
  async _install(item) {
    if(!/^[a-f0-9]{128}$/.test(item.checksum)||!Number.isSafeInteger(item.size)||item.size<=0||item.size>LIMITS.archiveBytes)throw new Error('No safe, size-bounded SHA-512 archive is available for '+item.name+'.');
    const repositories=[this.repository,...REPOSITORIES.filter(x=>x!==this.repository)];
    const {repository,value:archive}=await this._mirrors(repositories,async(repository,signal)=>{const bytes=await this._fetch(repository+'archive/'+item.name+'.tar.xz',Math.min(LIMITS.archiveBytes,item.size),{signal});if(bytes.length!==item.size||sha512(bytes)!==item.checksum)throw new Error('The downloaded '+item.name+' archive failed its size or SHA-512 checksum.');return bytes;});
    this.repository=repository;
    const resources=extractRuntimeTar(await xzDecode(archive),item.files),relative=this._cacheName(item),files=[];
    for(const entry of resources){await this._write(relative+'/files/'+entry.path,entry.bytes);files.push({path:entry.path,sha512:sha512(entry.bytes)});}
    await this._write(relative+'/manifest.json',JSON.stringify({package:item.name,revision:item.revision,license:item.license||'',homepage:item.homepage||'',archiveSHA512:item.checksum,repository:this.repository,installedAt:new Date().toISOString(),files}));
    return resources.map(entry=>({path:entry.path,base64:entry.bytes.toString('base64')}));
  }
  async status(names=[],options={}) {
    try {
      const compiler=normalizeCompilerId(options?.compiler);
      names=normalizeNames(names);const builtins=await this._builtIn(compiler);let catalog;if(compiler==='pdflatex'){try{catalog=await this._catalogue({network:false});}catch{}}
      const requested=[];
      for(const name of names){
        const unsupported=unsupportedReasonFor(name,compiler);
        if(unsupported){requested.push({name,status:'unsupported',message:unsupported});continue;}
        if(builtins.has(name+'.sty')||builtins.has(name+'.cls')||builtins.has(name+'.bst')){requested.push({name,status:'bundled'});continue;}
        if(compiler!=='pdflatex'){requested.push({name,status:'missing'});continue;}
        const owner=catalog&&this._owner(catalog,name);if(!owner){requested.push({name,status:'missing'});continue;}
        try{const work=this._packageWork(catalog,owner,name,builtins,compiler);let complete=true;for(let i=0;i<work.items.length;i++){const item=work.items[i],entries=await this._installed(item);if(!entries){complete=false;break;}this._appendLiteralDependencies(catalog,item,entries,builtins,work,compiler);}requested.push({name,status:complete?'installed':'missing',package:owner});}
        catch(error){requested.push({name,status:'unsupported',message:errorMessage(error)});}
      }
      return {ok:true,requested,downloaded:[],texResources:[],repository:this.repository,folder:this.root,errors:[]};
    }catch(error){return {ok:false,requested:[],downloaded:[],texResources:[],repository:this.repository,folder:this.root,errors:[errorMessage(error)]};}
  }
  ensurePackages(names,options={}){const run=()=>this._ensure(names,options),promise=this._queue.then(run,run);this._queue=promise.catch(()=>{});return promise;}
  async _ensure(names,options={}) {
    const requested=[],downloaded=[],resources=new Map(),errors=[];
    try {
      const compiler=normalizeCompilerId(options?.compiler);
      names=normalizeNames(names);if(compiler==='pdflatex')await this._folder();const builtins=await this._builtIn(compiler);let catalog,catalogError,total=0;const installedThisCall=new Map();
      for(const name of names){
        const unsupported=unsupportedReasonFor(name,compiler);
        if(unsupported){requested.push({name,status:'unsupported',message:unsupported});errors.push(unsupported);continue;}
        if(builtins.has(name+'.sty')||builtins.has(name+'.cls')||builtins.has(name+'.bst')){requested.push({name,status:'bundled'});continue;}
        if(compiler!=='pdflatex'){
          const message=compiler==='texyon'
            ?`Package ${name} is not included in TeXyoN’s offline pack. Add ${name}.sty in Project files or switch this note’s compiler to PDFLaTeX, XeLaTeX, or LuaLaTeX.`
            :`Package ${name} is not included in the TeX Live 2026 pack. Add ${name}.sty in Project files or switch this note’s compiler to PDFLaTeX.`;
          requested.push({name,status:'missing',message});
          errors.push(message);
          continue;
        }
        try {
          if(catalogError)throw catalogError;if(!catalog)try{catalog=await this._catalogue();}catch(error){catalogError=error;throw error;}
          const owner=this._owner(catalog,name);if(!owner)throw new Error('No LaTeX package named '+name+' was found in TeX Live 2023. Check the name.');
          const work=this._packageWork(catalog,owner,name,builtins,compiler);
          for(let i=0;i<work.items.length;i++) {
            const item=work.items[i];let entries=installedThisCall.get(item.name);
            if(!entries){entries=await this._installed(item);if(!entries){entries=await this._install(item);downloaded.push(item.name);}installedThisCall.set(item.name,entries);}
            this._appendLiteralDependencies(catalog,item,entries,builtins,work,compiler);
            for(const entry of entries){if(builtins.has(entry.path.slice(entry.path.lastIndexOf('/')+1))||resources.has(entry.path))continue;const bytes=Buffer.byteLength(entry.base64,'base64');if(total+bytes>LIMITS.unpackedBytes||resources.size>=LIMITS.files)throw new Error('The note package set exceeds the 128 MiB or 5,000-file compile limit.');total+=bytes;resources.set(entry.path,entry);}
          }
          requested.push({name,status:'installed',package:owner});
        }catch(error){const message=errorMessage(error);requested.push({name,status:'error',message});errors.push(message);}
      }
    }catch(error){errors.push(errorMessage(error));}
    return {ok:errors.length===0,requested,downloaded,texResources:[...resources.values()],repository:this.repository,folder:this.root,errors};
  }
}
module.exports={TexPackageManager,REPOSITORIES,UNSUPPORTED,unsupportedReasonFor,normalizeNames,literalPackageDependencies};
