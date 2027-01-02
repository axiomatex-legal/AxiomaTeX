'use strict';
const {app, BrowserWindow, dialog, ipcMain, protocol, session, Menu, safeStorage, shell, screen} = require('electron');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {VaultStore, validateNewVaultFolderName} = require('./vault-store.cjs');
const {VaultSaveGate} = require('./vault-save-gate.cjs');
const {MathpixService} = require('./mathpix.cjs');
const {identifyImage, MAX_IMAGE_BYTES} = require('./image-data.cjs');
const {TexPackageManager} = require('./tex-packages.cjs');
const {TexEngineManager} = require('./tex-engines.cjs');
const {FontStore, FONT_WEBSITES} = require('./fonts.cjs');
const {configureAppIdentity} = require('./app-identity.cjs');
const {allowAppFullscreen} = require('./permissions.cjs');
const {ProjectFileStore,PROJECT_LIMITS,readText} = require('./project-files.cjs');
const {readMarkdownSelection, readMarkdownSelectionAsync} = require('./markdown-import.cjs');
const {PDFStore} = require('./pdf-store.cjs');
const {closeSearchIndex} = require('./search-index.cjs');

const APP_ORIGIN = 'axiom://app';
const ASSETS = path.join(__dirname, '..', 'app', 'src', 'main', 'assets');
const MAX_FILE = 64 * 1024 * 1024;
let win, vaultStore, mathpix, texPackages, texEngines, fontStore, projectFiles, pdfStore, closing = false, rendererGone = false;
const MAX_PDF_FILE = 256 * 1024 * 1024;
const MAX_LOCAL_IMAGE_FILE = 128 * 1024 * 1024;
const isTest = process.env.AXIOM_SELF_TEST === '1';
const USE_WIN_TITLEBAR_OVERLAY = process.platform === 'win32';
let titleBarOverlayActive = false;

protocol.registerSchemesAsPrivileged([{scheme:'axiom', privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,codeCache:true}}]);
configureAppIdentity(app, {isTest, testData:process.env.AXIOM_TEST_DATA});
const lock = isTest || app.requestSingleInstanceLock();
if (!lock) app.quit();

const RENAME_RETRY_DELAYS = [15, 30, 60, 120];
async function atomicWriteAbsolute(filePath, bytes) {
  const temp = path.join(path.dirname(filePath), '.tmp-' + randomUUID().slice(0, 12));
  let handle;
  try {
    handle = await fsp.open(temp, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.sync().catch(err => { if (!['EINVAL', 'EPERM', 'ENOTSUP'].includes(err?.code)) throw err; });
    await handle.close();
    handle = undefined;
    for (let attempt = 0; ; attempt++) {
      try { await fsp.rename(temp, filePath); break; }
      catch (error) {
        if (process.platform !== 'win32' || (error?.code !== 'EPERM' && error?.code !== 'EBUSY') || attempt >= RENAME_RETRY_DELAYS.length) throw error;
        await new Promise(resolve => setTimeout(resolve, RENAME_RETRY_DELAYS[attempt]));
      }
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fsp.unlink(temp).catch(() => {});
  }
}

function sanitizeExportFilename(rawFilename) {
  const cleaned = String(rawFilename || 'AxiomaTeX-note').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  const rawExt = path.extname(cleaned);
  const validExt = /^\.[A-Za-z0-9]{1,12}$/.test(rawExt) ? rawExt : '';
  const rawStem = validExt ? cleaned.slice(0, -validExt.length) : cleaned;
  let cut = Math.min(rawStem.length, Math.max(1, 180 - validExt.length));
  if (cut > 0 && rawStem.charCodeAt(cut - 1) >= 0xD800 && rawStem.charCodeAt(cut - 1) <= 0xDBFF) cut--;
  const stem = rawStem.slice(0, cut).replace(/[. ]+$/g, '') || 'AxiomaTeX-note';
  return {name: stem + validExt, extension: validExt.slice(1).toLowerCase()};
}

async function runVaultDelete({vaultStore, pdfStore, confirmDelete, token, targetId, closeSearch = closeSearchIndex}) {
  closeSearch(vaultStore);
  await pdfStore.pause(token);
  let result = null, resumeWarning = '';
  try {
    const plan = vaultStore.deletionPlan(token, targetId);
    const confirmed = await confirmDelete(plan);
    if (!confirmed) return {ok: false, cancelled: true};
    vaultStore.assertToken(token);
    result = vaultStore.deleteVault(token, plan.id);
  } finally {
    if (vaultStore.info().token === token) {
      try { pdfStore.resume(token); }
      catch (error) {
        resumeWarning = 'PDF copies need attention: ' + (error?.message || 'Could not resume PDF copies.');
        vaultStore.lastError = resumeWarning;
      }
    }
  }
  return resumeWarning && result && typeof result === 'object' ? {...result, warning: resumeWarning} : result;
}

async function shutdownWorkers() {
  if (vaultStore) closeSearchIndex(vaultStore);
  if (pdfStore) {
    let timer;
    await Promise.race([
      pdfStore.close().catch(() => {}),
      new Promise(resolve => { timer = setTimeout(resolve, 2000); timer.unref?.(); }),
    ]);
    clearTimeout(timer);
  }
}

function allowedSender(event) {
  try {
    if (!win || win.isDestroyed()) return false;
    const wc = win.webContents;
    if (!wc || wc.isDestroyed() || event?.sender !== wc) return false;
    const frame = event.senderFrame;
    if (!frame || frame.isDestroyed?.() || frame !== wc.mainFrame) return false;
    return typeof frame.url === 'string' && frame.url.startsWith(APP_ORIGIN + '/');
  } catch {
    return false;
  }
}
function readVault() { return vaultStore.read(); }
function saveVault(raw, token = vaultStore.info().token) { return vaultStore.save(raw, token); }
function installBridge() {
  const saves=new VaultSaveGate(vaultStore);
  ipcMain.on('axiom:save-session',event=>{event.returnValue=allowedSender(event)?saves.begin():null;});
  ipcMain.on('axiom:read',event=>{event.returnValue=allowedSender(event)?readVault():'';});
  ipcMain.on('axiom:save',(event,raw,token,order)=>{
    if(!allowedSender(event)){event.returnValue=false;return;}
    const result=saves.save({raw,vaultToken:token,...order});if(!result.ok&&!result.superseded&&result.error)vaultStore.lastError=result.error;event.returnValue=result.ok;
  });
  ipcMain.on('axiom:save-barrier',(event,token,order)=>{
    if(!allowedSender(event)){event.returnValue=false;return;}
    const result=saves.barrier({vaultToken:token,...order});if(!result.ok&&!result.superseded&&result.error)vaultStore.lastError=result.error;event.returnValue=result.ok;
  });
  ipcMain.on('axiom:vault-info',event=>{event.returnValue=allowedSender(event)?vaultStore.info():null;});
  ipcMain.on('axiom:titlebar-overlay-active',event=>{event.returnValue=allowedSender(event)?titleBarOverlayActive:false;});
  const handle=(channel,operation)=>ipcMain.handle(channel,async(event,payload)=>{
    if(!allowedSender(event))return {ok:false,error:'Request rejected.'};
    try{return await operation(payload);}catch(error){return {ok:false,error:error.message||'The operation could not be completed.'};}
  });
  handle('axiom:titlebar-overlay',payload=>{
    if(!titleBarOverlayActive||!win||win.isDestroyed()||typeof win.setTitleBarOverlay!=='function')return {ok:false,unsupported:true};
    const hex=/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;
    const color=typeof payload?.color==='string'&&hex.test(payload.color)?payload.color:'#f6f5f6';
    const symbolColor=typeof payload?.symbolColor==='string'&&hex.test(payload.symbolColor)?payload.symbolColor:'#2a212c';
    const height=Math.max(32,Math.min(48,Math.round(Number(payload?.height)||36)));
    try{win.setTitleBarOverlay({color,symbolColor,height});return {ok:true};}
    catch(error){return {ok:false,error:error?.message||'Could not update title bar overlay.'};}
  });
  handle('axiom:save-async',payload=>saves.saveAsync(payload));
  handle('axiom:vault-list',()=>vaultStore.list());
  handle('axiom:notes-search',payload=>vaultStore.searchNotes(payload));
  for(const [channel,method] of [['list','list'],['read','read'],['catalog','catalog'],['checkpoint','checkpoint'],['remove','remove'],['settings','settings'],['prepare-restore','prepareRestore'],['backup','backup'],['import-backup','importBackup']])handle('axiom:history-'+channel,payload=>{const result=vaultStore.history[method](payload);if(result?.ok&&['checkpoint','prepareRestore'].includes(method))vaultStore.historyWarning='';return result;});
  for(const [channel,method] of [['ensure','ensure'],['inspect','inspect'],['read','read'],['status','status'],['flush','flush'],['backup','backup'],['restore','restore'],['discard','discard']])handle('axiom:pdf-'+channel,payload=>pdfStore[method](payload));
  handle('axiom:pdf-export',async payload=>{
    vaultStore.assertToken(payload?.vaultToken);
    if(typeof payload?.base64!=='string'||payload.base64.length>MAX_PDF_FILE*4/3+8)throw Error('The annotated PDF exceeds 256 MiB.');
    const bytes=Buffer.from(payload.base64,'base64');
    if(bytes.length>MAX_PDF_FILE||!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw Error('The annotated export is not a valid PDF or exceeds 256 MiB.');
    const rawPdfBase=String(payload.filename||'Annotated.pdf').replace(/\.pdf$/i,'').trim()||'Annotated';
    const name=sanitizeExportFilename(rawPdfBase+'.pdf').name;
    const choice=await dialog.showSaveDialog(win,{title:'Export annotated PDF',defaultPath:path.join(app.getPath('documents'),name),filters:[{name:'Annotated PDF',extensions:['pdf']}],properties:['showOverwriteConfirmation','createDirectory']});
    if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true};
    vaultStore.assertToken(payload.vaultToken);
    await atomicWriteAbsolute(choice.filePath,bytes);return {ok:true};
  });
  handle('axiom:reading-evidence',async id=>{
    const urls={'print-size':'https://doi.org/10.1167/11.5.8','familiarity':'https://doi.org/10.16910/jemr.13.2.9','memory-font':'https://doi.org/10.1080/09658211.2020.1758726','font-size-memory':'https://doi.org/10.1007/s11409-021-09287-3','contrast':'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html','spacing':'https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html'};
    if(typeof id!=='string'||!Object.hasOwn(urls,id))throw Error('Choose a listed reading study or accessibility reference.');
    await shell.openExternal(urls[id]);return {ok:true};
  });
  handle('axiom:vault-choose',async payload=>{
    const mode=typeof payload==='string'?payload:payload?.mode;
    if(!['create','open'].includes(mode))throw new Error('Choose create or open vault.');
    const token=vaultStore.info().token;
    if(mode==='create'){
      const hasExplicitName=typeof payload==='object'&&payload!==null&&typeof payload.name==='string';
      const autoNumber=typeof payload==='object'&&payload!==null?!!payload.autoNumber:!hasExplicitName;
      const validName=hasExplicitName?validateNewVaultFolderName(payload.name):'New Vault';
      const choice=await dialog.showOpenDialog(win,{
        title:`Choose where to create “${validName}”`,
        defaultPath:app.getPath('documents'),
        properties:['openDirectory','createDirectory'],
        buttonLabel:'Create vault here'
      });
      if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
      vaultStore.assertToken(token);
      return vaultStore.createVaultFolder(choice.filePaths[0],validName,{autoNumber});
    }
    const choice=await dialog.showOpenDialog(win,{title:'Open a vault folder',
      defaultPath:app.getPath('documents'),properties:['openDirectory','createDirectory'],buttonLabel:'Open vault'});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    vaultStore.assertToken(token);
    return vaultStore.openFolder(choice.filePaths[0]);
  });
  handle('axiom:vault-switch',id=>vaultStore.switch(id));
  handle('axiom:vault-reload',payload=>vaultStore.reload(payload?.vaultToken));
  handle('axiom:vault-delete',async payload=>{
    const token=typeof payload==='string'?payload:payload?.vaultToken;
    const targetId=typeof payload==='object'&&payload!==null?payload.id:undefined;
    return runVaultDelete({
      vaultStore,
      pdfStore,
      token,
      targetId,
      confirmDelete: async plan => {
        const choice=await dialog.showMessageBox(win,{type:'warning',title:'Delete this vault',
          message:'Delete the vault “'+plan.name+'”?',
          detail:plan.path+'\n\nThis removes '+plan.noteCount+' managed notes, '+plan.attachmentCount+' attachments, '+plan.projectFileCount+' project files, '+plan.pdfDocumentCount+' vault PDF copies, and their saved version history. Incoming links in this vault will also be removed. Imported original files, unrelated files, and the folder itself are kept. A recovery copy of managed content will be saved in '+plan.backupParent+'.',
          buttons:['Cancel','Delete vault'],defaultId:0,cancelId:0,noLink:true});
        return choice.response===1;
      },
    });
  });
  handle('axiom:vault-reveal',async payload=>{
    const id=typeof payload==='string'?payload:payload?.id;
    const resolved=vaultStore.resolveVaultPath(id);
    const openError=await shell.openPath(resolved.path);
    if(openError)throw new Error('Could not open the vault folder: '+openError);
    return {ok:true,id:resolved.id,name:resolved.name,path:resolved.path};
  });
  handle('axiom:packages-ensure',payload=>Array.isArray(payload)?texPackages.ensurePackages(payload):texPackages.ensurePackages(payload?.names,{compiler:payload?.compiler}));
  handle('axiom:packages-status',payload=>Array.isArray(payload)?texPackages.status(payload):texPackages.status(payload?.names,{compiler:payload?.compiler}));
  handle('axiom:compiler-status',()=>texEngines.status());
  handle('axiom:compiler-ensure',()=>texEngines.ensureDataPack({onProgress:progress=>{if(win&&!win.isDestroyed())win.webContents.send('axiom:compiler-progress',progress);}}));
  handle('axiom:compiler-cancel',()=>texEngines.cancelDownload());
  handle('axiom:project-list',payload=>projectFiles.list(payload));
  handle('axiom:project-read',payload=>projectFiles.read(payload));
  const projectChanged=result=>{if(result?.ok)try{pdfStore.onVaultSaved(vaultStore.state.data,vaultStore.state.data);}catch(error){vaultStore.lastError='The project file is saved. PDF copies need attention: '+error.message;return {...result,warning:vaultStore.lastError};}return result;};
  handle('axiom:project-write',payload=>projectChanged(projectFiles.write(payload)));
  handle('axiom:project-delete',payload=>projectChanged(projectFiles.remove(payload)));
  handle('axiom:project-resources',payload=>projectFiles.resources(payload));
  handle('axiom:project-backup',payload=>projectFiles.snapshot(payload?.vaultToken));
  handle('axiom:project-restore',payload=>projectChanged(projectFiles.restore(payload)));
  handle('axiom:project-import',async payload=>{
    const token=payload?.vaultToken;vaultStore.assertToken(token);
    const choice=await dialog.showOpenDialog(win,{title:'Import LaTeX project files into this vault',properties:['openFile','multiSelections'],filters:[{name:'LaTeX styles, classes, and bibliographies',extensions:['sty','cls','bib','bst']}]});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    vaultStore.assertToken(token);if(choice.filePaths.length>PROJECT_LIMITS.count)throw Error('Import no more than 100 project files at once.');
    const files=choice.filePaths.map(file=>({name:path.basename(file),source:readText(file).source}));
    vaultStore.assertToken(token);return projectChanged(projectFiles.restore({vaultToken:token,files}));
  });
  handle('axiom:fonts-list',()=>fontStore.list());
  handle('axiom:fonts-resources',payload=>typeof payload==='object'&&payload!==null?fontStore.resources(payload.id,payload):fontStore.resources(payload));
  handle('axiom:fonts-download',url=>fontStore.download({url}));
  handle('axiom:fonts-import',async()=>{
    const choice=await dialog.showOpenDialog(win,{title:'Install a licensed font',properties:['openFile'],filters:[{name:'TrueType or OpenType font',extensions:['ttf','otf']}]});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    const file=choice.filePaths[0],stat=await fsp.stat(file);
    if(!stat.isFile()||stat.size>20*1024*1024)throw new Error('Choose a TTF or OTF font no larger than 20 MB.');
    return fontStore.importBytes({bytes:await fsp.readFile(file),name:path.basename(file)});
  });
  handle('axiom:fonts-website',async id=>{
    const url=typeof id==='string'&&Object.hasOwn(FONT_WEBSITES,id)?FONT_WEBSITES[id]:null;
    if(!url)throw new Error('Choose a listed font website.');
    await shell.openExternal(url);return {ok:true};
  });
  handle('axiom:pdf-choose',async()=>{
    const choice=await dialog.showOpenDialog(win,{title:'Open a local PDF',properties:['openFile'],filters:[{name:'PDF document',extensions:['pdf']}]});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    const file=choice.filePaths[0],stat=await fsp.stat(file);
    if(!stat.isFile()||stat.size>MAX_PDF_FILE)throw new Error('Choose a PDF no larger than 256 MiB.');
    const bytes=await fsp.readFile(file);
    if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw new Error('This file is not a PDF document.');
    return {ok:true,name:path.basename(file),base64:bytes.toString('base64')};
  });
  handle('axiom:image-choose',async()=>{
    const choice=await dialog.showOpenDialog(win,{title:'Open a local image',properties:['openFile'],filters:[{name:'Image files',extensions:['png','apng','jpg','jpeg','jpe','jfif','pjpeg','pjp','webp','gif','bmp','dib','svg','avif','ico','cur','tif','tiff','ppm','pgm','pbm','pnm','tga','xbm','heic','heif','jxl']},{name:'All files',extensions:['*']}]});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    const file=choice.filePaths[0],stat=await fsp.stat(file);
    if(!stat.isFile()||stat.size>MAX_LOCAL_IMAGE_FILE)throw new Error('Choose an image file no larger than 128 MiB.');
    const bytes=await fsp.readFile(file);
    return {ok:true,name:path.basename(file),base64:bytes.toString('base64')};
  });
  handle('axiom:markdown-choose',async payload=>{
    const token=payload?.vaultToken;vaultStore.assertToken(token);
    const folder=payload?.mode==='folder';
    const choice=await dialog.showOpenDialog(win,{title:folder?'Import a Markdown notes folder':'Import Markdown notes',properties:folder?['openDirectory']:['openFile','multiSelections'],...(folder?{}:{filters:[{name:'Markdown notes',extensions:['md']}]})});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    vaultStore.assertToken(token);
    const result=await readMarkdownSelectionAsync(folder?{folder:choice.filePaths[0]}:{files:choice.filePaths});
    vaultStore.assertToken(token);return {...result,vaultToken:token};
  });
  handle('axiom:attachment-import',payload=>vaultStore.importAttachment(payload));
  handle('axiom:attachments-read',payload=>vaultStore.readAttachments(payload));
  handle('axiom:attachments-discard',payload=>vaultStore.discardAttachments(payload));
  handle('axiom:attachment-choose',async payload=>{
    const token=payload?.vaultToken;vaultStore.assertToken(token);
    const choice=await dialog.showOpenDialog(win,{title:'Add an image to this vault',properties:['openFile'],filters:[{name:'PNG or JPEG image',extensions:['png','jpg','jpeg']}]});
    if(choice.canceled||!choice.filePaths.length)return {ok:false,cancelled:true};
    vaultStore.assertToken(token);
    const file=choice.filePaths[0],stat=await fsp.stat(file);
    if(!stat.isFile()||stat.size>MAX_IMAGE_BYTES)throw new Error('Use an image no larger than 20 MB.');
    const image=identifyImage(await fsp.readFile(file));vaultStore.assertToken(token);
    return vaultStore.importAttachment({vaultToken:token,name:path.basename(file),base64:image.bytes.toString('base64')});
  });
  handle('axiom:ocr-status',()=>mathpix.status());
  handle('axiom:ocr-configure',payload=>mathpix.configure(payload));
  handle('axiom:ocr-clear',()=>mathpix.clear());
  handle('axiom:ocr-recognize',payload=>mathpix.recognize(payload));
  ipcMain.handle('axiom:export',async(event,payload)=>{
    if(!allowedSender(event))return {ok:false,error:'Export request rejected.'};
    try{
      vaultStore.assertToken(payload?.vaultToken);
      const {name,extension}=sanitizeExportFilename(payload?.filename);
      const limit=extension==='json'?MAX_PDF_FILE:MAX_FILE;
      if(!payload||typeof payload.base64!=='string'||payload.base64.length>limit*4/3+8)throw new Error('This export is larger than '+limit/1024/1024+' MiB.');
      const bytes=Buffer.from(payload.base64,'base64');if(bytes.length>limit)throw new Error('This export is larger than '+limit/1024/1024+' MiB.');
      const choice=await dialog.showSaveDialog(win,{title:'Export from AxiomaTeX',defaultPath:path.join(app.getPath('documents'),name),filters:[{name:extension==='pdf'?'PDF document':extension==='svg'?'SVG drawing':extension==='png'?'PNG image':extension==='json'?'AxiomaTeX backup':extension==='md'?'Markdown note':'LaTeX document',extensions:[extension||'txt']}],properties:['showOverwriteConfirmation','createDirectory']});
      if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true,canceled:true,error:'Export cancelled.'};
      vaultStore.assertToken(payload.vaultToken);
      if(extension==='tex'){
        const source=bytes.toString('utf8'),managedPDFs=await vaultStore.readManagedPDFsForExport(source,payload.vaultToken,request=>pdfStore.read(request));
        vaultStore.assertToken(payload.vaultToken);
        const plan=projectFiles.exportPlan(choice.filePath,payload.vaultToken);
        const texPlan=vaultStore.prepareTexExport(choice.filePath,source,payload.vaultToken,managedPDFs);
        // Validate all name collisions before copying or writing the main file.
        const createdProjectFiles=[];
        projectFiles.copyForExport(plan,payload.vaultToken,createdProjectFiles);
        try{
          return {...vaultStore.commitTexExport(texPlan,payload.vaultToken),projectFiles:plan.count};
        }catch(error){
          projectFiles.rollbackExport(plan,createdProjectFiles);
          throw error;
        }
      }
      await atomicWriteAbsolute(choice.filePath,bytes);return {ok:true};
    }catch(error){return {ok:false,error:'Could not save the file: '+error.message};}
  });
  ipcMain.handle('axiom:import',async(event,payload)=>{
    if(!allowedSender(event))return {error:'Import request rejected.'};
    try{
      const token=payload?.vaultToken;vaultStore.assertToken(token);
      const choice=await dialog.showOpenDialog(win,{title:'Import notes into AxiomaTeX',properties:['openFile'],filters:[{name:'AxiomaTeX backup or text note',extensions:['json','tex','md','txt']}]});
      if(choice.canceled||!choice.filePaths.length)return null;
      vaultStore.assertToken(token);
      const file=choice.filePaths[0],stat=await fsp.stat(file),limit=/\.json$/i.test(file)?MAX_PDF_FILE:MAX_FILE;if(!stat.isFile()||stat.size>limit)throw new Error('The file is not a regular file or is larger than '+limit/1024/1024+' MiB.');
      if(/\.md$/i.test(file)){const markdown=await readMarkdownSelectionAsync({files:[file]});vaultStore.assertToken(token);return {name:path.basename(file),markdown,vaultToken:token};}
      const data=await fsp.readFile(file);vaultStore.assertToken(token);return {name:path.basename(file),base64:data.toString('base64'),vaultToken:token};
    }catch(error){return {error:'Could not open the file: '+error.message};}
  });
}
const MIME={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.wasm':'application/wasm','.bin':'application/octet-stream','.data':'application/octet-stream','.gz':'application/gzip','.cfg':'text/plain; charset=utf-8','.cnf':'text/plain; charset=utf-8','.otf':'font/otf','.ttf':'font/ttf','.png':'image/png','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
const STREAM_THRESHOLD_BYTES=32*1024*1024;
function createLazyFileStream(filePath,chunkSize=512*1024){
  let handle=null,closed=false;
  const close=async()=>{if(closed)return;closed=true;const h=handle;handle=null;if(h)await h.close().catch(()=>{});};
  return new ReadableStream({
    async pull(controller){
      try{
        if(closed)return;
        if(!handle)handle=await fsp.open(filePath,'r');
        const buf=Buffer.allocUnsafe(chunkSize);
        const {bytesRead}=await handle.read(buf,0,chunkSize,null);
        if(bytesRead<=0){await close();controller.close();return;}
        controller.enqueue(new Uint8Array(buf.buffer,buf.byteOffset,bytesRead));
      }catch(error){await close();controller.error(error);}
    },
    async cancel(){await close();}
  });
}
async function serveAsset(request) {
  try {
    const url=new URL(request.url);
    if(url.protocol!=='axiom:'||url.host!=='app'||request.method!=='GET')return new Response('Forbidden',{status:403});
    const pathname=decodeURIComponent(url.pathname), relative=pathname==='/'?'index.html':pathname.slice(1);
    if(relative.includes('\\')||relative.includes('\0')||relative.split('/').some(p=>p==='..'||p==='.'))return new Response('Forbidden',{status:403});
    let full,isExternalEngineAsset=false;
    if(relative.startsWith('__tex-engines__/')){
      const assetName=relative.slice('__tex-engines__/'.length);
      if(!texEngines||assetName.includes('/'))return new Response('File not found',{status:404});
      const resolved=await texEngines.resolveAsset(assetName);
      if(!resolved)return new Response('File not found',{status:404});
      full=resolved.path;
      isExternalEngineAsset=true;
    }else{
      full=path.resolve(ASSETS,relative);
      if(!full.startsWith(path.resolve(ASSETS)+path.sep))return new Response('Forbidden',{status:403});
    }
    const stat=await fsp.stat(full);
    if(!stat.isFile())return new Response('File not found',{status:404});
    const headers={'Content-Type':MIME[path.extname(full)]||'application/octet-stream','Content-Length':String(stat.size),'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
    if(isExternalEngineAsset&&stat.size>STREAM_THRESHOLD_BYTES){
      return new Response(createLazyFileStream(full),{headers});
    }
    const bytes=await fsp.readFile(full);
    return new Response(bytes,{headers});
  }catch{return new Response('File not found',{status:404});}
}

async function createWindow() {
  const workArea=screen?.getPrimaryDisplay?.()?.workAreaSize||{width:1280,height:880};
  const initialWidth=Math.max(680,Math.min(1280,(workArea.width||1280)-24));
  const initialHeight=Math.max(480,Math.min(880,(workArea.height||880)-24));
  titleBarOverlayActive=USE_WIN_TITLEBAR_OVERLAY;
  closing=false;
  rendererGone=false;
  win=new BrowserWindow({width:initialWidth,height:initialHeight,minWidth:640,minHeight:460,show:false,title:'AxiomaTeX',backgroundColor:'#f3f1f3',autoHideMenuBar:true,...(titleBarOverlayActive?{titleBarStyle:'hidden',titleBarOverlay:{color:'#f6f5f6',symbolColor:'#2a212c',height:36}}:{}),icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,spellcheck:false,devTools:!app.isPackaged}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(APP_ORIGIN+'/'))event.preventDefault();});
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
  win.webContents.on('did-finish-load',()=>{rendererGone=false;});
  win.webContents.on('render-process-gone',(_event,details)=>{
    rendererGone=true;
    if(!closing&&win&&!win.isDestroyed())dialog.showMessageBox(win,{type:'error',title:'AxiomaTeX',message:'The editor stopped unexpectedly.',detail:'Your saved notes are kept. Close and reopen AxiomaTeX to continue. '+details.reason});
  });
  win.once('ready-to-show',()=>win.show());
  win.on('close',async event=>{
    event.preventDefault();if(closing)return;closing=true;
    const rendererDead=rendererGone||!win||win.isDestroyed()||win.webContents.isDestroyed()||Boolean(win.webContents.isCrashed?.());
    if(rendererDead){
      let finishTimer;
      await Promise.race([
        pdfStore?.flush?.({vaultToken:vaultStore?.info?.().token}).catch(()=>{}),
        new Promise(resolve=>{finishTimer=setTimeout(resolve,4000);}),
      ]);
      clearTimeout(finishTimer);
      await shutdownWorkers();
      if(win&&!win.isDestroyed())win.destroy();
      return;
    }
    let timeout;
    const saved=await Promise.race([
      win.webContents.executeJavaScript('typeof window.flushVault === "function" ? window.flushVault() : false').catch(()=>false),
      new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),5000);}),
    ]);
    clearTimeout(timeout);
    if(!win||win.isDestroyed()){await shutdownWorkers();return;}
    if(saved===true){
      // Committed note metadata can reconstruct any interrupted working copy.
      // Give pending PDF writes a short chance to finish before shutting down.
      let finishTimer;await Promise.race([pdfStore.flush({vaultToken:vaultStore.info().token}).catch(()=>{}),new Promise(resolve=>{finishTimer=setTimeout(resolve,4000);})]);clearTimeout(finishTimer);await shutdownWorkers();if(win&&!win.isDestroyed())win.destroy();return;
    }
    let destroying=false;
    try{
      const choice=await dialog.showMessageBox(win,{type:'warning',title:'Unsaved changes',
        message:'Some recent changes could not be saved.',
        detail:'Keep editing to resolve the save error or export a backup. Closing without saving may lose your latest changes.',
        buttons:['Keep editing','Close without saving'],defaultId:0,cancelId:0,noLink:true});
      if(choice.response===1){destroying=true;await shutdownWorkers();if(win&&!win.isDestroyed())win.destroy();return;}
    }catch{}finally{if(!destroying)closing=false;}
  });
  win.on('closed',()=>{titleBarOverlayActive=false;rendererGone=false;closing=false;win=null;});
  await win.loadURL(APP_ORIGIN+'/index.html');
  if(isTest&&!app.isPackaged){const {run}=require('./self-test.cjs');await run({app,win,readVault,saveVault,serveAsset});}
}

if (lock) {
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.whenReady().then(async()=>{
    if(!lock)return;
    vaultStore=new VaultStore({userData:app.getPath('userData')});
    mathpix=new MathpixService({userData:app.getPath('userData'),safeStorage,assertVaultToken:token=>vaultStore.assertToken(token)});
    texPackages=new TexPackageManager({root:path.join(app.getPath('userData'),'tex-packages'),builtInIndexPath:path.join(ASSETS,'tex','tex-index.json')});
    texEngines=new TexEngineManager({root:path.join(app.getPath('userData'),'tex-engines')});
    fontStore=new FontStore({userDataPath:app.getPath('userData'),assetsPath:ASSETS});
    projectFiles=new ProjectFileStore({vaultStore,assetsPath:ASSETS});
    const {collectActiveAttachmentPaths}=await import(pathToFileURL(path.join(ASSETS,'active-resources.mjs')).href);
    pdfStore=new PDFStore({vaultStore,assetsPath:ASSETS,getResources:({vaultToken,notes})=>{
      const resources=projectFiles.snapshot(vaultToken).files,paths=collectActiveAttachmentPaths({notes,settings:vaultStore.state?.data?.settings},{projectFiles:resources,knownAttachments:vaultStore.listAttachmentPaths(vaultToken)});
      if(paths.length>300)throw Error('The PDF comments reference more than 300 images. Split the annotated PDF or remove unused image references.');
      const attachments=[];let resourceBytes=resources.reduce((sum,file)=>sum+Buffer.byteLength(file.source),0);
      for(let i=0;i<paths.length;i+=5){const files=vaultStore.readAttachments({vaultToken,paths:paths.slice(i,i+5)}).files;for(const file of files){resourceBytes+=Buffer.byteLength(file.base64,'base64');if(resourceBytes>48*1024*1024)throw Error('The PDF annotation resources exceed 48 MiB. Reduce their image sizes or split the PDF annotations.');attachments.push(file);}}
      return {attachments,projectFiles:resources};
    }});vaultStore.pdfs=pdfStore;try{pdfStore.activate();}catch(error){vaultStore.lastError='PDF copies need attention: '+error.message;}
    protocol.handle('axiom',serveAsset);
    session.defaultSession.setPermissionRequestHandler((contents,permission,callback,details)=>callback(allowAppFullscreen(win,contents,permission,details)));
    session.defaultSession.setPermissionCheckHandler((contents,permission,origin,details)=>allowAppFullscreen(win,contents,permission,details,origin));
    session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(APP_ORIGIN+'/')&&!details.url.startsWith('blob:'+APP_ORIGIN+'/')&&!details.url.startsWith('data:')}));
    installBridge();Menu.setApplicationMenu(null);await createWindow();
  }).catch(error=>{console.error(error);app.exit(1);});
  app.on('before-quit',()=>{if(!win||win.isDestroyed()){if(vaultStore)closeSearchIndex(vaultStore);pdfStore?.close?.().catch(()=>{});}});
  app.on('will-quit',()=>{if(vaultStore)closeSearchIndex(vaultStore);pdfStore?.close?.().catch(()=>{});});
  app.on('window-all-closed',()=>app.quit());
}
