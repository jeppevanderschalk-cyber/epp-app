const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';
const root=resolve(import.meta.dirname,'../..'),origin='http://127.0.0.1:8767/',account={id:'a1',username:'trainer.test',clubId:'svbb',displayName:'Test Trainer',role:'trainer',isAdmin:false};
let version=1,requests=[],entities=[{kind:'shooter',id:'s1',data:{id:'s1',naam:'Test Schutter'}},{kind:'meta',id:'currentTraining',data:{id:'training1',mode:'parcours',stage:'s1',startedAt:1,updatedAt:1}},{kind:'round',id:'round1',data:{id:'round1',sid:'s1',trainingId:'training1',type:'parcours',score:200,ts:1}}];
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{for(const width of [390,1440]){
 const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(account=>{sessionStorage.setItem('epp-session-v2',JSON.stringify({sessionToken:'a'.repeat(64),account}));localStorage.setItem('epp-app-club-v1',account.clubId);},account);
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname.startsWith('/functions/v1/')){
   const b=request.postDataJSON();let r={ok:true,shooters:[],matches:[],accounts:[],entities:[],requests:[],clubs:[],ranking:[],matchRanking:[]};
   if(b.action==='session')r.account=account;
   if(b.action==='load'){requests.push(b);r=b.conditional&&b.version===String(version)?{ok:true,version:String(version),notModified:true}:{ok:true,version:String(version),entities};}
   if(b.action==='save'){for(const op of b.ops){entities=entities.filter(e=>e.kind!==op.kind||e.id!==op.id);if(op.value!==null)entities.push({kind:op.kind,id:op.id,data:op.value});}version++;r.entities=entities;}
   if(b.action==='get_publication_consent')r.consent={allowed:false};
   return route.fulfill({json:r});
  }
  if(!request.url().startsWith(origin))return route.abort();
  const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(root+'/'))return route.abort();
  try{let data=await readFile(file);if(file.endsWith('index.html'))data=Buffer.from(data.toString().replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'').replace(`    pullRemote();
    const timer=eppPoll(()=>pullRemote(),10000,{live:true});`,`    window.__trainingSyncTest={pull:pullRemote,store:store.current,payload:latestPayload};
    pullRemote();
    const timer=eppPoll(()=>pullRemote(),10000,{live:true});`));return route.fulfill({body:data,contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}
 });
 await page.goto(origin);await page.waitForFunction(()=>window.__trainingSyncTest?.store.hydrated);await page.waitForTimeout(1000);
 await page.evaluate(()=>__trainingSyncTest.pull());const before=await page.evaluate(()=>JSON.stringify(__trainingSyncTest.payload.current));
 await page.evaluate(()=>__trainingSyncTest.pull());assert.ok(requests.at(-1).version,'the next read sends the accepted revision');assert.equal(await page.evaluate(()=>JSON.stringify(__trainingSyncTest.payload.current)),before,'unchanged read never wipes scores');
 entities=entities.map(e=>e.kind==='round'?{...e,data:{...e.data,score:245}}:e);version++;
 await page.evaluate(()=>__trainingSyncTest.pull());await page.waitForFunction(()=>__trainingSyncTest.payload.current.currentTraining.rounds[0].score===245);
 assert.deepEqual(errors,[]);await page.close();
}console.log('PASS mobile/desktop: conditional requests, unchanged score preservation, remote changes applied');}finally{await browser.close()}
