import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {stripTypeScriptTypes} from 'node:module';import vm from 'node:vm';
const source=(await readFile(new URL('../functions/epp-training/index.ts',import.meta.url),'utf8')).replace(/^import .*;$/gm,'');
for(const notModified of [false,true])test('conditional load keeps verified account scope and preserves unchanged state: '+notModified,async()=>{
 let handler;const db={rpc:async(name,args)=>{assert.equal(name,'epp_training_sync_state');assert.equal(args.p_actor,'verified');assert.equal(args.p_club,'svbb');assert.equal(args.p_since,'previous');return {data:notModified?{ok:true,notModified:true,version:'v2'}:{ok:true,entities:[{kind:'round',id:'r',data:{score:250}}],version:'v2'}};}};
 const context={Deno:{serve(fn){handler=fn;}},Response,corsHeaders:{},requireAccount:async()=>({id:'verified',club_code:'svbb',role:'trainer'}),serviceClient:()=>db,json:(body,status=200)=>({body,status})};vm.runInNewContext(stripTypeScriptTypes(source),context);
 const result=await handler({method:'POST',json:async()=>({action:'load',conditional:true,version:'previous',accountId:'forged',clubId:'foreign'})});
 assert.equal(result.status,200);assert.equal(result.body.version,'v2');
 if(notModified)assert.equal(Object.hasOwn(result.body,'entities'),false,'no empty snapshot can overwrite the loaded scores');else assert.equal(result.body.entities[0].data.score,250);
});
