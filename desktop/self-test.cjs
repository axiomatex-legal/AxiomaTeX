'use strict';
// Development-only runtime checks. Excluded from distributed Windows files.
const fs=require('node:fs');
const path=require('node:path');
exports.run=async function({app,win,readVault,saveVault,serveAsset}){
  if(process.env.AXIOM_SELF_TEST_HOLD==='1')return;
  const output=path.resolve(process.env.AXIOM_TEST_OUTPUT||path.join(__dirname,'../tests/desktop'));
  fs.mkdirSync(output,{recursive:true});
  const results=[];
  const startAt=Math.max(1,Number(process.env.AXIOM_TEST_START_AT)||1);let checkIndex=0;
  const EL_HELPER=`const __el=id=>{const pane=document.querySelector('.workspace-pane.active-pane:has(.note-pane)')||document.querySelector('.workspace-pane:has(.note-pane)')||document;return pane.querySelector('[data-id="'+id+'"]')||document.querySelector('[data-id="'+id+'"]')||document.getElementById(id);};`;
  const evaluate=code=>win.webContents.executeJavaScript(`(()=>{${EL_HELPER}\nreturn (${code});})()`,true);
  const exec=code=>win.webContents.executeJavaScript(`(async()=>{${EL_HELPER}\n${code}\n})()`,true);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const capture=async basename=>{await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await wait(250);fs.writeFileSync(path.join(output,basename),(await win.webContents.capturePage()).toPNG());};
  const until=async(code,ms=60000)=>{const start=Date.now();while(Date.now()-start<ms){if(await evaluate(code))return;await wait(200);}throw new Error('Timed out: '+code+'; state='+await evaluate('document.body.innerText.slice(-1800)'));};
  const check=async(name,fn)=>{if(++checkIndex<startAt)return;try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name);}catch(error){results.push({name,pass:false,error:error.message});console.error('FAIL',name,error.message);throw error;}finally{fs.writeFileSync(path.join(output,'runtime-results.json'),JSON.stringify(results,null,2));}};
  const input=async value=>exec(`const el=__el('source-editor');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));return el.value;`);
  const ready=async(ms=120000)=>{
    await until("['ready','error','waiting'].includes(__el('compile-status')?.dataset?.state)",ms);
    const state=await evaluate("({state:__el('compile-status')?.dataset?.state,label:__el('compile-label')?.textContent||'',error:__el('error-log')?.textContent||''})");
    if(state.state!=='ready'||!state.label.includes('up to date'))throw new Error('Typesetting failed: '+JSON.stringify(state));
  };
  const activeNoteId=async()=>evaluate("(window.AxiomWorkspace?.panes?.find(p=>p.element.classList.contains('active-pane')&&p.controller?.getNoteId)||window.AxiomWorkspace?.panes?.find(p=>p.state.type==='note'&&!p.state.minimized&&p.controller?.getNoteId))?.controller?.getNoteId?.()||null");
  const currentNote=async()=>{
    const id=await activeNoteId();
    const vault=JSON.parse(readVault());
    const paneId=vault.settings?.workspace?.panes?.find(p=>p.type==='note'&&!p.minimized)?.noteId;
    return vault.notes.find(note=>note.id===(id||paneId||vault.activeId));
  };
  const createNote=async title=>{
    await exec(`const btn=document.getElementById('new-note')||__el('new-note-button');btn.click();const dlg=document.querySelector('.workspace-new-note-dialog');const inp=dlg.querySelector('input[name="title"]');inp.value=${JSON.stringify(title)};inp.dispatchEvent(new Event('input',{bubbles:true}));dlg.querySelector('button[type="submit"]').click();`);
    await until(`__el('note-title')?.value===${JSON.stringify(title)}`,15000);
    await exec(`__el('source-tab').click();if(typeof window.flushVault==='function')window.flushVault();`);
    if((await currentNote()).title!==title)throw new Error('New note did not open: '+title);
  };
  const setSource=async source=>{
    await exec("__el('source-tab').click();");
    await input(source);
    await wait(300);
    await exec("if(typeof window.flushVault==='function')window.flushVault();");
    if((await currentNote()).source!==source)throw new Error('Source was not accepted');
    await ready();
  };
  const openNote=async title=>{
    await exec(`__el('notes-button').click();const button=[...document.querySelectorAll('.open-note')].find(el=>el.querySelector('strong')?.textContent===${JSON.stringify(title)});if(!button)throw new Error('Note missing: '+${JSON.stringify(title)});button.click();`);
    await until(`__el('note-title')?.value===${JSON.stringify(title)}`,15000);
    await exec("if(typeof window.flushVault==='function')window.flushVault();");
    if((await currentNote()).title!==title)throw new Error('Wrong note opened');
    await ready();
  };
  // The normal renderer export and native IPC execute unchanged. Only the
  // development dialog destination is deterministic, as in the original suite.
  const exportFile=async(id,basename)=>{
    const {dialog}=require('electron'),original=dialog.showSaveDialog;
    const filePath=path.join(output,basename);let prompted=false;
    fs.rmSync(filePath,{force:true});
    dialog.showSaveDialog=async()=>{prompted=true;return {canceled:false,filePath};};
    try{
      await exec("window.__axiomNativeExportResult=null;Native.onExport(result=>{window.__axiomNativeExportResult=result;window.onNativeExport?.(result);});");
      await exec(`__el(${JSON.stringify(id)}).click();`);
      await until('window.__axiomNativeExportResult!==null',15000);
      const receipt=await evaluate('window.__axiomNativeExportResult');
      if(!receipt.ok)throw new Error('Native export failed: '+JSON.stringify(receipt));
      if(!prompted||!fs.existsSync(filePath)||!fs.statSync(filePath).size)throw new Error('Missing native export '+basename);
      return fs.readFileSync(filePath);
    }finally{dialog.showSaveDialog=original;await exec('Native.onExport(window.onNativeExport||(()=>{}));delete window.__axiomNativeExportResult;');}
  };
  const importFile=async(filePath,title)=>{
    const {dialog}=require('electron'),original=dialog.showOpenDialog;
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[filePath]});
    try{await exec("__el('import-notes').click();");await until(`__el('note-title')?.value===${JSON.stringify(title)}`);await ready();}
    finally{dialog.showOpenDialog=original;}
  };
  const inspectPDF=async bytes=>exec(`
    const pdfjs=await import('./vendor/pdf.mjs');
    const data=Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}),c=>c.charCodeAt(0));
    const doc=await pdfjs.getDocument({data,isEvalSupported:false}).promise;
    try{const pages=[];for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i),content=await page.getTextContent();
      pages.push({width:page.view[2]-page.view[0],height:page.view[3]-page.view[1],items:content.items.filter(x=>typeof x.str==='string').map(x=>({text:x.str,x:x.transform[4],y:x.transform[5],fontSize:Math.hypot(x.transform[2],x.transform[3]),width:x.width,height:x.height}))});
    }return pages;}finally{await doc.destroy();}
  `);
  const controls=()=>evaluate("({paper:__el('pdf-paper').value,fontSize:Number(__el('pdf-font-size').value),orientation:__el('pdf-orientation').value,margins:Object.fromEntries(['top','right','bottom','left'].map(side=>[side,Number(__el('pdf-margin-'+side).value)]))})");
  const openPdfLayoutPopover=async()=>{
    await exec(`__el('pdf-tab').click();const pop=__el('pdf-layout-popover'),trig=__el('pdf-layout-trigger');if(trig&&pop&&pop.hidden)trig.click();`);
    await wait(120);
  };
  const applyLayout=async settings=>{
    await openPdfLayoutPopover();
    await exec(`window.__axiomTestOldCanvas=__el('pdf-preview').querySelector('canvas');const settings=${JSON.stringify(settings)};for(const [id,value] of [['pdf-paper',settings.paper],['pdf-font-size',settings.fontSize],['pdf-orientation',settings.orientation],...Object.entries(settings.margins).map(([side,value])=>['pdf-margin-'+side,value])]){const el=__el(id);if(!el)throw new Error('Missing control '+id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}(__el('pdf-footer-apply')||__el('pdf-layout-apply')).click();`);
    await ready();
    await until("__el('pdf-preview')?.querySelector('canvas') && __el('pdf-preview').querySelector('canvas')!==window.__axiomTestOldCanvas");
    await exec('delete window.__axiomTestOldCanvas;');
    await exec("if(typeof window.flushVault==='function')window.flushVault();");
    const persisted=await currentNote();
    if(JSON.stringify(persisted.pdfSettings)!==JSON.stringify(settings)){
      const actual=persisted.pdfSettings;
      if(!actual||actual.paper!==settings.paper||actual.fontSize!==settings.fontSize||actual.orientation!==settings.orientation||Object.keys(settings.margins).some(k=>actual.margins[k]!==settings.margins[k]))throw new Error('Layout not persisted: '+JSON.stringify(actual));
    }
  };
  const near=(actual,expected,tolerance,label)=>{if(Math.abs(actual-expected)>tolerance)throw new Error(label+': '+actual+' (expected '+expected+' ± '+tolerance+')');};
  const mm=value=>value*72/25.4;
  const marker=(page,text)=>{const item=page.items.find(x=>x.text.includes(text));if(!item)throw new Error('PDF marker missing: '+text+'; '+page.items.map(x=>x.text).join('|'));return item;};
  try{
    await check('Offline startup and real PDFLaTeX rendering',async()=>{
      await until("__el('compile-label')?.textContent?.includes('up to date')",90000);
      const state=await evaluate("({math:__el('live-editor').querySelectorAll('[data-tex]').length,graph:document.querySelectorAll('.ag-node').length,native:typeof Native.readVault,source:JSON.parse(Native.readVault()).notes.length})");
      if(state.math<4||state.graph<6||state.source<6)throw new Error(JSON.stringify(state));
      await capture('Axiom-Notes-live.png');return state;
    });
    await check('Complete PDF view',async()=>{
      await exec("__el('pdf-tab').click();");
      await until("__el('pdf-preview').querySelectorAll('canvas').length>0");
      const pages=await evaluate("__el('pdf-preview').querySelectorAll('canvas').length");
      await capture('Axiom-Notes-PDF.png');return {pages};
    });
    await check('Closed delimiters and environments render automatically',async()=>{
      await createNote('Verification note');
      await input(String.raw`Inline $E=mc^2$ and \(a+b\).

$$\int_0^1 x^2\,dx=\frac13$$

\[x^2+y^2=z^2\]

\begin{align}a&=b+c\end{align}

\begin{proof}This statement follows from the definition.\end{proof}`);
      await until("__el('compile-label')?.textContent?.includes('up to date')");
      await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex]').length===6");
      const formulas=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex]')].map(e=>e.dataset.tex)");
      if(formulas.length!==6)throw new Error(JSON.stringify(formulas));return {formulas:formulas.length};
    });
    await check('Formula click preserves closing syntax',async()=>{
      await exec("__el('live-editor').focus();const f=__el('live-editor').querySelectorAll('[data-tex]')[1];const r=f.getBoundingClientRect();f.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.right-1,clientY:r.top+r.height/2}));");
      await exec("document.execCommand('insertText',false,'+c');if(typeof window.flushVault==='function')window.flushVault();");
      const activeId=await activeNoteId();
      const state=JSON.parse(await evaluate('Native.readVault()'));
      const src=state.notes.find(n=>n.id===(activeId||state.activeId)).source;
      if(!src.includes(String.raw`\(a+b+c\)`))throw new Error(src);
      await exec("__el('source-tab').click();");return 'Closing \\) remained intact';
    });
    await check('Incomplete LaTeX is saved without premature compilation',async()=>{
      await input(String.raw`Test $\frac{a}{b}`);
      await until("__el('compile-status')?.dataset?.state==='waiting'");
      await exec("if(typeof window.flushVault==='function')window.flushVault();");
      const source=JSON.parse(await evaluate('Native.readVault()')).notes.find(n=>n.title==='Verification note').source;
      if(source!==String.raw`Test $\frac{a}{b}`)throw new Error(source);
      await input(String.raw`Test $\frac{a}{b}$`);
      await until("__el('compile-label')?.textContent?.includes('up to date')");return 'Saved incomplete input, then rendered its closing dollar';
    });
    await check('LaTeX error recovery and source preservation',async()=>{
      await input(String.raw`Test $\AxiomUndefinedCommand$`);
      await until("__el('compile-status')?.dataset?.state==='error'");
      await exec("if(typeof window.flushVault==='function')window.flushVault();");
      const source=JSON.parse(await evaluate('Native.readVault()')).notes.find(n=>n.title==='Verification note').source;
      if(!source.includes('AxiomUndefinedCommand'))throw new Error('Input lost after error');
      await input('Recovered $x+y=z$.');
      await until("__el('compile-label')?.textContent?.includes('up to date')");return 'Compiler recovered with source intact';
    });
    await check('Undo across live and source modes',async()=>{
      await input('A');await exec("__el('live-tab').click();__el('live-editor').focus();document.execCommand('selectAll',false,null);document.execCommand('insertText',false,'AB');");
      await exec("__el('source-tab').click();");await input('ABC');
      await exec("__el('live-tab').click();__el('undo-button').click();if(typeof window.flushVault==='function')window.flushVault();");
      const source=JSON.parse(await evaluate('Native.readVault()')).notes.find(n=>n.title==='Verification note').source;
      if(source!=='AB')throw new Error('Undo gave '+source);return source;
    });
    await check('Native persistence reload',async()=>{
      await exec("__el('source-tab').click();");await input('Persisted [[Energy]] and $p=mv$.');
      await until("__el('compile-label')?.textContent?.includes('up to date')");
      await exec("if(typeof window.flushVault==='function')window.flushVault();");
      await new Promise(resolve=>{win.webContents.once('did-finish-load',resolve);win.reload();});await until("__el('compile-label')?.textContent?.includes('up to date')");
      const source=JSON.parse(await evaluate('Native.readVault()')).notes.find(n=>n.title==='Verification note').source;
      if(source!=='Persisted [[Energy]] and $p=mv$.')throw new Error(source);return 'Reload restored note and link';
    });
    await check('Packaged assets are local and path-restricted',async()=>{
      const ok=await serveAsset({url:'axiom://app/tex/swiftlatexpdftex.wasm',method:'GET'});
      const denied=await serveAsset({url:'axiom://evil/index.html',method:'GET'});
      const traversal=await serveAsset({url:'axiom://app/%2e%2e%2fdesktop/main.cjs',method:'GET'});
      if(ok.status!==200||ok.headers.get('Content-Type')!=='application/wasm'||denied.status!==403||traversal.status!==403)throw new Error([ok.status,denied.status,traversal.status].join(','));
      return {wasm:ok.status,foreignHost:denied.status,traversal:traversal.status};
    });
    await check('Native vault rejects invalid replacement',async()=>{
      const before=readVault();if(saveVault('{partial')!==false||readVault()!==before)throw new Error('Invalid JSON changed native vault');return 'Previous vault unchanged';
    });
    await check('PDF, TeX and backup exports through the native bridge',async()=>{
      const files=['Verification-note.pdf','Verification-note.tex','Axiom-notes-backup.json'];
      const pdf=await exportFile('export-pdf',files[0]);
      const tex=await exportFile('export-tex',files[1]);
      const backup=await exportFile('export-backup',files[2]);
      if(pdf.subarray(0,5).toString()!=='%PDF-')throw new Error('Export is not a PDF');
      if(!tex.toString('utf8').includes('\\documentclass'))throw new Error('Export is not LaTeX');
      if(!JSON.parse(backup.toString('utf8')).notes.length)throw new Error('Backup is empty');
      return {pdfBytes:pdf.length,files,picker:'Test supplies destination; real IPC completion and file writes'};
    });
    await check('Native text import merges notes',async()=>{
      const beforeCount=JSON.parse(readVault()).notes.length;
      const {dialog}=require('electron'),original=dialog.showOpenDialog;
      const filePath=path.join(output,'Imported-check.tex');fs.writeFileSync(filePath,'Imported $a^2+b^2=c^2$.');
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[filePath]});
      try{
        await exec("__el('import-notes').click();");
        await until("__el('note-title')?.value==='Imported-check'");
        await until("__el('compile-label')?.textContent?.includes('up to date')");
        const state=JSON.parse(readVault());if(state.notes.length!==beforeCount+1)throw new Error('Existing notes changed: '+state.notes.length+' vs '+(beforeCount+1));return {notes:state.notes.length};
      }finally{dialog.showOpenDialog=original;}
    });
    await check('Custom note preambles survive backup import',async()=>{
      await exec("__el('source-tab').click();__el('menu-button').click();");
      await exec(`__el('preamble').value=${JSON.stringify(String.raw`\newcommand{\R}{\mathbb{R}}`)};__el('save-preamble').click();__el('settings-modal').querySelector('[data-close]').click();`);
      await input(String.raw`Work in $\R^3$.`);
      await until("__el('compile-label')?.textContent?.includes('up to date')");
      await exec("if(typeof window.flushVault==='function')window.flushVault();");
      const note=await currentNote();
      if(!note.preamble.includes('newcommand'))throw new Error('Note preamble not saved');
      const clone={...note,id:'macro-import-check',title:'Macro import check'};
      const filePath=path.join(output,'Macro-note-backup.json');fs.writeFileSync(filePath,JSON.stringify({schemaVersion:1,notes:[clone],settings:{preamble:''}}));
      const {dialog}=require('electron'),original=dialog.showOpenDialog;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[filePath]});
      try{
        await exec("__el('import-notes').click();");
        await until("__el('note-title')?.value==='Macro import check'");
        await until("__el('compile-label')?.textContent?.includes('up to date')");
        const imported=JSON.parse(readVault()).notes.find(n=>n.id==='macro-import-check');if(imported.preamble!==note.preamble)throw new Error('Imported macro changed');
        return 'Custom macro typeset before and after actual native JSON import';
      }finally{dialog.showOpenDialog=original;}
    });
    await check('Live equation backgrounds are transparent and deliberate colors survive',async()=>{
      await createNote('Live background verification');
      await setSource(String.raw`For the harmonic oscillator,

$$E=\frac12 m\dot q^2+\frac12 kq^2.$$

An intentional white or colored box still has its chosen color:

$$\colorbox{white}{$x^2$}\qquad\colorbox{yellow}{$y^2$}$$`);
      await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex] img').length===2");
      const report=await exec(`
        const images=[...__el('live-editor').querySelectorAll('[data-tex] img')],report=[];
        const paper=getComputedStyle(document.querySelector('.note-pane')).backgroundColor;
        for(const img of images){
          await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
          const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
          let transparent=0,ink=0,white=0,yellow=0,transparentAt=-1;
          for(let i=0;i<pixels.length;i+=4){const [r,g,b,a]=pixels.subarray(i,i+4);if(a===0){transparent++;if(transparentAt<0)transparentAt=i;}if(a>200&&Math.min(r,g,b)<180)ink++;if(a===255&&r>250&&g>250&&b>250)white++;if(a>240&&r>220&&g>200&&b<160&&r-b>100&&g-b>80)yellow++;}
          ctx.globalCompositeOperation='destination-over';ctx.fillStyle=paper;ctx.fillRect(0,0,canvas.width,canvas.height);
          const composed=ctx.getImageData(0,0,canvas.width,canvas.height).data;
          report.push({width:img.naturalWidth,height:img.naturalHeight,transparent,ink,white,yellow,paper,css:getComputedStyle(img).backgroundColor,wrapperCSS:getComputedStyle(img.closest('[data-tex]')).backgroundColor,composed:transparentAt<0?[]:[...composed.slice(transparentAt,transparentAt+4)]});
        }return report;
      `);
      fs.writeFileSync(path.join(output,'live-background-pixels.json'),JSON.stringify(report,null,2));
      await capture('Axiom-Notes-Live-transparent.png');
      for(const sample of report){
        if(sample.transparent<20||sample.ink<20)throw new Error('Missing transparent background or equation ink: '+JSON.stringify(sample));
        if(sample.css!=='rgba(0, 0, 0, 0)'||sample.wrapperCSS!=='rgba(0, 0, 0, 0)')throw new Error('CSS puts a background behind Live math: '+JSON.stringify(sample));
        if(JSON.stringify(sample.composed)!==JSON.stringify([250,250,250,255]))throw new Error('Transparent pixels do not show the mauve default page: '+JSON.stringify(sample));
      }
      if(report[0].white>0)throw new Error('Unstyled equation retained opaque white pixels');
      if(report[1].white<20||report[1].yellow<20)throw new Error('The transparency fix erased explicit LaTeX colors: '+JSON.stringify(report));
      return report;
    });
    await check('Common mathematics and physics environments render in Live',async()=>{
      await createNote('Mathematics and physics verification');
      await exec("__el('menu-button').click();");
      await exec(`__el('preamble').value=${JSON.stringify(String.raw`\usepackage[thicklines]{cancel}
\usepackage[fleqn]{amsmath}`)};__el('save-preamble').click();__el('settings-modal').querySelector('[data-close]').click();`);
      await setSource(String.raw`Maxwell's equation is $\bm{\nabla}\cdot\bm E=\rho/\varepsilon_0$.

\[\begin{aligned}\dot q&=p/m\\\dot p&=-kq\end{aligned}\]

\begin{gather}a=b+c\\d=e+f\end{gather}

\begin{multline}x_1+x_2+x_3+x_4\\=y_1+y_2+y_3+y_4\end{multline}

\begin{alignat}{2}a&=b,&\qquad c&=d\\x&=y,&z&=w\end{alignat}

$$f(x)=\begin{cases}x^2&x\geq0\\-x&x<0\end{cases}$$

$$A=\begin{pmatrix}a&b\\c&d\end{pmatrix}$$

\[\begin{array}{cc}1&0\\0&1\end{array}\]

\[\braket{\psi|\phi}+\cancel{x}+\slashed{p}+\tensor{T}{^a_b}+\oiint_S f\,dS+\llbracket x\rrbracket\]`);
      await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex]').length===9");
      const formulas=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex]')].map(x=>x.dataset.tex)");
      if(formulas.length!==9)throw new Error('Expected nine completed formulas/environments: '+JSON.stringify(formulas));
      if((await currentNote()).source.includes('AxiomUndefined'))throw new Error('Unexpected source substitution');
      await capture('Axiom-Notes-math-physics.png');
      return {formulas:formulas.length,environments:['aligned','gather','multline','alignat','cases','pmatrix','array'],commands:['bm','braket','cancel','slashed','tensor','oiint','llbracket'],packageOptions:['cancel:thicklines','amsmath:fleqn']};
    });
    await check('Opt-in physics and SI units packages work through the note preamble UI',async()=>{
      await createNote('Physics package verification');
      await exec("__el('menu-button').click();");
      await exec(`__el('preamble').value=${JSON.stringify(String.raw`\usepackage{physics,siunitx}`)};__el('save-preamble').click();__el('settings-modal').querySelector('[data-close]').click();`);
      await setSource(String.raw`Derivatives $\dv[2]{x}{t}+\pdv{f}{x}$.

\[\grad\phi+\curl\vb A+\div\vb E\]

\[\comm{A}{B}+\acomm{A}{B}+\mel{\phi}{A}{\psi}\]

$$\mqty(1&2\\3&4)$$

The speed is $\SI{2.5}{\metre\per\second}$ and parentheses use $\qty(\frac{a}{b})$.`);
      await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex]').length===6");
      const formulas=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex]')].map(x=>x.dataset.tex)");
      if(formulas.length!==6)throw new Error('Physics or SI formulas missing: '+JSON.stringify(formulas));
      return {formulas:formulas.length,packages:['physics','siunitx'],unitsUseSIAlongsidePhysicsQty:true};
    });
    await check('Live uses source-order macro definitions and custom environments',async()=>{
      await createNote('Macro context verification');
      await exec("__el('menu-button').click();");
      await exec(`__el('preamble').value=${JSON.stringify(String.raw`\DeclareMathOperator{\AxiomSpectrum}{Spec}`)};__el('save-preamble').click();__el('settings-modal').querySelector('[data-close]').click();`);
      const source=String.raw`\newcommand{\AxiomSymbol}{R}
\newenvironment{axiomclaim}{\begin{quote}\itshape}{\end{quote}}
First $\AxiomSymbol$.

\renewcommand{\AxiomSymbol}{C}
Second $\AxiomSymbol$.

\begin{axiomclaim}The spectrum is $\AxiomSpectrum(A)$.\end{axiomclaim}`;
      await setSource(source);await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex] img').length===3");
      const before=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex]')].map(x=>({tex:x.dataset.tex,url:x.querySelector('img').src}))");
      if(before.length!==3||before[0].tex!==before[1].tex||before[0].url===before[1].url)throw new Error('A repeated formula used the wrong definition context: '+JSON.stringify(before.map(x=>({tex:x.tex,bytes:x.url.length}))));
      await setSource(source.replace('{C}','{Q}'));await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex] img').length===3");
      const after=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex] img')].map(x=>x.src)");
      if(before[1].url===after[1])throw new Error('Editing a macro reused an old Live image');
      return {rendered:before.length,sameFormulaDifferentDefinitions:true,macroEditInvalidatedImage:true};
    });
    await check('Full LaTeX documents render body formulas, custom theorems and references in Live',async()=>{
      await createNote('Full document verification');
      const source=String.raw`\documentclass[11pt,letterpaper]{article}
\usepackage{amsmath,amssymb,amsthm}
\usepackage[margin=19mm]{geometry}
\newcommand{\AxiomZ}{\mathbb{Z}}
\DeclareMathOperator{\AxiomNorm}{Norm}
\newtheorem{axiomresult}{Result}
\begin{document}
Work in $\AxiomZ;\ \AxiomNorm(x)$.
\begin{equation}\label{eq:mass}E=mc^2\end{equation}
The numbered equation is $\eqref{eq:mass}$.
\begin{axiomresult}If $x=0$, then $x^2=0$.\end{axiomresult}
\end{document}`;
      await setSource(source);await exec("__el('live-tab').click();");
      await until("__el('live-editor').querySelectorAll('[data-tex]').length===4");
      const formulas=await evaluate("[...__el('live-editor').querySelectorAll('[data-tex]')].map(x=>x.dataset.tex)");
      if(formulas.length!==4||!formulas.some(x=>x.includes('eqref'))||!formulas.some(x=>x.includes('axiomresult')))throw new Error('Full-document Live formulas are missing: '+JSON.stringify(formulas));
      if((await currentNote()).source!==source)throw new Error('Full document source changed during rendering');
      const pages=await inspectPDF(await exportFile('export-pdf','Full-document-references.pdf'));
      const text=pages.flatMap(p=>p.items.map(x=>x.text)).join('');
      if(text.includes('??')||!text.includes('(1)'))throw new Error('Document references did not resolve: '+text);
      near(pages[0].width,612,.8,'Source Letter paper width');near(pages[0].height,792,.8,'Source Letter paper height');
      return {formulas:formulas.length,resolvedReference:'(1)',sourceLayoutRetained:true};
    });
    await check('PDF layout controls change actual exported paper, margins and font size',async()=>{
      await createNote('PDF layout verification');
      await setSource(String.raw`\noindent\makebox[\linewidth][l]{AxiomLeftMarker\hfill AxiomRightMarker}

Bodyfontsizeprobe. The equation $E=mc^2$ uses the same selected base size.`);
      const a4={paper:'a4',fontSize:20,orientation:'portrait',margins:{top:18,right:27,bottom:21,left:23}};
      await applyLayout(a4);
      await openPdfLayoutPopover();
      if(!await evaluate("(()=>{const tb=__el('pdf-layout-toolbar'),pop=__el('pdf-layout-popover'),btn=__el('pdf-footer-apply')||__el('pdf-layout-apply');const r=btn?.getBoundingClientRect();return !!tb&&!tb.hidden&&(!pop||!pop.hidden)&&!!r&&r.width>0&&r.height>0;})()"))throw new Error('PDF controls are not visible in PDF mode');
      const firstPDF=await exportFile('export-pdf','Layout-A4-20pt.pdf'),first=(await inspectPDF(firstPDF))[0];
      near(first.width,mm(210),.8,'A4 width');near(first.height,mm(297),.8,'A4 height');
      const left=marker(first,'AxiomLeftMarker'),right=marker(first,'AxiomRightMarker'),body=marker(first,'Bodyfontsizeprobe.');
      near(left.x,mm(23),1.3,'A4 left margin');near(right.x+right.width,first.width-mm(27),1.8,'A4 right margin');near(body.fontSize,20*72/72.27,.7,'A4 body font size');
      const a4Canvas=await evaluate("(()=>{const c=__el('pdf-preview').querySelector('canvas');return {width:c.width,height:c.height};})()");
      near(a4Canvas.width/a4Canvas.height,first.width/first.height,.004,'Preview/export aspect ratio');
      await capture('Axiom-Notes-PDF-layout.png');
      const letter={paper:'letter',fontSize:10,orientation:'landscape',margins:{top:15,right:16,bottom:17,left:18}};
      await applyLayout(letter);
      const secondPDF=await exportFile('export-pdf','Layout-Letter-landscape-10pt.pdf'),second=(await inspectPDF(secondPDF))[0];
      near(second.width,792,.8,'Landscape Letter width');near(second.height,612,.8,'Landscape Letter height');
      const secondBody=marker(second,'Bodyfontsizeprobe.');near(secondBody.fontSize,10*72/72.27,.7,'Letter body font size');near(marker(second,'AxiomLeftMarker').x,mm(18),1.3,'Letter left margin');
      if(body.fontSize/secondBody.fontSize<1.9)throw new Error('Only the preview zoom changed; PDF font size did not');
      if(firstPDF.equals(secondPDF))throw new Error('Changed settings exported stale PDF bytes');
      await exportFile('export-tex','Layout-Letter-landscape-10pt.tex');
      return {a4:{width:first.width,height:first.height,fontSize:body.fontSize,leftMargin:left.x},letter:{width:second.width,height:second.height,fontSize:secondBody.fontSize},previewUsesExportPageDimensions:true};
    });
    await check('Full-document PDF overrides affect all four margins and exported text',async()=>{
      await createNote('Full document layout verification');
      await setSource(String.raw`\documentclass[11pt,letterpaper]{article}
\usepackage[margin=19mm]{geometry}
\pagestyle{empty}
\begin{document}
\noindent\makebox[\linewidth][l]{TopLeftMarker\hfill TopRightMarker}\par
\vfill
\noindent\makebox[\linewidth][l]{BottomLeftMarker\hfill BottomRightMarker}
\end{document}`);
      const source=(await inspectPDF(await exportFile('export-pdf','Full-layout-source.pdf')))[0];
      near(source.width,612,.8,'Original source paper width');near(marker(source,'TopLeftMarker').x,mm(19),1.3,'Original source left margin');
      const settings={paper:'a4',fontSize:17,orientation:'landscape',margins:{top:18,right:27,bottom:21,left:23}};
      await applyLayout(settings);
      const page=(await inspectPDF(await exportFile('export-pdf','Full-layout-A4-landscape-17pt.pdf')))[0];
      near(page.width,mm(297),.8,'Full document A4 landscape width');near(page.height,mm(210),.8,'Full document A4 landscape height');
      const topLeft=marker(page,'TopLeftMarker'),topRight=marker(page,'TopRightMarker'),bottomLeft=marker(page,'BottomLeftMarker'),bottomRight=marker(page,'BottomRightMarker');
      near(topLeft.x,mm(23),1.3,'Full document left margin');near(topRight.x+topRight.width,page.width-mm(27),1.8,'Full document right margin');
      near(bottomLeft.x,mm(23),1.3,'Full document bottom-left margin');near(bottomRight.x+bottomRight.width,page.width-mm(27),1.8,'Full document bottom-right margin');
      near(topLeft.fontSize,17*72/72.27,.08,'Full document body size');
      // Baselines include TeX's top skip and the last line's depth. Test the
      // physical content bounds with a three-millimetre typographic allowance.
      near(page.height-topLeft.y-topLeft.height,mm(18),mm(3),'Full document top margin');near(bottomLeft.y,mm(21),mm(3),'Full document bottom margin');
      await openPdfLayoutPopover();
      await exec("__el('pdf-layout-reset').click();");await ready();
      const reset=(await inspectPDF(await exportFile('export-pdf','Full-layout-restored-source.pdf')))[0];
      near(reset.width,612,.8,'Restored source paper width');near(marker(reset,'TopLeftMarker').x,mm(19),1.3,'Restored source margin');
      return {page:{width:page.width,height:page.height},fontSize:topLeft.fontSize,content:{left:topLeft.x,right:topRight.x+topRight.width,top:page.height-topLeft.y-topLeft.height,bottom:bottomLeft.y},resetRestoresSource:true};
    });
    await check('PDF settings survive note switching, reload and backup import',async()=>{
      await openNote('PDF layout verification');await exec("__el('pdf-tab').click();");
      const expected={paper:'letter',fontSize:10,orientation:'landscape',margins:{top:15,right:16,bottom:17,left:18}};
      if(JSON.stringify(await controls())!==JSON.stringify(expected))throw new Error('Switching notes lost PDF settings');
      await new Promise(resolve=>{win.webContents.once('did-finish-load',resolve);win.reload();});await ready();await exec("__el('pdf-tab').click();");
      if(JSON.stringify(await controls())!==JSON.stringify(expected))throw new Error('Reload lost PDF settings');
      const bytes=await exportFile('export-backup','PDF-layout-backup.json'),vault=JSON.parse(bytes.toString('utf8')),note=vault.notes.find(n=>n.title==='PDF layout verification');
      if(JSON.stringify(note.pdfSettings)!==JSON.stringify((await currentNote()).pdfSettings))throw new Error('Backup omitted PDF settings');
      const clone={...note,id:'pdf-layout-import-check',title:'PDF layout import check'};
      const filePath=path.join(output,'PDF-layout-import.json');fs.writeFileSync(filePath,JSON.stringify({schemaVersion:1,notes:[clone],settings:{preamble:''}}));
      await importFile(filePath,clone.title);await exec("__el('pdf-tab').click();");
      if(JSON.stringify(await controls())!==JSON.stringify(expected))throw new Error('Imported layout changed');
      const imported=(await inspectPDF(await exportFile('export-pdf','Imported-layout-Letter-landscape.pdf')))[0];near(imported.width,792,.8,'Imported paper width');near(imported.height,612,.8,'Imported paper height');
      await openPdfLayoutPopover();
      await exec("__el('pdf-layout-reset').click();");await ready();
      const defaults=await controls();
      if(defaults.paper!=='a5'||defaults.fontSize!==12||defaults.orientation!=='portrait'||Object.values(defaults.margins).some(x=>x!==12))throw new Error('Default layout reset failed: '+JSON.stringify(defaults));
      const reset=(await inspectPDF(await exportFile('export-pdf','Layout-reset-A5.pdf')))[0];near(reset.width,mm(148),.8,'Default A5 width');near(reset.height,mm(210),.8,'Default A5 height');
      return {noteSwitch:true,reload:true,backupImport:true,resetToA5:true};
    });
    await check('Impossible PDF margins preserve the previous valid layout',async()=>{
      const before=JSON.stringify((await currentNote()).pdfSettings??null);
      await openPdfLayoutPopover();
      await exec("__el('pdf-margin-left').value='65';__el('pdf-margin-right').value='65';(__el('pdf-footer-apply')||__el('pdf-layout-apply')).click();");
      await wait(300);
      if(JSON.stringify((await currentNote()).pdfSettings??null)!==before)throw new Error('Invalid margins replaced saved layout');
      const message=await evaluate("({hidden:__el('pdf-layout-error').hidden,text:__el('pdf-layout-error').textContent})");
      if(message.hidden||!/margin|margins|space/i.test(message.text))throw new Error('Invalid layout did not explain the problem');
      await openPdfLayoutPopover();
      await exec("__el('pdf-layout-reset').click();");await ready();
      return 'Invalid margins leave the last valid PDF settings and source intact';
    });
    console.log(startAt===1?'ALL_DESKTOP_TESTS_PASSED':'SELECTED_DESKTOP_TESTS_PASSED');
    app.exit(0);
  }catch(error){console.error(error);fs.writeFileSync(path.join(output,'failure.png'),(await win.webContents.capturePage()).toPNG());app.exit(1);}
};
