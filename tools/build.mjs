import * as esbuild from 'esbuild';
const empty = new URL('./empty.js', import.meta.url).pathname;
const alias = {crypto:'telegram/crypto/crypto',os:'os-browserify/browser',path:'path-browserify',stream:'stream-browserify',process:'process/browser'};
const stubs = ['fs','net','tls','node-localstorage','socks','http','https','zlib','child_process','constants','dns','url'];
await esbuild.build({entryPoints:['entry.js'],bundle:true,format:'iife',globalName:'GramJS',platform:'browser',minify:true,
  outfile:'telegram.bundle.js',inject:['shims.js'],define:{global:'globalThis'},
  plugins:[{name:'stubs',setup(b){
    b.onResolve({filter:new RegExp('^('+stubs.join('|')+')$')},a=>({path:empty}));
    b.onResolve({filter:new RegExp('^('+Object.keys(alias).join('|')+')$')},async a=>{const r=await b.resolve(alias[a.path],{resolveDir:a.resolveDir,kind:a.kind});return {path:r.path}});
  }}],logLevel:'warning'});
