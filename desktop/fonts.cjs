'use strict';
// App-local font installation. Downloaded files are parsed, never executed.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),https=require('node:https'),dns=require('node:dns'),net=require('node:net');
const MAX_FONT_BYTES=20*1024*1024,MAX_FONT_COUNT=100,MAX_FONT_STORAGE_BYTES=128*1024*1024;
const FONT_WEBSITES=Object.freeze({google:'https://fonts.google.com/',myfonts:'https://www.myfonts.com/',fontspring:'https://www.fontspring.com/',adobe:'https://fonts.adobe.com/'});
const PDF_FONT_IDS=new Set(['lmodern','lm-sans','lm-mono','tgtermes','tgpagella','tgschola','tgbonum','tgheros','tgadventor','tgcursor','tgchorus']);
const TG_FAMILY_MAP=Object.freeze({tgtermes:'qtm',tgpagella:'qpl',tgschola:'qcs',tgbonum:'qbk',tgheros:'qhv',tgadventor:'qag',tgcursor:'qcr',tgchorus:'qzc'});
const TG_ALL_IDS=Object.keys(TG_FAMILY_MAP);
const TG_ALL_CODES=Object.values(TG_FAMILY_MAP);
function belongsToOtherTeXGyreFamily(resourcePath,targetId){
 const targetCode=TG_FAMILY_MAP[targetId];
 if(!targetCode)return false;
 // Always retain shared encodings, maps, kvoptions/kvsetkeys, and anything not owned by another family
 if(resourcePath.startsWith('texmf/fonts/enc/')||resourcePath.startsWith('texmf/tex/latex/kvoptions/')||resourcePath.startsWith('texmf/tex/latex/kvsetkeys/'))return false;
 const lower=resourcePath.toLowerCase(),base=lower.split('/').pop()||'';
 if(base==='axiom-tex-gyre.map')return false;
 // Check explicit package/style name (tg*.sty)
 for(const id of TG_ALL_IDS){if(id!==targetId&&(base===id+'.sty'||base===id+'.map'||lower.includes('/'+id+'/')))return true;}
 // Check TeX Gyre family 3-letter codes (qtm/qpl/qcs/qbk/qhv/qag/qcr/qzc) in tfm/pfb/fd/map basenames
 for(const code of TG_ALL_CODES){
  if(code===targetCode)continue;
  // Matches ec-qpl*.tfm, qpl*.pfb, qpl*.map, t1qpl.fd, ot1qpl.fd, qx-qpl*.tfm, cs-qpl*.tfm, etc.
  if(new RegExp(`(?:^|[-_0-9])${code}(?:[a-z0-9_-]*\\.(?:tfm|pfb|vf|map)|\\.fd$)`).test(base))return true;
 }
 return false;
}
const sha256=data=>crypto.createHash('sha256').update(data).digest('hex');
const cleanName=value=>{
 const text=String(value||'').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'').trim();
 if(text.length<=120)return text;
 let end=120;
 if(text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff)end--;
 return text.slice(0,end);
};
/** Bounds-check SFNT tables before Chromium's own font sanitizer loads them. */
function inspectFont(value,fallbackName='Imported font'){
 const bytes=Buffer.isBuffer(value)?value:Buffer.from(value||[]);if(bytes.length<64||bytes.length>MAX_FONT_BYTES)throw Error('Choose a TTF or OTF font file of at most 20 MB.');
 const magic=bytes.readUInt32BE(0),format=magic===0x4f54544f?'otf':magic===0x00010000||magic===0x74727565?'ttf':null;if(!format)throw Error('This is not a standalone TrueType (.ttf) or OpenType (.otf) font. Download the font file itself, then import it.');
 const count=bytes.readUInt16BE(4),directoryEnd=12+16*count;if(count<1||count>200||directoryEnd>bytes.length)throw Error('The font has an invalid table directory.');
 const tables=new Map(),spans=[];
 for(let i=0;i<count;i++){const at=12+i*16,tag=bytes.toString('ascii',at,at+4),offset=bytes.readUInt32BE(at+8),length=bytes.readUInt32BE(at+12);if(!/^[\x20-\x7e]{4}$/.test(tag)||tables.has(tag)||offset<directoryEnd||offset>bytes.length||length>bytes.length-offset)throw Error('The font contains an invalid table.');if(length)spans.push([offset,offset+length]);tables.set(tag,{offset,length})}
 spans.sort((a,b)=>a[0]-b[0]);for(let i=1;i<spans.length;i++)if(spans[i][0]<spans[i-1][1])throw Error('The font has overlapping tables.');
 const table=(tag,min)=>{const t=tables.get(tag);if(!t||t.length<min)throw Error(`The font is missing a valid ${tag} table.`);return bytes.subarray(t.offset,t.offset+t.length)};
 const head=table('head',54),maxp=table('maxp',6),cmap=table('cmap',4),names=table('name',6);if(head.readUInt32BE(12)!==0x5f0f3cf5||head.readUInt16BE(18)<16||head.readUInt16BE(18)>16384||!maxp.readUInt16BE(4))throw Error('The font header is invalid.');
 const cmaps=cmap.readUInt16BE(2);if(cmaps<1||cmaps>256||4+cmaps*8>cmap.length)throw Error('The font character map is invalid.');for(let i=0;i<cmaps;i++)if(cmap.readUInt32BE(8+i*8)>cmap.length-2)throw Error('The font character map is truncated.');
 if(format==='ttf'){table('glyf',0);table('loca',2);table('hhea',36);table('hmtx',4)}else if(!tables.has('CFF ')&&!tables.has('CFF2'))throw Error('The OpenType font has no supported outlines.');
 const nameCount=names.readUInt16BE(2),stringStart=names.readUInt16BE(4);if(nameCount>2000||6+nameCount*12>names.length||stringStart<6+nameCount*12||stringStart>names.length)throw Error('The font name table is invalid.');
 const candidates=[];for(let i=0;i<nameCount;i++){const at=6+i*12,platform=names.readUInt16BE(at),language=names.readUInt16BE(at+4),id=names.readUInt16BE(at+6),length=names.readUInt16BE(at+8),offset=stringStart+names.readUInt16BE(at+10);if(offset>names.length||length>names.length-offset)throw Error('The font name table is truncated.');if(![1,2,4,6,16,17].includes(id)||length>2048)continue;const data=names.subarray(offset,offset+length);let text='';if(platform===0||platform===3){if(length%2)continue;for(let p=0;p<length;p+=2)text+=String.fromCharCode(data.readUInt16BE(p))}else if(platform===1)text=data.toString('latin1');if(text)candidates.push({id,text:cleanName(text),priority:(platform===3?20:platform===0?10:0)+(language===0x409?5:0)})}
 const get=id=>candidates.filter(c=>c.id===id).sort((a,b)=>b.priority-a.priority)[0]?.text||'',os2=tables.has('OS/2')?table('OS/2',10):null,selection=os2&&os2.length>=64?os2.readUInt16BE(62):0;
 const family=get(16)||get(1)||cleanName(path.basename(fallbackName,path.extname(fallbackName)))||'Imported font',subfamily=get(17)||get(2),name=get(4)||(family+(subfamily?' '+subfamily:'')),weight=os2?Math.min(900,Math.max(100,Math.round(os2.readUInt16BE(4)/100)*100)):400;
 return {format,family,subfamily,name,postScriptName:get(6),weight,style:(selection&1)||/italic|oblique/i.test(subfamily)?'italic':'normal',embeddingFlags:os2?os2.readUInt16BE(8):0,variable:tables.has('fvar')};
}
function parseIPv6Hextets(address){
 if(typeof address!=='string'||!net.isIPv6(address))return null;
 if(address.includes('%')||address.includes('.'))return null;
 const halves=address.toLowerCase().split('::');
 if(halves.length>2)return null;
 const left=halves[0]?halves[0].split(':'):[];
 const right=halves.length===2&&halves[1]?halves[1].split(':'):[];
 const missing=8-left.length-right.length;
 if(halves.length===1&&missing!==0)return null;
 if(halves.length===2&&missing<1)return null;
 const parts=[...left,...Array(missing).fill('0'),...right];
 if(parts.length!==8)return null;
 const out=[];
 for(const part of parts){
  if(!/^[0-9a-f]{1,4}$/.test(part))return null;
  out.push(parseInt(part,16));
 }
 return out;
}
function publicAddress(address){
 if(net.isIPv4(address)){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19)))}
 if(net.isIPv6(address)){
  const h=parseIPv6Hextets(address);
  if(!h)return false;
  if((h[0]&0xe000)!==0x2000)return false;
  if(h[0]===0x2002)return false;
  if(h[0]===0x2001&&(h[1]===0x0000||h[1]===0x0db8||(h[1]===0x0002&&h[2]===0x0000)||(h[1]&0xfff0)===0x0010||(h[1]&0xfff0)===0x0020))return false;
  if(h[0]===0x3fff&&(h[1]&0xf000)===0x0000)return false;
  return true;
 }
 return false;
}
function validateFontURL(value){
 let url;try{url=new URL(String(value))}catch{throw Error('Enter a complete HTTPS link to a TTF or OTF font file.')}
 if(url.protocol!=='https:'||url.username||url.password||(url.port&&url.port!=='443')||url.href.length>4096)throw Error('Font downloads require a public HTTPS URL without a username or password.');
 const host=url.hostname.replace(/^\[|\]$/g,'');if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||(!net.isIP(host)&&!host.includes('.'))||(net.isIP(host)&&!publicAddress(host)))throw Error('Choose a public font download website.');return url;
}
function publicLookup(hostname,options,callback){dns.lookup(hostname,{all:true,verbatim:true},(error,addresses)=>{if(error)return callback(error);if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))return callback(Error('Font downloads cannot access private network addresses.'));if(options?.all)return callback(null,addresses);const a=addresses.find(a=>!options?.family||a.family===options.family)||addresses[0];callback(null,a.address,a.family)})}
async function downloadFontBytes(value,{requestImpl=https.get,redirects=0,timeoutMs=30000,deadline=Date.now()+timeoutMs,state=null}={}){
 const url=validateFontURL(value);if(redirects>5)throw Error('The font link redirected too many times.');
 const remaining=deadline-Date.now();
 if(remaining<=0)throw Error('The font download timed out. Check your connection, or import a downloaded font file.');
 const shared=state||{activeRequest:null,aborted:false};
 if(shared.aborted)throw Error('The font download timed out. Check your connection, or import a downloaded font file.');
 return new Promise((resolve,reject)=>{
  let timer,done=false,redirected=false;const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(result)};
  const request=requestImpl(url,{lookup:publicLookup,headers:{'User-Agent':'AxiomNotes/1.4 FontDownload','Accept':'font/ttf,font/otf,application/octet-stream'}},response=>{
   if(done||shared.aborted){response.destroy?.();return;}
   if([301,302,303,307,308].includes(response.statusCode)){const location=response.headers.location;response.resume();if(!location)return finish(Error('The font website returned an invalid redirect.'));let next;try{next=new URL(location,url)}catch{return finish(Error('The font website returned an invalid redirect.'))}redirected=true;clearTimeout(timer);timer=undefined;downloadFontBytes(next,{requestImpl,redirects:redirects+1,timeoutMs,deadline,state:shared}).then(r=>finish(null,r),finish);return}
   if(response.statusCode!==200){response.resume();return finish(Error(`The font website returned HTTP ${response.statusCode}. Download the licensed font in your browser and use Import font.`))}
   const advertised=Number(response.headers['content-length']);if(Number.isFinite(advertised)&&advertised>MAX_FONT_BYTES){response.destroy();return finish(Error('This font is larger than the 20 MB limit.'))}
   const chunks=[];let size=0;response.on('data',chunk=>{size+=chunk.length;if(size>MAX_FONT_BYTES){response.destroy();request.destroy();finish(Error('This font is larger than the 20 MB limit.'))}else chunks.push(chunk)});response.on('end',()=>finish(null,{bytes:Buffer.concat(chunks),url}));response.on('error',e=>finish(e));
  });
  if(!redirected&&!done){
   shared.activeRequest=request;
   timer=setTimeout(()=>{
    shared.aborted=true;
    try{shared.activeRequest?.destroy();}catch{}
    if(shared.activeRequest!==request)try{request.destroy();}catch{}
    finish(Error('The font download timed out. Check your connection, or import a downloaded font file.'));
   },remaining);
  }
  request.on('error',error=>{if(!redirected)finish(Error(`Could not download the font: ${error.message}`));});
 });
}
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
class FontStore{
 constructor({userDataPath,assetsPath=path.resolve(__dirname,'../app/src/main/assets'),bundledCatalogPath,downloadImpl=downloadFontBytes}={}){if(!userDataPath)throw Error('FontStore needs an application data directory.');this.directory=path.join(path.resolve(userDataPath),'fonts');this.assetsPath=assetsPath;this.catalogPath=bundledCatalogPath||path.join(assetsPath,'fonts/tex-resources.json');this.downloadImpl=downloadImpl;this.resourceCache=null;this.queue=Promise.resolve()}
 async ensureDirectory(){await fs.mkdir(this.directory,{recursive:true});const s=await fs.lstat(this.directory);if(s.isSymbolicLink()||!s.isDirectory())throw Error('The app font folder is not a regular directory.')}
 async list(){
  await this.ensureDirectory();const entries=(await fs.readdir(this.directory,{withFileTypes:true})).filter(e=>e.isFile()&&/^user-[a-f0-9]{32}\.(ttf|otf)$/.test(e.name));if(entries.length>MAX_FONT_COUNT)throw Error('The font folder contains more than 100 font files.');const fonts=[],errors=[];let total=0;
  for(const entry of entries)try{const file=path.join(this.directory,entry.name),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_FONT_BYTES)throw Error('Invalid font file.');total+=stat.size;if(total>MAX_FONT_STORAGE_BYTES)throw Error('The imported font collection exceeds the 128 MB limit.');const bytes=await fs.readFile(file),metadata=inspectFont(bytes,entry.name),id='user-'+sha256(bytes).slice(0,32);if(entry.name!==id+'.'+metadata.format)throw Error('The font file no longer matches its saved identity.');fonts.push({id,...metadata,bytes:bytes.length,cssFamily:'AxiomUser_'+id.slice(5),dataUrl:`data:font/${metadata.format};base64,${bytes.toString('base64')}`,pdfSupported:false})}catch(error){errors.push(`${entry.name}: ${error.message}`)}
  return {ok:true,fonts:fonts.sort((a,b)=>a.name.localeCompare(b.name)),errors,directory:this.directory};
 }
 async importBytes({bytes,name='Imported font'}={}){
  const data=Buffer.from(bytes||[]),metadata=inspectFont(data,name),id='user-'+sha256(data).slice(0,32);const operation=async()=>{
   await this.ensureDirectory();const existing=await fs.readdir(this.directory);if(existing.filter(n=>/^user-[a-f0-9]{32}\.(ttf|otf)$/.test(n)).length>=MAX_FONT_COUNT&&!existing.includes(id+'.'+metadata.format))throw Error('You can import up to 100 font files.');
   if(!existing.includes(id+'.'+metadata.format)){let total=data.length;for(const n of existing.filter(n=>/^user-[a-f0-9]{32}\.(ttf|otf)$/.test(n))){const s=await fs.lstat(path.join(this.directory,n));if(s.isFile()&&!s.isSymbolicLink())total+=s.size}if(total>MAX_FONT_STORAGE_BYTES)throw Error('Imported fonts can use up to 128 MB in total.')}
   const destination=path.join(this.directory,id+'.'+metadata.format),expectedHash=sha256(data);
   const verifyExisting=async()=>{const stat=await fs.lstat(destination);if(stat.isSymbolicLink()||!stat.isFile()||sha256(await fs.readFile(destination))!==expectedHash)throw Error('The saved font file is damaged.');};
   let exists=false;try{await verifyExisting();exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
   if(!exists){
    const temporary=path.join(this.directory,'.tmp-'+crypto.randomUUID().slice(0,12));let handle;
    try{
     handle=await fs.open(temporary,'wx',0o600);
     await handle.writeFile(data);await handle.sync().catch(err=>{if(!['EINVAL','EPERM','ENOTSUP'].includes(err?.code))throw err;});await handle.close();handle=undefined;
     let raced=false;try{await verifyExisting();raced=true;}catch(error){if(error.code!=='ENOENT')throw error;}
     if(!raced)await renameWithRetryAsync(temporary,destination);
    }finally{if(handle)await handle.close().catch(()=>{});await fs.unlink(temporary).catch(()=>{});}
   }
   return {ok:true,font:{id,...metadata,bytes:data.length,cssFamily:'AxiomUser_'+id.slice(5),dataUrl:`data:font/${metadata.format};base64,${data.toString('base64')}`,pdfSupported:false},directory:this.directory};
  };const result=this.queue.then(operation,operation);this.queue=result.catch(()=>{});return result;
 }
 async download({url}={}){validateFontURL(url);const downloaded=await this.downloadImpl(url);return this.importBytes({bytes:downloaded.bytes,name:path.basename(new URL(url).pathname)})}
 async resources(id='lmodern',options={}){
  if(!PDF_FONT_IDS.has(id))throw Error('Choose one of the bundled PDF font families. Imported TTF and OTF fonts are available for the interface and Live text.');if(['lmodern','lm-sans','lm-mono'].includes(id))return {ok:true,resources:[],packages:['lmodern']};
  if(!this.resourceCache)this.resourceCache=(async()=>{const manifest=JSON.parse(await fs.readFile(this.catalogPath,'utf8'));if(manifest.version!==1||!Array.isArray(manifest.resources)||manifest.resources.length>1500)throw Error('The bundled font catalog is invalid.');const result=[];let total=0;for(const item of manifest.resources){if(!/^texmf\/(?:[a-zA-Z0-9._+-]+\/)*[a-zA-Z0-9._+-]+$/.test(item.path)||item.path.split('/').some(p=>p==='.'||p==='..'))throw Error('The font catalog contains an invalid resource path.');const bytes=await fs.readFile(path.join(this.assetsPath,'fonts/tex-resources',item.path));total+=bytes.length;if(bytes.length>MAX_FONT_BYTES||total>64*1024*1024||bytes.length!==item.bytes||sha256(bytes)!==item.sha256)throw Error('A bundled font resource failed its integrity check. Reinstall the application.');result.push({path:item.path,bytes,sha256:item.sha256,_base64:null})}return result})().catch(error=>{this.resourceCache=null;throw error});
  const all=await this.resourceCache;
  const familyOnly=Boolean(options?.familyOnly);
  const binary=Boolean(options?.binary);
  const filtered=familyOnly?all.filter(item=>!belongsToOtherTeXGyreFamily(item.path,id)):all;
  const resources=binary
    ? filtered.map(item=>({path:item.path,bytes:item.bytes,sha256:item.sha256}))
    : filtered.map(item=>{if(!item._base64)item._base64=item.bytes.toString('base64');return {path:item.path,base64:item._base64,sha256:item.sha256};});
  return {ok:true,resources,packages:[id]};
 }
}
module.exports={FontStore,FONT_WEBSITES,MAX_FONT_BYTES,MAX_FONT_COUNT,MAX_FONT_STORAGE_BYTES,inspectFont,validateFontURL,publicAddress,downloadFontBytes};
