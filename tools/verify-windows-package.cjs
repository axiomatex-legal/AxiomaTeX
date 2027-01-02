'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const asar=require('@electron/asar');const {NtExecutable,NtExecutableResource,Resource,Data}=require('resedit');
const root=path.resolve(__dirname, '..');
const {verifyElectronRuntime}=require('./verify-electron-runtime.cjs');
const {verifyAsarIntegrity}=require('./asar-integrity.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const SIDECARS=[['LICENSE','LICENSE.AxiomaTeX.txt'],['TRADEMARKS.md','TRADEMARKS.AxiomaTeX.txt'],['app/src/main/assets/THIRD-PARTY-NOTICES.txt','THIRD-PARTY-NOTICES.txt']];
const APPX_TILES=['LargeTile.png','Square150x150Logo.png','Square44x44Logo.png','StoreLogo.png','Wide310x150Logo.png'];

function walk(p){
 const out=[];
 for(const d of fs.readdirSync(p,{withFileTypes:true})){
  const full=path.join(p,d.name);
  if(d.isSymbolicLink())throw Error('Unexpected symlink in packaged directory: '+full);
  if(d.isDirectory())out.push(...walk(full));
  else if(d.isFile())out.push(full);
 }
 return out;
}

function inspectPE(fileOrBytes,label){
 const isBuf=Buffer.isBuffer(fileOrBytes)||fileOrBytes instanceof Uint8Array;
 const b=isBuf?Buffer.from(fileOrBytes):fs.readFileSync(fileOrBytes);
 if(b.length<64||b.readUInt16LE(0)!==0x5a4d)throw Error('Missing MZ');
 const pe=b.readUInt32LE(0x3c);
 if(pe+24>b.length||b.readUInt32LE(pe)!==0x4550)throw Error('Missing PE');
 const optional=pe+24,magic=b.readUInt16LE(optional);
 if(magic!==0x10b&&magic!==0x20b)throw Error('Unsupported PE optional header magic: 0x'+magic.toString(16));
 const numRvaOffset=optional+(magic===0x20b?108:92);
 const dataDirOffset=optional+(magic===0x20b?112:96);
 const numRva=numRvaOffset+4<=b.length?b.readUInt32LE(numRvaOffset):0;
 let certOffset=0,certSize=0;
 if(numRva>4&&dataDirOffset+40<=b.length){
  certOffset=b.readUInt32LE(dataDirOffset+32);
  certSize=b.readUInt32LE(dataDirOffset+36);
 }
 return {
  file:isBuf?(label||'memory.exe'):path.basename(fileOrBytes),
  bytes:b.length,
  sha256:sha(b),
  machine:b.readUInt16LE(pe+4).toString(16),
  subsystem:b.readUInt16LE(optional+68),
  certificateTableOffset:certOffset,
  certificateTableBytes:certSize,
 };
}

function verifyNsisUninstallerOverlay(inputBytes){
 const bytes=Buffer.isBuffer(inputBytes)?inputBytes:Buffer.from(inputBytes);
 const pe=inspectPE(bytes,'Uninstall AxiomaTeX.exe');
 const peOffset=bytes.readUInt32LE(0x3c);
 const sections=bytes.readUInt16LE(peOffset+6);
 const table=peOffset+24+bytes.readUInt16LE(peOffset+20);
 if(table+sections*40>bytes.length)throw Error('Embedded uninstaller PE section table truncated');
 let overlay=table+sections*40;
 for(let i=0;i<sections;i++){
  overlay=Math.max(overlay,bytes.readUInt32LE(table+i*40+20)+bytes.readUInt32LE(table+i*40+16));
 }
 if(overlay+28>bytes.length||bytes.readUInt32LE(overlay+4)!==0xdeadbeef||bytes.subarray(overlay+8,overlay+20).toString('ascii')!=='NullsoftInst'){
  throw Error('Embedded uninstaller NSIS payload mismatch');
 }
 const nsisLen=bytes.readUInt32LE(overlay+24);
 const nsisEnd=overlay+nsisLen;
 if(nsisLen<28||nsisEnd>bytes.length)throw Error('Embedded uninstaller NSIS payload mismatch');
 const certOffset=pe.certificateTableOffset,certSize=pe.certificateTableBytes;
 if(certOffset===0&&certSize===0){
  if(nsisEnd!==bytes.length)throw Error('Embedded uninstaller NSIS payload mismatch');
  return {overlay,nsisPayloadBytes:nsisLen,signed:false,paddingBytes:0,certificateTableOffset:0,certificateTableBytes:0};
 }
 if(certSize<=0||certOffset<nsisEnd||certOffset-nsisEnd>=8||certOffset+certSize!==bytes.length){
  throw Error('Embedded uninstaller Authenticode signature bounds mismatch');
 }
 for(let at=nsisEnd;at<certOffset;at++){
  if(bytes[at]!==0)throw Error('Embedded uninstaller Authenticode alignment padding contains non-zero bytes');
 }
 return {overlay,nsisPayloadBytes:nsisLen,signed:true,paddingBytes:certOffset-nsisEnd,certificateTableOffset:certOffset,certificateTableBytes:certSize};
}

function verifyExtractedPayloadParity(unpackedDir,extractedDir){
 const unpackedRel=walk(unpackedDir).map(file=>path.relative(unpackedDir,file).replaceAll('\\','/')).sort();
 const extractedRel=walk(extractedDir).map(file=>path.relative(extractedDir,file).replaceAll('\\','/')).sort();
 const unpackedSet=new Set(unpackedRel),extractedSet=new Set(extractedRel);
 const missing=unpackedRel.filter(name=>!extractedSet.has(name));
 const extra=extractedRel.filter(name=>!unpackedSet.has(name));
 if(missing.length||extra.length){
  const parts=[];
  if(missing.length)parts.push('missing=['+missing.slice(0,8).join(', ')+']');
  if(extra.length)parts.push('extra=['+extra.slice(0,8).join(', ')+']');
  throw Error('Installer payload file-set mismatch: '+parts.join(' '));
 }
 return unpackedRel.map(name=>{
  const embedded=sha(fs.readFileSync(path.join(extractedDir,name)));
  const expected=sha(fs.readFileSync(path.join(unpackedDir,name)));
  if(embedded!==expected)throw Error('Installer payload mismatch: '+name);
  return {path:name,sha256:embedded};
 });
}

function executionLevel(resources){
 const manifests=resources.entries.filter(entry=>entry.type===24);
 if(manifests.length!==1)throw Error('Expected one Windows execution manifest');
 const level=Buffer.from(manifests[0].bin).toString('utf8').match(/requestedExecutionLevel\s+level="([^"]+)"/)?.[1];
 if(level!=='asInvoker')throw Error('Installer or uninstaller unexpectedly requires elevation');
 return level;
}

function createLogoVerifier(projectRoot){
 // Compare the actual embedded icon images to the supplied-logo ICO; merely
 // finding an icon group would also accept a stale Electron or earlier app icon.
 const iconPath=path.join(projectRoot,'desktop/icon.ico');
 const iconDigest=icon=>sha(Buffer.from(icon.isRaw()?icon.bin:icon.generate()));
 const expectedIcons=Data.IconFile.from(fs.readFileSync(iconPath)).icons.map(icon=>({width:icon.width||icon.data.width||icon.data.bitmapInfo?.width,digest:iconDigest(icon.data)}));
 const expectedIconDigests=expectedIcons.map(icon=>icon.digest).sort();
 return function verifyLogo(resources,label){
  const groups=Resource.IconGroupEntry.fromEntries(resources.entries);if(!groups.length)throw Error(label+' has no logo');
  const matches=groups.map(group=>group.getIconItemsFromEntries(resources.entries)).find(items=>{
   if(items.length!==expectedIconDigests.length)return false;
   const actualDigests=items.map(iconDigest).sort();
   return actualDigests.every((digest,index)=>digest===expectedIconDigests[index]);
  });
  if(!matches)throw Error(label+' icon does not match the supplied AxiomaTeX logo');
  return {source:'desktop/icon.ico',icoSha256:sha(fs.readFileSync(iconPath)),sizes:expectedIcons.map(icon=>icon.width),matchedEmbeddedImages:matches.length};
 };
}

function verifyAsarAgainstSource(projectRoot,sourceMetadata,archive){
 const versionNumber=sourceMetadata.version;
 // Keep the source/ASAR comparison aligned with the explicit production allowlist.
 // The only wildcard deliberately supported is the application's asset tree.
 const expected=sourceMetadata.build.files.flatMap(name=>{
  if(name==='app/src/main/assets/**/*')return walk(path.join(projectRoot,'app/src/main/assets'));
  if(typeof name!=='string'||/[!*?{}]/.test(name))throw Error('Unsupported production-file pattern: '+name);
  if(name==='package.json')return [];
  const file=path.resolve(projectRoot,name);
  if(!file.startsWith(projectRoot+path.sep)||!fs.statSync(file).isFile())throw Error('Invalid production file: '+name);
  return [file];
 });
 const records=expected.map(file=>{
  const rel=path.relative(projectRoot,file),name=rel.replaceAll('\\','/');
  const source=sha(fs.readFileSync(file)),packaged=sha(asar.extractFile(archive,rel));
  if(source!==packaged)throw new Error('Packaged/source hash mismatch: '+name);
  return {path:name,sha256:source};
 });
 const contents=asar.listPackage(archive).map(p=>p.replaceAll('\\','/'));
 if(contents.some(p=>p.includes('self-test')||p.startsWith('/tests/')||p.includes('signing/')))throw new Error('Development-only file packaged');
 const allowedContents=new Set(['/package.json']);
 for(const record of records){
  const parts=record.path.split('/');
  for(let i=1;i<=parts.length;i++)allowedContents.add('/'+parts.slice(0,i).join('/'));
 }
 const unexpectedContents=contents.filter(name=>!allowedContents.has(name));
 if(unexpectedContents.length)throw Error('Unexpected ASAR contents: '+unexpectedContents.join(', '));
 const metadata=JSON.parse(asar.extractFile(archive,'package.json').toString('utf8'));
 if(metadata.main!=='desktop/main.cjs'||metadata.license!=='AGPL-3.0-only'||metadata.version!==versionNumber||metadata.name!=='axiomatex')throw new Error('App metadata mismatch');
 return {records,metadata,asarSha256:sha(fs.readFileSync(archive))};
}

function verifySidecars(projectRoot,appDir){
 for(const [src,dest] of SIDECARS){
  if(sha(fs.readFileSync(path.join(projectRoot,src)))!==sha(fs.readFileSync(path.join(appDir,dest)))){
   throw Error('License sidecar mismatch: '+dest);
  }
 }
}

function parseXmlAttributes(tagText){
 const attrs={};
 for(const match of tagText.matchAll(/([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attrs[match[1]]=match[2]??match[3]??'';
 return attrs;
}

function verifyAppxManifestXml(xmlText,{expectedVersion,expectedIdentity}={}){
 const text=String(xmlText||'');
 const idTag=text.match(/<Identity\b[^>]*>/);
 if(!idTag)throw Error('AppxManifest.xml is missing <Identity>');
 const id=parseXmlAttributes(idTag[0]);
 const wantName=expectedIdentity?.identityName||'SertackerTex.AxiomaTeX';
 const wantPublisher=expectedIdentity?.publisher||'CN=BDBBBD65-3662-4546-80F4-EADFE878B50B';
 const wantPublisherDisplay=expectedIdentity?.publisherDisplayName||'SertackerTex';
 const wantAppId=expectedIdentity?.applicationId||'AxiomaTeX';
 const wantDisplay=expectedIdentity?.displayName||'AxiomaTeX';
 const wantBg=(expectedIdentity?.backgroundColor||'#f3f1f3').toLowerCase();
 if(id.Name!==wantName)throw Error(`AppxManifest Identity Name mismatch: expected ${wantName}, got ${id.Name}`);
 if(id.Publisher!==wantPublisher)throw Error(`AppxManifest Identity Publisher mismatch: expected ${wantPublisher}, got ${id.Publisher}`);
 if(id.ProcessorArchitecture!=='x64')throw Error(`AppxManifest ProcessorArchitecture must be x64, got ${id.ProcessorArchitecture}`);
 if(!/^\d+\.\d+\.\d+\.0$/.test(id.Version||''))throw Error(`AppxManifest Version must end with .0 (4th MSIX digit), got ${id.Version}`);
 if(expectedVersion&&id.Version!==`${expectedVersion}.0`)throw Error(`AppxManifest Version mismatch: expected ${expectedVersion}.0, got ${id.Version}`);
 const pubDisplay=text.match(/<PublisherDisplayName>([^<]*)<\/PublisherDisplayName>/)?.[1]?.trim();
 if(pubDisplay!==wantPublisherDisplay)throw Error(`AppxManifest PublisherDisplayName mismatch: expected ${wantPublisherDisplay}, got ${pubDisplay}`);
 const displayName=text.match(/<DisplayName>([^<]*)<\/DisplayName>/)?.[1]?.trim();
 if(displayName!==wantDisplay)throw Error(`AppxManifest DisplayName mismatch: expected ${wantDisplay}, got ${displayName}`);
 const appTag=text.match(/<Application\b[^>]*>/);
 if(!appTag)throw Error('AppxManifest.xml is missing <Application>');
 const appAttrs=parseXmlAttributes(appTag[0]);
 if(appAttrs.Id!==wantAppId)throw Error(`AppxManifest Application Id mismatch: expected ${wantAppId}, got ${appAttrs.Id}`);
 if(!/^app[\\/]AxiomaTeX\.exe$/i.test(appAttrs.Executable||''))throw Error(`AppxManifest Application Executable mismatch: ${appAttrs.Executable}`);
 const visTag=text.match(/<uap:VisualElements\b[^>]*>/);
 if(!visTag)throw Error('AppxManifest.xml is missing <uap:VisualElements>');
 const visAttrs=parseXmlAttributes(visTag[0]);
 if((visAttrs.BackgroundColor||'').toLowerCase()!==wantBg)throw Error(`AppxManifest BackgroundColor mismatch: expected ${wantBg}, got ${visAttrs.BackgroundColor}`);
 const capsBlock=text.match(/<Capabilities\b[^>]*>([\s\S]*?)<\/Capabilities>/);
 if(!capsBlock)throw Error('AppxManifest.xml is missing <Capabilities>');
 const capMatches=[...capsBlock[1].matchAll(/<([A-Za-z0-9_:-]*Capability)\b[^>]*>/g)].map(m=>{
  const attrs=parseXmlAttributes(m[0]);
  return {tag:m[1],name:attrs.Name||''};
 });
 if(capMatches.length!==1||capMatches[0].tag!=='rescap:Capability'||capMatches[0].name!=='runFullTrust'){
  throw Error(`AppxManifest must declare strictly one capability (rescap:runFullTrust), got ${JSON.stringify(capMatches)}`);
 }
 return {
  identityName:id.Name,
  publisher:id.Publisher,
  publisherDisplayName:pubDisplay,
  displayName,
  version:id.Version,
  processorArchitecture:id.ProcessorArchitecture,
  applicationId:appAttrs.Id,
  executable:appAttrs.Executable,
  backgroundColor:visAttrs.BackgroundColor,
  capabilities:['rescap:runFullTrust'],
 };
}

function findMakeAppx(){
 if(process.env.AXIOM_MAKEAPPX_PATH&&fs.existsSync(process.env.AXIOM_MAKEAPPX_PATH))return process.env.AXIOM_MAKEAPPX_PATH;
 const localAppData=process.env.LOCALAPPDATA;
 if(localAppData){
  const cacheDir=path.join(localAppData,'electron-builder','Cache');
  if(fs.existsSync(cacheDir)){
   const stack=[cacheDir];
   while(stack.length){
    const dir=stack.pop();
    let entries;
    try{entries=fs.readdirSync(dir,{withFileTypes:true});}catch{continue;}
    for(const ent of entries){
     const full=path.join(dir,ent.name);
     if(ent.isDirectory()){
      if(dir===cacheDir&&!ent.name.startsWith('winCodeSign'))continue;
      stack.push(full);
     }else if(ent.isFile()&&ent.name.toLowerCase()==='makeappx.exe'&&full.toLowerCase().includes(`${path.sep}x64${path.sep}`)){
      return full;
     }
    }
   }
  }
 }
 return 'makeappx.exe';
}

function verifyNsisPackage({projectRoot=root,extractedDir=null,uninstallerDir=null,reportPath=null}={}){
 const sourceMetadata=JSON.parse(fs.readFileSync(path.join(projectRoot,'package.json'),'utf8'));
 const versionNumber=sourceMetadata.version;
 const unpackedDir=path.join(projectRoot,'dist/win-unpacked');
 const archive=path.join(unpackedDir,'resources/app.asar');
 const installer=path.join(projectRoot,`dist/AxiomaTeX-Setup-${versionNumber}-x64.exe`);
 const runtime=verifyElectronRuntime(unpackedDir,{packaged:true,allowElevate:true});
 const asarIntegrity=verifyAsarIntegrity(unpackedDir);
 const {records,asarSha256}=verifyAsarAgainstSource(projectRoot,sourceMetadata,archive);
 const {UUID}=require('builder-util-runtime');
 const installerGuid=sourceMetadata.build.nsis.guid||UUID.v5(sourceMetadata.build.appId,UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
 if(sourceMetadata.build.appId!=='org.axiomnotes.app'||sourceMetadata.build.productName!=='AxiomaTeX'||installerGuid!=='79b3cda7-901e-5580-9e51-a30b0a0bf17c')throw Error('Existing installation identity changed');
 if(sourceMetadata.build.nsis.deleteAppDataOnUninstall!==false||sourceMetadata.build.nsis.perMachine!==false)throw Error('Existing user-data retention or install scope changed');
 const application=path.join(unpackedDir,'AxiomaTeX.exe');
 const peApp=inspectPE(application),peInstaller=inspectPE(installer);
 if(peApp.machine!=='8664')throw Error('Application is not Windows AMD64');
 if(peInstaller.machine!=='14c')throw Error('Unexpected NSIS bootstrap architecture');
 const executable=NtExecutable.from(fs.readFileSync(application),{ignoreCert:true});const resources=NtExecutableResource.from(executable);
 const version=Resource.VersionInfo.fromEntries(resources.entries)[0].getStringValues({lang:1033,codepage:1200});
 if(version.ProductName!=='AxiomaTeX'||version.FileVersion!==versionNumber)throw Error('EXE resource metadata mismatch');
 const installerResources=NtExecutableResource.from(NtExecutable.from(fs.readFileSync(installer),{ignoreCert:true}));
 const installerVersion=Resource.VersionInfo.fromEntries(installerResources.entries)[0].getStringValues({lang:1033,codepage:1200});
 if(installerVersion.ProductName!=='AxiomaTeX'||installerVersion.FileVersion!==versionNumber||installerVersion.ProductVersion!==versionNumber)throw Error('Installer resource metadata mismatch');
 const installerExecutionLevel=executionLevel(installerResources);
 const icons=Resource.IconGroupEntry.fromEntries(resources.entries);if(!icons.length)throw Error('No application icon resource');
 const verifyLogo=createLogoVerifier(projectRoot);
 const logo={application:verifyLogo(resources,'Application'),installer:verifyLogo(installerResources,'Installer')};
 verifySidecars(projectRoot,unpackedDir);
 const report={verifiedAt:new Date().toISOString(),application:peApp,installer:peInstaller,version,installerVersion,installerExecutionLevel,runtime,asarIntegrity,logo,asarSha256,matchedProductionFiles:records.length,developmentFilesExcluded:true,upgradeIdentity:{appId:sourceMetadata.build.appId,productName:sourceMetadata.build.productName,installerGuid,perMachine:false,deleteAppDataOnUninstall:false,windowsUpgradeExecuted:false},records};
 if(extractedDir){
  const extracted=path.resolve(extractedDir);
  verifyElectronRuntime(extracted,{packaged:true,allowElevate:true});
  verifyAsarIntegrity(extracted);
  report.installerPayloadExtractedAndMatched=verifyExtractedPayloadParity(unpackedDir,extracted);
 }
 if(uninstallerDir){
  const files=walk(path.resolve(uninstallerDir)).filter(file=>path.basename(file)==='Uninstall AxiomaTeX.exe');
  if(files.length!==1)throw Error('Expected exactly one embedded Axiom uninstaller');
  const file=files[0],bytes=fs.readFileSync(file),pe=inspectPE(file);
  if(pe.machine!=='14c')throw Error('Unexpected embedded uninstaller architecture');
  const uninstallerResources=NtExecutableResource.from(NtExecutable.from(bytes,{ignoreCert:true}));
  report.logo.uninstaller=verifyLogo(uninstallerResources,'Uninstaller');
  const uninstallerVersion=Resource.VersionInfo.fromEntries(uninstallerResources.entries)[0].getStringValues({lang:1033,codepage:1200});
  if(uninstallerVersion.ProductName!=='AxiomaTeX'||uninstallerVersion.FileVersion!==versionNumber||uninstallerVersion.ProductVersion!==versionNumber)throw Error('Embedded uninstaller version mismatch');
  const nsisOverlay=verifyNsisUninstallerOverlay(bytes);
  report.uninstaller={...pe,version:uninstallerVersion,executionLevel:executionLevel(uninstallerResources),nsisPayloadBytes:nsisOverlay.nsisPayloadBytes,signed:nsisOverlay.signed,paddingBytes:nsisOverlay.paddingBytes,windowsExecutionPerformed:false};
 }
 const outPath=reportPath?path.resolve(reportPath):path.join(projectRoot,'tests/windows-package-verification.json');
 fs.mkdirSync(path.dirname(outPath),{recursive:true});
 fs.writeFileSync(outPath,JSON.stringify(report,null,2)+'\n');
 return report;
}

function verifyAppxPackage({projectRoot=root,appxPath=null,unpackedAppxDir=null,expectAsarSha256=null,reportPath=null}={}){
 const sourceMetadata=JSON.parse(fs.readFileSync(path.join(projectRoot,'package.json'),'utf8'));
 const versionNumber=sourceMetadata.version;
 let workDir=null;
 let targetDir=unpackedAppxDir?path.resolve(unpackedAppxDir):null;
 const resolvedAppx=appxPath?path.resolve(appxPath):path.join(projectRoot,`dist/AxiomaTeX-${versionNumber}-x64.appx`);
 try{
  if(!targetDir){
   if(!fs.existsSync(resolvedAppx))throw Error('APPX package not found: '+resolvedAppx);
   workDir=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-appx-verify-'));
   const makeappx=findMakeAppx();
   execFileSync(makeappx,['unpack','/p',resolvedAppx,'/d',workDir,'/o'],{stdio:'pipe'});
   targetDir=workDir;
  }
  const manifestPath=path.join(targetDir,'AppxManifest.xml');
  if(!fs.existsSync(manifestPath))throw Error('Unpacked APPX is missing AppxManifest.xml');
  const manifest=verifyAppxManifestXml(fs.readFileSync(manifestPath,'utf8'),{expectedVersion:versionNumber,expectedIdentity:sourceMetadata.build.appx});
  const allFiles=walk(targetDir);
  if(allFiles.some(file=>path.basename(file).toLowerCase()==='elevate.exe'))throw Error('APPX package unexpectedly contains elevate.exe');
  const tilesDir=path.join(targetDir,'assets');
  const matchedTiles=[];
  for(const tile of APPX_TILES){
   const actualPath=path.join(tilesDir,tile),expectedPath=path.join(projectRoot,'desktop/appx',tile);
   if(!fs.existsSync(actualPath))throw Error('APPX missing Store tile asset: assets/'+tile);
   const actualHash=sha(fs.readFileSync(actualPath)),expectedHash=sha(fs.readFileSync(expectedPath));
   if(actualHash!==expectedHash)throw Error('APPX Store tile asset hash mismatch: assets/'+tile);
   matchedTiles.push({tile,sha256:actualHash});
  }
  const appDir=path.join(targetDir,'app');
  if(!fs.existsSync(appDir))throw Error('Unpacked APPX is missing app/ directory');
  const runtime=verifyElectronRuntime(appDir,{packaged:true,allowElevate:false});
  const asarIntegrity=verifyAsarIntegrity(appDir);
  const archive=path.join(appDir,'resources/app.asar');
  const {records,asarSha256}=verifyAsarAgainstSource(projectRoot,sourceMetadata,archive);
  if(expectAsarSha256&&asarSha256.toLowerCase()!==String(expectAsarSha256).toLowerCase()){
   throw Error(`APPX app.asar SHA-256 mismatch against expected NSIS parity hash (${asarSha256} !== ${expectAsarSha256})`);
  }
  const application=path.join(appDir,'AxiomaTeX.exe');
  const peApp=inspectPE(application);
  if(peApp.machine!=='8664')throw Error('APPX Application is not Windows AMD64');
  const executable=NtExecutable.from(fs.readFileSync(application),{ignoreCert:true});
  const resources=NtExecutableResource.from(executable);
  const version=Resource.VersionInfo.fromEntries(resources.entries)[0].getStringValues({lang:1033,codepage:1200});
  if(version.ProductName!=='AxiomaTeX'||version.FileVersion!==versionNumber)throw Error('APPX EXE resource metadata mismatch');
  const verifyLogo=createLogoVerifier(projectRoot);
  const logo={application:verifyLogo(resources,'APPX Application')};
  verifySidecars(projectRoot,appDir);
  const appxInfo=fs.existsSync(resolvedAppx)&&!unpackedAppxDir?{file:path.basename(resolvedAppx),bytes:fs.statSync(resolvedAppx).size,sha256:sha(fs.readFileSync(resolvedAppx))}:null;
  const report={
   verifiedAt:new Date().toISOString(),
   target:'appx',
   appx:appxInfo,
   manifest,
   application:peApp,
   version,
   runtime,
   asarIntegrity,
   logo,
   tiles:matchedTiles,
   asarSha256,
   asarParityChecked:Boolean(expectAsarSha256),
   elevateExcluded:true,
   matchedProductionFiles:records.length,
   developmentFilesExcluded:true,
   records,
  };
  const outPath=reportPath?path.resolve(reportPath):path.join(projectRoot,'tests/windows-appx-verification.json');
  fs.mkdirSync(path.dirname(outPath),{recursive:true});
  fs.writeFileSync(outPath,JSON.stringify(report,null,2)+'\n');
  return report;
 }finally{
  if(workDir){try{fs.rmSync(workDir,{recursive:true,force:true});}catch{}}
 }
}

function parseCliArgs(argv){
 const args=Array.from(argv||[]);
 let target='nsis',appxPath=null,unpackedAppxDir=null,expectAsarSha256=null,reportPath=null;
 const positional=[];
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(arg==='--appx'){target='appx';}
  else if(arg.startsWith('--appx=')){target='appx';appxPath=arg.slice('--appx='.length);}
  else if(arg.startsWith('--target=')){target=arg.slice('--target='.length).toLowerCase();}
  else if(arg==='--target'&&i+1<args.length){target=String(args[++i]).toLowerCase();}
  else if(arg.startsWith('--unpacked-appx=')){target='appx';unpackedAppxDir=arg.slice('--unpacked-appx='.length);}
  else if(arg.startsWith('--expect-asar-sha256=')){expectAsarSha256=arg.slice('--expect-asar-sha256='.length);}
  else if(arg.startsWith('--report=')){reportPath=arg.slice('--report='.length);}
  else if(arg.startsWith('--')){throw Error('Unknown verify-windows-package flag: '+arg);}
  else positional.push(arg);
 }
 if(target!=='nsis'&&target!=='appx')throw Error('Unsupported --target value: '+target);
 return {target,appxPath,unpackedAppxDir,expectAsarSha256,reportPath,extractedDir:positional[0]||null,uninstallerDir:positional[1]||null};
}

if(require.main===module){
 const parsed=parseCliArgs(process.argv.slice(2));
 if(parsed.target==='appx'){
  const report=verifyAppxPackage({projectRoot:root,appxPath:parsed.appxPath,unpackedAppxDir:parsed.unpackedAppxDir,expectAsarSha256:parsed.expectAsarSha256,reportPath:parsed.reportPath});
  console.log(JSON.stringify({...report,runtime:{...report.runtime,records:undefined},records:undefined},null,2));
 }else{
  const report=verifyNsisPackage({projectRoot:root,extractedDir:parsed.extractedDir,uninstallerDir:parsed.uninstallerDir,reportPath:parsed.reportPath});
  console.log(JSON.stringify({...report,runtime:{...report.runtime,records:undefined},records:undefined,installerPayloadExtractedAndMatched:report.installerPayloadExtractedAndMatched?.length},null,2));
 }
}

module.exports={
 inspectPE,
 verifyNsisUninstallerOverlay,
 verifyExtractedPayloadParity,
 verifyAppxManifestXml,
 parseCliArgs,
 verifyNsisPackage,
 verifyAppxPackage,
 findMakeAppx,
};
