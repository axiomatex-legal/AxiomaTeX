'use strict';
// Bounded TeX Live archive parsing; no shell, executable, hook or symlink use.
const {createHash}=require('node:crypto');
const {XzReadableStream}=require('./vendor/xz-decompress.cjs');
const LIMITS=Object.freeze({archiveBytes:32*1024*1024,unpackedBytes:128*1024*1024,catalogBytes:48*1024*1024,fileBytes:20*1024*1024,files:5000,packages:100});
const NAME=/^[A-Za-z0-9][A-Za-z0-9+_.-]{0,99}$/;
const RUNTIME=/\.(?:sty|tex|cls|clo|def|fd|cfg|ltx|dtx|ldf|bbx|cbx|lbx|bst|bib|tfm|vf|pfb|pfa|enc|map|ttf|otf|pro|eps|png|jpe?g|pdf|icc|dat|csv|pat|hyp)$/i;
const sha512=bytes=>createHash('sha512').update(bytes).digest('hex');
const RESERVED_WINDOWS_NAMES=/^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
function safeArchivePath(name) {
  return typeof name==='string'&&name.length<=300&&!name.startsWith('/')&&!name.includes('\\')&&name.split('/').every(x=>x&&x!=='.'&&x!=='..'&&/^[A-Za-z0-9_+.-]+$/.test(x));
}
function runtimePath(name) {
  if(!name.startsWith('texmf-dist/')||!safeArchivePath(name)||!RUNTIME.test(name))return null;
  const rest=name.slice('texmf-dist/'.length);
  if(rest.split('/').some(x=>/[. ]$/.test(x)||RESERVED_WINDOWS_NAMES.test(x)))return null;
  return /^(?:tex|fonts|bibtex|dvips|metapost)\//.test(rest)?'texmf/'+rest:null;
}
async function xzDecode(bytes,maxBytes=LIMITS.unpackedBytes) {
  bytes=Buffer.from(bytes);
  if(bytes.length<12||!bytes.subarray(0,6).equals(Buffer.from([253,55,122,88,90,0])))throw new Error('The server did not return an XZ package archive.');
  const reader=new XzReadableStream(new Blob([bytes]).stream()).getReader();let total=0;const chunks=[];
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes)throw new Error('The decompressed package exceeds its size limit.');if(value.byteLength)chunks.push(Buffer.from(value));}
    return Buffer.concat(chunks,total);
  } catch(error){await reader.cancel().catch(()=>{});throw new Error('Could not decompress the package: '+error.message);}
  finally{reader.releaseLock();}
}
function parseTlpdb(text) {
  if(typeof text!=='string'||Buffer.byteLength(text)>LIMITS.catalogBytes)throw new Error('The TeX package catalogue is too large.');
  const packages=new Map(),owners=new Map();let item=null,section='';
  const finish=()=>{
    if(!item)return;
    if(!NAME.test(item.name)||packages.has(item.name))throw new Error('The TeX catalogue contains an invalid or duplicate package.');
    packages.set(item.name,item);
    for(const file of item.files){const base=file.slice(file.lastIndexOf('/')+1);if(/\.(?:sty|cls|bst)$/.test(base)&&!owners.has(base))owners.set(base,item.name);}
  };
  for(const line of text.split(/\r?\n/)) {
    if(line.startsWith('name ')){finish();item={name:line.slice(5).trim(),revision:'',depends:[],files:[],size:0,checksum:''};section='';continue;}
    if(!item)continue;
    if(line[0]===' '){if(section==='runfiles'){const file=line.trim().replace(/^RELOC\//,'texmf-dist/');if(safeArchivePath(file))item.files.push(file);}continue;}
    const space=line.indexOf(' '),key=space<0?line:line.slice(0,space),value=space<0?'':line.slice(space+1).trim();section=key;
    if(key==='depend')item.depends.push(value);
    else if(key==='revision')item.revision=value;
    else if(key==='containersize')item.size=Number(value);
    else if(key==='containerchecksum')item.checksum=value.toLowerCase();
    else if(key==='catalogue-license')item.license=value.slice(0,300);
    else if(key==='catalogue-contact-home')item.homepage=value.slice(0,1000);
  }
  finish();if(!packages.size)throw new Error('The server returned an empty or unreadable TeX package catalogue.');return {packages,owners};
}
function readString(bytes){const end=bytes.indexOf(0);return bytes.subarray(0,end<0?bytes.length:end).toString('utf8');}
function octal(bytes,label){const text=readString(bytes).trim();if(!/^[0-7]*$/.test(text))throw new Error('The package has an invalid TAR '+label+'.');const n=parseInt(text||'0',8);if(!Number.isSafeInteger(n)||n<0)throw new Error('The package has an oversized TAR '+label+'.');return n;}
function paxFields(bytes) {
  const fields={};let offset=0;
  while(offset<bytes.length) {
    const space=bytes.indexOf(32,offset);if(space<0)throw new Error('Malformed PAX header.');
    const countText=bytes.subarray(offset,space).toString('ascii');if(!/^[0-9]{1,8}$/.test(countText))throw new Error('Malformed PAX length.');
    const count=Number(countText),end=offset+count;if(count<=space-offset+2||end>bytes.length||bytes[end-1]!==10)throw new Error('Malformed PAX entry.');
    const text=bytes.subarray(space+1,end-1).toString('utf8'),equal=text.indexOf('=');if(equal<1)throw new Error('Malformed PAX field.');
    const key=text.slice(0,equal),value=text.slice(equal+1);
    if(/(?:sparse|linkpath)/i.test(key))throw new Error('Linked or sparse package entries are not supported.');
    if(key==='path')fields.path=value;
    else if(key==='size'){if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw new Error('Invalid PAX size.');fields.size=Number(value);}
    offset=end;
  }
  return fields;
}
function extractRuntimeTar(bytes,expectedFiles) {
  const allowed=new Set(expectedFiles),result=[],seen=new Set();let offset=0,total=0,entries=0,pax={},longName='';
  if(bytes.length>LIMITS.unpackedBytes)throw new Error('The package exceeds its extracted size limit.');
  while(offset+512<=bytes.length) {
    const header=bytes.subarray(offset,offset+512);offset+=512;if(header.every(byte=>byte===0))break;
    if(++entries>20000)throw new Error('The archive has too many entries.');
    const expectedChecksum=octal(header.subarray(148,156),'checksum');let checksum=0;for(let i=0;i<512;i++)checksum+=i>=148&&i<156?32:header[i];
    if(checksum!==expectedChecksum)throw new Error('The package TAR checksum is invalid.');
    const prefix=readString(header.subarray(345,500)),short=readString(header.subarray(0,100));let name=pax.path||longName||(prefix?prefix+'/':'')+short;
    const size=pax.size??octal(header.subarray(124,136),'size'),type=header[156]||48;
    if(size>LIMITS.unpackedBytes||offset+Math.ceil(size/512)*512>bytes.length)throw new Error('The package archive is truncated or oversized.');
    const data=bytes.subarray(offset,offset+size);offset+=Math.ceil(size/512)*512;
    if(type===120){pax=paxFields(data);continue;}
    if(type===103)throw new Error('Global PAX overrides are not accepted in TeX packages.');
    if(type===76){longName=readString(data).replace(/\n$/,'');continue;}
    pax={};longName='';name=name.replace(/^\.\//,'');if(type===53)name=name.replace(/\/$/,'');
    if(!safeArchivePath(name))throw new Error('The package contains an unsafe archive path.');
    if(type===53)continue;if(type!==48)throw new Error('The package contains a link, device, or unsupported archive entry.');
    name=name.replace(/^RELOC\//,'texmf-dist/');if(/^(?:tex|fonts|bibtex|dvips|metapost)\//.test(name))name='texmf-dist/'+name;
    const path=runtimePath(name);if(!path)continue;
    if(!allowed.has(name))throw new Error('A runtime file is not listed in the verified package catalogue: '+name);
    if(seen.has(path.toLowerCase()))throw new Error('The package contains colliding file paths.');seen.add(path.toLowerCase());
    if(size>LIMITS.fileBytes)throw new Error('A package file exceeds 20 MiB.');total+=size;
    if(total>LIMITS.unpackedBytes||result.length>=LIMITS.files)throw new Error('The package has too many or too large runtime files.');
    result.push({path,bytes:Buffer.from(data)});
  }
  const actual=new Set(result.map(entry=>'texmf-dist/'+entry.path.slice(6)));
  for(const name of allowed)if(runtimePath(name)&&!actual.has(name))throw new Error('The package archive is missing an expected runtime file: '+name);
  return result;
}
module.exports={LIMITS,NAME,RUNTIME,sha512,safeArchivePath,runtimePath,xzDecode,parseTlpdb,extractRuntimeTar};
