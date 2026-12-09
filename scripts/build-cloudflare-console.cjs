'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'cloudflare-dist');
const template=fs.readFileSync(path.join(root,'backend/cloudflare-console.mjs'),'utf8');
const src=(name)=>fs.readFileSync(path.join(root,'api',name+'.js'),'utf8');
function wrap(name, factory, param='', change=x=>x) {
 const source=change(src(name));
 if (source.includes('require(')||source.includes('process.env')) throw Error(name+': unsupported Node API in Pages build');
 return 'function '+factory+'('+param+') {\nconst module={exports:null};\n'+source+'\nreturn module.exports;\n}\n';
}
const api=wrap('data','createDataHandler','publicBackend',source=>{
 const before= "const BACKEND_ENV=process.env;\nconst BACKEND_URL=(BACKEND_ENV.MTF_BACKEND_URL??'https://mtf-monitor-backend.augusto-garciajm.workers.dev').replace(/\\/$/,'');";
 if (!source.includes(before)) throw Error('API backend declaration changed; review compatibility');
 return source.replace(before,'const BACKEND_URL=publicBackend;');
});
fs.rmSync(out,{recursive:true,force:true});
fs.mkdirSync(out,{recursive:true});
for(const name of ['index.html','command-center.js','paper-monitor.js']) {
 fs.copyFileSync(path.join(root,name),path.join(out,name));
}
const research=path.join(out,'docs/research');
fs.mkdirSync(research,{recursive:true});
for(const name of fs.readdirSync(path.join(root,'docs/research'))) {
 if (!/^[a-z0-9.-]+\.(?:html|json|csv|png)$/.test(name)) throw Error('Unexpected public research asset: '+name);
 const source=path.join(root,'docs/research',name);
 if (!fs.lstatSync(source).isFile()) throw Error('Research asset is not a regular file: '+name);
 fs.copyFileSync(source,path.join(research,name));
}
fs.writeFileSync(path.join(out,'_routes.json'),JSON.stringify({
 version:1,include:['/api/*','/paper/keltner-h4.json','/admin/*','/rest/*','/_worker.js'],exclude:[]
}));
fs.writeFileSync(path.join(out,'_worker.js'),api+wrap('crypto-data','createCryptoHandler','',source=>{
 if(!source.includes("redirect:'error'"))throw Error('Crypto relay request changed; review redirect handling');
 return source.replace("redirect:'error'","redirect:'manual'");
})+'\n'+template);
console.log('Cloudflare Pages build ready: '+out);
