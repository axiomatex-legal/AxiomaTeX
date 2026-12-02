// Freeze the PDFLaTeX-compatible TeX Live 2023 presentation runtime.
// Downloads are checksum-verified by the same bounded installer as the app.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{TexPackageManager}=require('../desktop/tex-packages.cjs');
const root=fileURLToPath(new URL('../',import.meta.url)),target=path.join(root,'app/src/main/assets/beamer');
const cache=process.env.AXIOMA_TEX_PACKAGE_CACHE||path.join(os.tmpdir(),'axiomatex-beamer-tl2023');
const manager=new TexPackageManager({root:cache,builtInIndexPath:path.join(root,'app/src/main/assets/tex/tex-index.json')});
const catalogue=await manager._catalogue(),builtins=await manager._builtIn();
const work=manager._packageWork(catalogue,'beamer','beamer',builtins),resources=new Map(),packages=[];
for(const item of work.items){
 const entries=await manager._installed(item)||await manager._install(item);
 for(const entry of entries)if(!builtins.has(path.posix.basename(entry.path)))resources.set(entry.path,entry);
 manager._appendLiteralDependencies(catalogue,item,entries,builtins,work);
 if(!packages.some(p=>p.name===item.name))packages.push({name:item.name,revision:item.revision,archiveSHA512:item.checksum,license:item.license||'',repository:manager.repository});
 console.log(JSON.stringify({package:item.name,resources:resources.size}));
}
const chunks=[],files=[];let offset=0;
for(const entry of [...resources.values()].sort((a,b)=>a.path.localeCompare(b.path))){
 const bytes=Buffer.from(entry.base64,'base64');
 files.push({path:entry.path,offset,length:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});chunks.push(bytes);offset+=bytes.length;
}
const bundle=Buffer.concat(chunks),sha256=createHash('sha256').update(bundle).digest('hex');
await fs.mkdir(target,{recursive:true});
await fs.writeFile(path.join(target,'beamer-resources.bin'),bundle);
await fs.writeFile(path.join(target,'manifest.json'),JSON.stringify({format:1,release:'TeX Live 2023 final',bundle:'beamer-resources.bin',bytes:bundle.length,sha256,files,packages},null,2)+'\n');
await fs.writeFile(path.join(target,'README.txt'),`AxiomaTeX offline Beamer runtime\n\nThese unmodified runtime files are from the official TeX Live 2023 final\narchive, compatible with the bundled PDFLaTeX kernel. Beamer, PGF, translator,\nhyperref and their required supporting files are included. Original file\nheaders retain author and license notices. manifest.json records each archive\nSHA-512, package license and each distributed resource SHA-256. No executable,\ninstaller script, TeX format or external program is included.\n\nBeamer: LPPL 1.3c or GPL 2+, documentation under GNU FDL.\nPGF: LPPL 1.3c or GPL 2+. Other package licenses are in manifest.json and\nthe original runtime headers; TeX Live catalogue license identifiers apply.\n\nOfficial sources and license texts:\nhttps://ctan.org/pkg/beamer\nhttps://ctan.org/pkg/pgf\nhttps://tug.org/texlive/\nhttps://www.latex-project.org/lppl/lppl-1-3c.txt\nhttps://www.gnu.org/licenses/old-licenses/gpl-2.0.txt\n\nReproduce: node tools/prepare-beamer-resources-v15.mjs\n`);
console.log(JSON.stringify({ok:true,bytes:bundle.length,sha256,files:files.length,packages:packages.length}));
