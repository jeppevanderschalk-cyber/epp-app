import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../../app-experience.js',import.meta.url),'utf8');
test('polling preserves live cadence, slows catalogues, skips hidden/limited requests and prevents overlap',async()=>{
 const timers=[],context={document:{hidden:false},setInterval(fn,ms){timers.push({fn,ms});return timers.length;},Date};
 vm.runInNewContext(source,context);let count=0,finish;
 context.eppPoll(()=>{count++;return new Promise(r=>finish=r);},10000,{live:true});
 assert.equal(timers[0].ms,10000);
 timers[0].fn();await new Promise(r=>setImmediate(r));assert.equal(count,1);
 timers[0].fn();await new Promise(r=>setImmediate(r));assert.equal(count,1,'slow requests never overlap');
 finish();await new Promise(r=>setImmediate(r));
 context.document.hidden=true;timers[0].fn();await new Promise(r=>setImmediate(r));assert.equal(count,1);
 context.document.hidden=false;context.eppServiceRetryAt=Date.now()+60000;timers[0].fn();await new Promise(r=>setImmediate(r));assert.equal(count,1);
 context.eppServiceRetryAt=0;timers[0].fn();await new Promise(r=>setImmediate(r));assert.equal(count,2);finish();
 context.eppPoll(()=>{},10000);assert.equal(timers[1].ms,30000);
});
