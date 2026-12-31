// End-to-end checks for the static project site. No device or Python backend.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname,'..','docs');
const types = {'.css':'text/css','.html':'text/html; charset=utf-8','.js':'text/javascript','.mp4':'video/mp4','.vtt':'text/vtt','.svg':'image/svg+xml','.png':'image/png'};
const at = process.env.BENCH_SITE;

function serve(req, res) {
  const leaf = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!Object.hasOwn(types,path.extname(leaf)) || path.basename(leaf) !== leaf) return res.writeHead(404).end();
  const file = path.join(root,leaf);
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  const size = fs.statSync(file).size;
  const header = {'Content-Type':types[path.extname(file)],'Accept-Ranges':'bytes'};
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const start = range ? Number(range[1]) : 0, end = range && range[2] ? Math.min(Number(range[2]),size-1) : size-1;
  if (start>end) return res.writeHead(416).end();
  if (range) header['Content-Range']='bytes '+start+'-'+end+'/'+size;
  res.writeHead(range ? 206 : 200,{...header,'Content-Length':end-start+1});
  fs.createReadStream(file,{start,end}).pipe(res);
}

(async()=>{
 const server=at ? null : http.createServer(serve);
 if(server) await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base = at || 'http://127.0.0.1:'+server.address().port+'/';
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
 const errors=[];
 try {
   for (const width of [320,390,760,820,1280]) {
     const p=await browser.newPage({viewport:{width,height:840},reducedMotion:width===1280?'no-preference':'reduce'});
     p.setDefaultTimeout(9000);
     p.on('pageerror',e=>errors.push(e.message));
     p.on('response',r=>{if(r.status()>=400)errors.push([r.url(),r.status()])});
     const status=await p.goto(base,{waitUntil:'load',timeout:30000});
     assert.equal(status.status(),200);
     assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
     assert.equal(await p.locator('video track').count(),1);
     if(process.argv.includes('--axe') && [320,1280].includes(width)){
       await p.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
       const issues=await p.evaluate(async()=> (await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target),v.nodes[0].failureSummary]));
       errors.push(...issues);
     }
     const click=s=>p.locator(s).click();
     const expect=async(a,b)=>{
       await p.waitForFunction(([x,y])=>document.querySelector('#mainResult').textContent===x&&document.querySelector('#fixResult').textContent===y,[a,b]);
     };
     await click('#swap');
     await p.waitForFunction(()=>!document.querySelector('#vote').disabled&&document.querySelector('#vote').getAttribute('aria-disabled')!=='true');
     await click('#vote');await expect('Approved A','Approved B');
     await click('#timing');
     await p.waitForSelector('#advance[aria-disabled=false]');
     await click('#advance');await expect('Approved B','Unresolved');
     await click('#advance');await expect('Approved B','Unresolved');
     assert.match(await p.locator('#sample').textContent(),/Fresh reading.*A/);
     await click('#advance');await expect('Approved A','Approved A');
     await click('#follow');await click('#reset');
     if([390,1280].includes(width)){
       await click('[data-start="31"]');
       await p.waitForFunction(()=>{const v=document.querySelector('video');return v.currentTime>31&&!v.paused&&v.textTracks[0]?.cues?.length>10});
       await p.locator('video').evaluate(v=>v.pause());
       assert.equal(await p.locator('.chapters [aria-current]').getAttribute('data-start'),'31');
     }
     if (!process.argv.includes('--no-record')) {
       await click('a.openbook');
       await p.waitForURL('**/record.html');
       assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
       for(const [score,decision] of [[20,'challenged'],[50,'proposed'],[85,'merged']]){
         await click('[data-score="'+score+'"]');
         const state=await p.locator('#commits .commit .tag').first().textContent();
         assert.equal(state.toLowerCase().trim(), decision);
       }
       const count=await p.locator('#commits .commit').count();
       await p.fill('#ask-input','What changed?');
       await click('#ask-send');await p.waitForSelector('#answer');
       assert.equal(await p.locator('#commits .commit').count(),count);
       await p.getByRole('link',{name:'Back to Bench',exact:true}).click();
       await p.waitForSelector('#desk');
     }
     console.log('Passed at '+width+'px');
     await p.close();
   }
   assert.deepEqual(errors,[]);
 }finally{await browser.close();server?.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
