const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const asar=require('@electron/asar');const {NtExecutable,NtExecutableResource,Resource,Data}=require('resedit');
const root=path.resolve(__dirname, '..');
const {verifyElectronRuntime}=require('./verify-electron-runtime.cjs');
const {verifyAsarIntegrity}=require('./asar-integrity.cjs');
const sourceMetadata=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const versionNumber=sourceMetadata.version;
const archive=path.join(root,'dist/win-unpacked/resources/app.asar');
const installer=path.join(root,`dist/AxiomaTeX-Setup-${versionNumber}-x64.exe`);
const runtime=verifyElectronRuntime(path.join(root,'dist/win-unpacked'),{packaged:true,allowElevate:true});
const asarIntegrity=verifyAsarIntegrity(path.join(root,'dist/win-unpacked'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const walk=(p)=>fs.readdirSync(p,{withFileTypes:true}).flatMap(d=>d.isDirectory()?walk(path.join(p,d.name)):[path.join(p,d.name)]);
// Keep the source/ASAR comparison aligned with the explicit production allowlist.
// The only wildcard deliberately supported is the application's asset tree.
const expected=sourceMetadata.build.files.flatMap(name=>{
 if(name==='app/src/main/assets/**/*')return walk(path.join(root,'app/src/main/assets'));
 if(typeof name!=='string'||/[!*?{}]/.test(name))throw Error('Unsupported production-file pattern: '+name);
 if(name==='package.json')return [];
 const file=path.resolve(root,name);
 if(!file.startsWith(root+path.sep)||!fs.statSync(file).isFile())throw Error('Invalid production file: '+name);
 return [file];
});
const records=expected.map(file=>{
 const rel=path.relative(root,file),name=rel.replaceAll('\\','/');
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
const {UUID}=require('builder-util-runtime');
const installerGuid=sourceMetadata.build.nsis.guid||UUID.v5(sourceMetadata.build.appId,UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
if(sourceMetadata.build.appId!=='org.axiomnotes.app'||sourceMetadata.build.productName!=='AxiomaTeX'||installerGuid!=='79b3cda7-901e-5580-9e51-a30b0a0bf17c')throw Error('Existing installation identity changed');
if(sourceMetadata.build.nsis.deleteAppDataOnUninstall!==false||sourceMetadata.build.nsis.perMachine!==false)throw Error('Existing user-data retention or install scope changed');
function inspectPE(file){
 const b=fs.readFileSync(file);if(b.readUInt16LE(0)!==0x5a4d)throw Error('Missing MZ');
 const pe=b.readUInt32LE(0x3c);if(b.readUInt32LE(pe)!==0x4550)throw Error('Missing PE');
 const optional=pe+24,magic=b.readUInt16LE(optional);const cert=optional+(magic===0x20b?112:96)+32;
 return {file:path.basename(file),bytes:b.length,sha256:sha(b),machine:b.readUInt16LE(pe+4).toString(16),subsystem:b.readUInt16LE(optional+68),certificateTableBytes:b.readUInt32LE(cert+4)};
}
const application=path.join(root,'dist/win-unpacked/AxiomaTeX.exe');const peApp=inspectPE(application),peInstaller=inspectPE(installer);
if(peApp.machine!=='8664')throw Error('Application is not Windows AMD64');
if(peInstaller.machine!=='14c')throw Error('Unexpected NSIS bootstrap architecture');
const executable=NtExecutable.from(fs.readFileSync(application));const resources=NtExecutableResource.from(executable);
const version=Resource.VersionInfo.fromEntries(resources.entries)[0].getStringValues({lang:1033,codepage:1200});
if(version.ProductName!=='AxiomaTeX'||version.FileVersion!==versionNumber)throw Error('EXE resource metadata mismatch');
const installerResources=NtExecutableResource.from(NtExecutable.from(fs.readFileSync(installer)));
const installerVersion=Resource.VersionInfo.fromEntries(installerResources.entries)[0].getStringValues({lang:1033,codepage:1200});
if(installerVersion.ProductName!=='AxiomaTeX'||installerVersion.FileVersion!==versionNumber||installerVersion.ProductVersion!==versionNumber)throw Error('Installer resource metadata mismatch');
function executionLevel(resources){
 const manifests=resources.entries.filter(entry=>entry.type===24);
 if(manifests.length!==1)throw Error('Expected one Windows execution manifest');
 const level=Buffer.from(manifests[0].bin).toString('utf8').match(/requestedExecutionLevel\s+level="([^"]+)"/)?.[1];
 if(level!=='asInvoker')throw Error('Installer or uninstaller unexpectedly requires elevation');
 return level;
}
const installerExecutionLevel=executionLevel(installerResources);
const icons=Resource.IconGroupEntry.fromEntries(resources.entries);if(!icons.length)throw Error('No application icon resource');
// Compare the actual embedded icon images to the supplied-logo ICO; merely
// finding an icon group would also accept a stale Electron or earlier app icon.
const iconDigest=icon=>sha(Buffer.from(icon.isRaw()?icon.bin:icon.generate()));
const expectedIcons=Data.IconFile.from(fs.readFileSync(path.join(root,'desktop/icon.ico'))).icons.map(icon=>({width:icon.width||icon.data.width||icon.data.bitmapInfo?.width,digest:iconDigest(icon.data)}));
const expectedIconDigests=expectedIcons.map(icon=>icon.digest).sort();
function verifyLogo(resources,label){
 const groups=Resource.IconGroupEntry.fromEntries(resources.entries);if(!groups.length)throw Error(label+' has no logo');
 const matches=groups.map(group=>group.getIconItemsFromEntries(resources.entries)).find(items=>{
  if(items.length!==expectedIconDigests.length)return false;
  const actualDigests=items.map(iconDigest).sort();
  return actualDigests.every((digest,index)=>digest===expectedIconDigests[index]);
 });
 if(!matches)throw Error(label+' icon does not match the supplied AxiomaTeX logo');
 return {source:'desktop/icon.ico',icoSha256:sha(fs.readFileSync(path.join(root,'desktop/icon.ico'))),sizes:expectedIcons.map(icon=>icon.width),matchedEmbeddedImages:matches.length};
}
const logo={application:verifyLogo(resources,'Application'),installer:verifyLogo(installerResources,'Installer')};
for(const [src,dest] of [['LICENSE','LICENSE.AxiomaTeX.txt'],['TRADEMARKS.md','TRADEMARKS.AxiomaTeX.txt'],['app/src/main/assets/THIRD-PARTY-NOTICES.txt','THIRD-PARTY-NOTICES.txt']])if(sha(fs.readFileSync(path.join(root,src)))!==sha(fs.readFileSync(path.join(root,'dist/win-unpacked',dest))))throw Error('License sidecar mismatch');
const report={verifiedAt:new Date().toISOString(),application:peApp,installer:peInstaller,version,installerVersion,installerExecutionLevel,runtime,asarIntegrity,logo,asarSha256:sha(fs.readFileSync(archive)),matchedProductionFiles:records.length,developmentFilesExcluded:true,upgradeIdentity:{appId:sourceMetadata.build.appId,productName:sourceMetadata.build.productName,installerGuid,perMachine:false,deleteAppDataOnUninstall:false,windowsUpgradeExecuted:false},records};
if(process.argv[2]) {
 const extracted=path.resolve(process.argv[2]);
 verifyElectronRuntime(extracted,{packaged:true,allowElevate:true});
 verifyAsarIntegrity(extracted);
 const unpacked=path.join(root,'dist/win-unpacked');
 report.installerPayloadExtractedAndMatched=walk(unpacked).map(file=>path.relative(unpacked,file).replaceAll('\\','/')).map(name=>{
  const embedded=sha(fs.readFileSync(path.join(extracted,name)));
  const expected=sha(fs.readFileSync(path.join(root,'dist/win-unpacked',name)));
  if(embedded!==expected)throw Error('Installer payload mismatch: '+name);
  return {path:name,sha256:embedded};
 });
}
if(process.argv[3]) {
 const files=walk(path.resolve(process.argv[3])).filter(file=>path.basename(file)==='Uninstall AxiomaTeX.exe');
 if(files.length!==1)throw Error('Expected exactly one embedded Axiom uninstaller');
 const file=files[0],bytes=fs.readFileSync(file),pe=inspectPE(file);
 if(pe.machine!=='14c')throw Error('Unexpected embedded uninstaller architecture');
 const resources=NtExecutableResource.from(NtExecutable.from(bytes));
 report.logo.uninstaller=verifyLogo(resources,'Uninstaller');
 const version=Resource.VersionInfo.fromEntries(resources.entries)[0].getStringValues({lang:1033,codepage:1200});
 if(version.ProductName!=='AxiomaTeX'||version.FileVersion!==versionNumber||version.ProductVersion!==versionNumber)throw Error('Embedded uninstaller version mismatch');
 const peOffset=bytes.readUInt32LE(0x3c),sections=bytes.readUInt16LE(peOffset+6),table=peOffset+24+bytes.readUInt16LE(peOffset+20);
 let overlay=table+sections*40;
 for(let i=0;i<sections;i++)overlay=Math.max(overlay,bytes.readUInt32LE(table+i*40+20)+bytes.readUInt32LE(table+i*40+16));
 if(overlay+28>bytes.length||bytes.readUInt32LE(overlay+4)!==0xdeadbeef||bytes.subarray(overlay+8,overlay+20).toString('ascii')!=='NullsoftInst'||bytes.readUInt32LE(overlay+24)!==bytes.length-overlay)throw Error('Embedded uninstaller NSIS payload mismatch');
 report.uninstaller={...pe,version,executionLevel:executionLevel(resources),nsisPayloadBytes:bytes.length-overlay,windowsExecutionPerformed:false};
}
fs.mkdirSync(path.join(root,'tests'),{recursive:true});
fs.writeFileSync(path.join(root,'tests/windows-package-verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,runtime:{...runtime,records:undefined},records:undefined,installerPayloadExtractedAndMatched:report.installerPayloadExtractedAndMatched?.length},null,2));
