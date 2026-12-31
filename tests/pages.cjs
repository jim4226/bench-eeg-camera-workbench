// End-to-end checks for the static project site. No device or running backend.
// Add --compare-python to check every reading with the Python estimator.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname,'..','docs');
const types = {'.css':'text/css','.html':'text/html; charset=utf-8','.js':'text/javascript','.mp4':'video/mp4','.vtt':'text/vtt','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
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

async function checkReading(p, touch=false) {
  const aim=p.getByRole('slider',{name:'Sightline'});
  const hold=p.getByRole('slider',{name:'Hold time'});
  const example=name=>p.getByRole('button',{name,exact:true}).click();
  const check=async (...expected)=>{
    assert.deepEqual(await p.locator('.measurements b').allTextContents(),expected);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),p.viewportSize().width);
  };
  await check('Shell A','0.800','Approved A');
  await example('In between');
  await check('Tie','0.000','Unresolved');
  await aim.press('ArrowLeft');
  await check('Shell B','0.014','Unresolved');
  await example('Glance at B');
  await check('Shell B','0.250','Unresolved');
  await hold.press('End');
  await check('Shell B','1.000','Approved B');
  // The server requires strictly greater than 0.35, after rounding to three decimals.
  await aim.fill('0.49');
  await hold.fill('0.6');
  await check('Shell A','0.350','Unresolved');
  await hold.press('ArrowUp');
  await check('Shell A','0.379','Approved A');
  await aim.fill('0.35');
  await hold.fill('0.75');
  await check('Shell A','0.312','Unresolved'); // round(0.3125, 3) in Python
  await example('Steady look');
  await check('Shell A','0.800','Approved A');
  // A pointer anywhere on the plotted line must pick the matching position.
  await aim.scrollIntoViewIfNeeded();
  const graph=await p.locator('.graph').boundingBox();
  const point=[graph.x+.15*graph.width, graph.y+.25*graph.height];
  if(touch)await p.touchscreen.tap(...point);
  else await p.mouse.click(...point);
  assert.ok(Math.abs(Number(await aim.inputValue())+.7)<.02,'Pointer missed shell B');
  assert.equal(await p.locator('#ruling').textContent(),'Approved B');
  assert.equal(await p.locator('.examples [aria-pressed=true]').count(),0);
}

async function comparePython(p) {
  const readings=await p.evaluate(()=>{
    const aim=document.getElementById('sightline'), hold=document.getElementById('holdTime');
    const cells=document.querySelectorAll('.measurements b'), rows=[];
    for(let i=-100;i<=100;i++) {
      aim.value=i/100;
      for(let j=0;j<=40;j++) {
        hold.value=j/20;
        hold.dispatchEvent(new Event('input'));
        rows.push([aim.valueAsNumber,hold.valueAsNumber,...Array.from(cells,c=>c.textContent)]);
      }
    }
    return rows;
  });
  const { execFileSync }=require('node:child_process');
  execFileSync(process.env.PYTHON || 'python',['-B','-m','tests.check_readings'],{
    cwd:path.dirname(root),input:JSON.stringify(readings),stdio:['pipe','inherit','inherit']
  });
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
     await expect('Right side','Shell B');
     await click('#swap');
     await p.waitForFunction(()=>!document.querySelector('#vote').disabled&&document.querySelector('#vote').getAttribute('aria-disabled')!=='true');
     await expect('Left side','Shell B');
     await click('#vote');await expect('Approved A','Approved B');
     await click('#timing');
     await p.waitForSelector('#advance[aria-disabled=false]');
     await click('#advance');await expect('Approved B','Unresolved');
     await click('#advance');await expect('Approved B','Unresolved');
     assert.match(await p.locator('#sample').textContent(),/Fresh reading.*A/);
     await click('#advance');await expect('Approved A','Approved A');
     await click('#follow');await click('#reset');
     await p.getByRole('button',{name:/Select shell A/}).press('Enter');
     await expect('Left side','Shell A');
     await checkReading(p);
     await expect('Left side','Shell A'); // The sightline trial never changes the desk replay.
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
   if(!at) {
     const p=await browser.newPage({viewport:{width:390,height:844},offline:true,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
     p.setDefaultTimeout(9000);
     p.on('pageerror',e=>errors.push(e.message));
     p.on('request',r=>{if(!/^(file|blob|data):/.test(r.url()))errors.push(r.url())});
     p.on('requestfailed',r=>{if(r.url().endsWith('.woff2'))errors.push('Offline font request failed '+r.url())});
     await p.goto(pathToFileURL(path.join(root,'index.html')).href);
     await p.waitForFunction(()=>document.querySelector('video').textTracks[0]?.cues?.length>10);
     assert.ok(await p.evaluate(async()=>{
       await document.fonts.ready;
       return ['Space Grotesk','IBM Plex Mono'].every(family=>Array.from(document.fonts)
         .some(font=>font.family.replaceAll('"','')===family && font.status==='loaded'));
     }),'Offline fonts did not load');
     await checkReading(p,true);
     if(process.argv.includes('--compare-python'))await comparePython(p);
     const home=p.getByRole('link',{name:'Bench home',exact:true});
     assert.equal(await home.evaluate(a=>a.href),pathToFileURL(path.join(root,'index.html')).href);
     await home.tap();
     await p.waitForSelector('#desk');
     await p.close();
     console.log('Local file, offline captions, fonts and touch controls passed');
   }
   assert.deepEqual(errors,[]);
 }finally{await browser.close();server?.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
