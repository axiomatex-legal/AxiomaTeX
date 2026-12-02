'use strict';
// Test-only entry: imports the final Windows payload with Linux Electron.
// No production module or archive is modified, and no application window opens.
const {app}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const archive=process.env.AXIOM_PACKED_ASAR;
const destination=process.env.AXIOM_ASAR_SMOKE_OUTPUT;
const profile=process.env.AXIOM_ASAR_SMOKE_PROFILE;
if(!archive||!destination||!profile)throw Error('Set ASAR, output and temporary profile paths.');
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);app.setPath('sessionData',profile);
app.whenReady().then(async()=>{
 const modulePath=path.join(archive,'app/src/main/assets/active-resources.mjs');
 const moduleURL=pathToFileURL(modulePath).href;
 const module=await import(moduleURL);
 assert.equal(typeof module.activeAttachmentPaths,'function');
 assert.equal(typeof module.collectActiveAttachmentPaths,'function');
 const source=String.raw`\includegraphics{attachments/active.png}
![[attachments/live-only.jpg]]{pdf=omit}
% \includegraphics{attachments/comment.png}
\verb|\includegraphics{attachments/literal.png}|
Plain example attachments/prose.png.
\newcommand{\Diagram}{attachments/macro.png}`;
 const direct=module.activeAttachmentPaths(source).sort();
 assert.deepEqual(direct,['attachments/active.png','attachments/live-only.jpg','attachments/macro.png'].sort());
 const vault={notes:[{id:'fixture',source,preamble:'\\includegraphics{attachments/preamble.png}',markdownImport:{original:'![retained](attachments/original.png)'}},{id:'render',kind:'render',source:'\\includegraphics{attachments/render.png}',preamble:'\\includegraphics{attachments/unrelated.png}'}],settings:{sharedLatex:{entries:[{source:'\\newcommand{\\Shared}{attachments/shared.png}'}]}}};
 const before=JSON.stringify(vault);
 const history={snapshots:{one:{note:{source:'\\includegraphics{attachments/history.png}'},effectivePreamble:'\\includegraphics{attachments/effective.png}'}}};
 const projectFiles=[{name:'figures.sty',source:'\\includegraphics{attachments/project.png}'}];
 const collected=module.collectActiveAttachmentPaths(vault,{history,projectFiles}).sort();
 assert.deepEqual(collected,['active.png','live-only.jpg','macro.png','preamble.png','render.png','shared.png','history.png','effective.png','project.png'].map(name=>'attachments/'+name).sort());
 assert.equal(JSON.stringify(vault),before);
 const nativeLimits=require(path.join(archive,'desktop/document-limits.cjs'));
 const rendererLimits=await import(pathToFileURL(path.join(archive,'app/src/main/assets/document-limits.mjs')).href);
 assert.equal(nativeLimits.MAX_SOURCE_CHARACTERS,2_000_000);assert.equal(rendererLimits.MAX_SOURCE,2_000_000);
 assert.equal(nativeLimits.MAX_NOTE_LINES,10_000);assert.equal(rendererLimits.MAX_NOTE_LINES,10_000);
 const result={ok:true,moduleURL,versions:process.versions,platform:process.platform,arch:process.arch,direct,collected,sourceUnchanged:true,documentLimits:{sourceCharacters:rendererLimits.MAX_SOURCE,logicalLines:rendererLimits.MAX_NOTE_LINES},scope:'Linux Electron direct file-URL ESM import from the exact Windows installer ASAR and unpacked sibling. Exercises active-resource dependencies and native/renderer limit modules; no application window, TeX compilation or Windows execution.',noSandboxArgument:process.argv.includes('--no-sandbox'),windowsExecutionPerformed:false};
 fs.writeFileSync(destination,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({ok:true,moduleURL,resources:collected.length,electron:process.versions.electron,windowsExecutionPerformed:false}));app.exit(0);
}).catch(error=>{const result={ok:false,error:error.stack,platform:process.platform,versions:process.versions,windowsExecutionPerformed:false};fs.writeFileSync(destination,JSON.stringify(result,null,2)+'\n');console.error(error.stack);app.exit(1);});
