// E2E: assets/wd-bridge.js — the Workday engine's hand inside the page (manifest world MAIN).
// A stand-in Workday page gives its widgets React-style internals (__reactFiber$ / __reactProps$:
// a date field's form controller with setValue + clearFieldErrors, a dropdown holding 250 options
// of which a real popup would render ~10, a search box whose key handler wants keyCode 13).
// The engine's side of the protocol is called from a separate isolated world (CDP), as the
// content script does: attributes + a DOM event are all that cross between the two worlds.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const PAGE=`<!doctype html><html><head><title>Apply</title></head><body>
<div data-automation-id="formField-startDate"><label>From</label>
  <div data-automation-id="dateInputWrapper"><input data-automation-id="dateSectionMonth-input"><input data-automation-id="dateSectionYear-input"></div></div>
<div data-automation-id="formField-country"><label>Country</label><button aria-haspopup="listbox" data-automation-id="countryDropdown">Select One</button></div>
<div data-automation-id="formField-skills"><label>Skills</label><input data-automation-id="searchBox"></div>
<script>
  // React-style internals, as Workday's own widgets carry them (only the page's world sees these).
  const K='$x7q', fib=(el,f)=>{el['__reactFiber'+K]=f; return f;};
  window.T={model:{}, cleared:[], searched:[], nativeKeyCodes:[], picked:null};
  const ctl={value:T.model, setValue({id,value}){ T.model[id]=value; }, clearFieldErrors(id){ T.cleared.push(id); }};
  const provider={memoizedProps:{value:ctl}, return:null};
  const widget={memoizedProps:{metadataId:'startDate', precision:'YYYY-MM'}, return:provider};
  const yr=document.querySelector('[data-automation-id="dateSectionYear-input"]');
  fib(yr,{memoizedProps:{}, return:widget});
  const names=['Select One']; for(let i=0;i<248;i++) names.push('Country '+String(i).padStart(3,'0')); names.splice(120,0,'Ireland');
  const options=names.map((n,i)=>({id:'c'+i, label:n}));
  const btn=document.querySelector('[data-automation-id="countryDropdown"]');
  fib(btn,{memoizedProps:{}, return:{memoizedProps:{options, onChange(e){ const o=options.find(x=>x.id===e.target.value); if(o){ T.picked=o.id; btn.textContent=o.label; } }}, return:null}});
  const sb=document.querySelector('[data-automation-id="searchBox"]');
  sb['__reactProps'+K]={onChange(){}, onKeyDown(e){ if(e.keyCode===13) T.searched.push(e.target.value); }};
  sb.addEventListener('keydown',e=>T.nativeKeyCodes.push(e.keyCode));
</script></body></html>`;

const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  r.writeHead(200,{'content-type':'text/html'}); r.end(PAGE);
});

// The engine's side (mirrors bridgeCall in workday-engine/src/workday/controls.ts).
const CALL=`async (selector, verb, value) => {
  const el = document.querySelector(selector);
  if (document.documentElement.getAttribute("data-oh-wdb") !== "1") return { absent: true };
  const id = Date.now().toString(36) + "." + Math.random();
  el.removeAttribute("data-oh-wdb-res");
  el.setAttribute("data-oh-wdb-req", JSON.stringify({ id, verb, value }));
  el.dispatchEvent(new CustomEvent("oh-wdb", { bubbles: true, composed: true }));
  el.removeAttribute("data-oh-wdb-req");
  for (let i = 0; i < 120; i++) {
    const raw = el.getAttribute("data-oh-wdb-res");
    if (raw) { const r = JSON.parse(raw); if (r.id === id) { el.removeAttribute("data-oh-wdb-res"); return r; } }
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}`;

(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_wdbridge'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP acme.wd1.myworkdayjobs.com 127.0.0.1,MAP jobs.lever.co 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker');
  const page=await ctx.newPage();
  await page.goto('https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Dublin/Engineer_R1/apply/applyManually');
  await sleep(800);
  const cdp=await ctx.newCDPSession(page);
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id, worldName:'oh-probe'});
  const iso=async(expr)=>(await cdp.send('Runtime.evaluate',{contextId:executionContextId, expression:expr, awaitPromise:true, returnByValue:true})).result.value;
  const call=(s,v,val='')=>iso(`(${CALL})(${JSON.stringify(s)},${JSON.stringify(v)},${JSON.stringify(val)})`);
  const T=()=>page.evaluate(()=>window.T);

  check(await page.evaluate(()=>document.documentElement.getAttribute('data-oh-wdb')==='1'&&window.__ohWdBridge===true),'bridge loaded in the page\'s own world on a Workday host, and says so on <html>');
  check(await iso(`typeof document.querySelector('[data-automation-id="dateSectionYear-input"]')['__reactFiber$x7q']`)==='undefined','the extension\'s world cannot see React\'s internals (why the bridge exists)');

  const d=await call('[data-automation-id="dateInputWrapper"]','date','2019-03');
  let t=await T();
  console.log('      date →',JSON.stringify(d),'model',JSON.stringify(t.model));
  check(d&&d.ok&&t.model.startDate==='2019-03'&&t.cleared.includes('startDate'),'date: committed to the field\'s form controller as YYYY-MM (its precision), errors cleared');
  check(await page.evaluate(()=>document.querySelector('[data-automation-id="dateSectionMonth-input"]').value==='3'&&document.querySelector('[data-automation-id="dateSectionYear-input"]').value==='2019'),'date: Month / Year boxes show it too');

  const o=await call('[data-automation-id="countryDropdown"]','options');
  check(o&&o.ok&&o.options.length===249&&o.options.includes('Ireland')&&!o.options.includes('Select One'),`options: the whole list (${o&&o.options&&o.options.length}), not just the rows a popup renders`);
  const s=await call('[data-automation-id="countryDropdown"]','select','Ireland');
  t=await T();
  check(s&&s.ok&&t.picked==='c120'&&await page.evaluate(()=>document.querySelector('[data-automation-id="countryDropdown"]').textContent==='Ireland'),'select: "Ireland" (row 121 of 249) picked through the list\'s own change handler');
  const s2=await call('[data-automation-id="countryDropdown"]','select','Atlantis');
  check(s2&&!s2.ok,'select: an option the list does not have answers ok:false (the engine falls back)');

  await iso(`(()=>{const el=document.querySelector('[data-automation-id="searchBox"]'); const ev=new KeyboardEvent('keydown',{key:'Enter',bubbles:true}); Object.defineProperty(ev,'keyCode',{get:()=>13}); el.dispatchEvent(ev);})()`);
  t=await T();
  check(t.nativeKeyCodes[0]===0,'the old way: keyCode 13 set from the extension\'s world arrives as 0 in the page (Workday\'s search never ran)');
  const q=await call('[data-automation-id="searchBox"]','search','Python');
  t=await T();
  check(q&&q.ok&&t.searched.includes('Python'),'search: "Python" + Enter reached the search box\'s own key handler with keyCode 13');

  const lp=await ctx.newPage(); await lp.goto('https://jobs.lever.co/acme/123/apply'); await sleep(500);
  check(await lp.evaluate(()=>!document.documentElement.hasAttribute('data-oh-wdb')&&!window.__ohWdBridge),'not loaded on other sites');

  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
