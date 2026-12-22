// E2E: OptimHire works alongside LazyApply, Job Genie and Jobright (22 Dec 2026).
// In Max's 21 Dec LazyApply run, OptimHire pressed Submit on half-filled Ashby, Greenhouse and
// Lever forms that LazyApply was still filling (37 of the 49 early presses LazyApply held).
// 1. A form with a LazyApply run on it (its "Automation In Progress" panel and
//    html[data-lazyapply-run]): during an OptimHire run, OptimHire fills nothing and never presses Submit.
// 2. The same form without LazyApply: OptimHire fills it and presses Submit as before.
// 3. OptimHire takes part in the turn-taking Job Genie and Jobright use (autofill-coordinator):
//    the fields it fills are tagged data-afc-by="optimhire", and the tab says html[data-oh-run].
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const site=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  r.writeHead(200,{'content-type':'text/html'}); r.end(fs.readFileSync(path.join(__dirname,'site','gh_phone.html')));});
const COUNT=()=>{ window.__presses=0; document.addEventListener('click',e=>{ const b=e.target&&e.target.closest&&e.target.closest('button[type=submit]'); if(b&&!e.isTrusted) window.__presses++; },true); };
const LAZY=()=>{ const mark=()=>{ try{ document.documentElement.setAttribute('data-lazyapply-run',String(Date.now())); }catch(_){} };
  mark(); setInterval(mark,1000);
  document.addEventListener('DOMContentLoaded',()=>{ const p=document.createElement('div'); p.id='autoFillTemplate';
    p.style.cssText='position:fixed;bottom:0;right:0;width:200px;height:60px;background:#fff;z-index:99'; p.textContent='Automation In Progress'; document.body.appendChild(p); }); };
(async()=>{
  await new Promise(r=>site.listen(443,r));
  const prof=path.join(__dirname,'profile_coexist'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:1100,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  const run=u=>({ohAutoTrigger:true,ohAutoApplyEngaged:true,ohAutoApplyEngagedTs:Date.now(),candidateDetails:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com'},
    ohMyPhone:'+353 87 123 4567',autoApplyState:{isActive:true,applicationDetails:{copilot_job_id:'C1',source:{apply_now_url:u}}}});
  const look=P=>P.evaluate(()=>({first:document.getElementById('first_name').value,phone:document.getElementById('phone').value,presses:window.__presses,
    ohRun:document.documentElement.getAttribute('data-oh-run'),by:[...document.querySelectorAll('[data-afc-by]')].map(e=>e.id+'='+e.getAttribute('data-afc-by'))}));

  // 1. LazyApply is applying on the form
  const U1='https://job-boards.greenhouse.io/alan/jobs/101';
  await set(run(U1));
  let P=await ctx.newPage(); await P.addInitScript(COUNT); await P.addInitScript(LAZY); await P.goto(U1); await sleep(22000);
  let s=await look(P);
  check(s.presses===0,`LazyApply run on the page: OptimHire never presses Submit (${s.presses} presses)`);
  check(!s.phone&&!s.first,`…and fills nothing (${JSON.stringify({first:s.first,phone:s.phone})})`);
  check(!s.ohRun,'…and does not claim the tab (no data-oh-run)');
  await P.close();

  // 2. the same form without LazyApply: filled and sent, as before
  const U2='https://job-boards.greenhouse.io/alan/jobs/102';
  await set(run(U2));
  P=await ctx.newPage(); await P.addInitScript(COUNT); await P.goto(U2);
  for(let i=0;i<40;i++){ await sleep(1000); s=await look(P); if(s.presses>0) break; }
  check(/87/.test(s.phone),`no other tool: OptimHire fills the form (phone "${s.phone}")`);
  check(s.presses>=1,`…and presses Submit itself (${s.presses})`);
  // 3. turn-taking with Job Genie / Jobright
  check(s.by.some(x=>/=optimhire$/.test(x)),`fields it filled are tagged for the others (${s.by.join(', ')||'none'})`);
  check(Number(s.ohRun)>0,`the tab says OptimHire is applying here (data-oh-run=${s.ohRun})`);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); site.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
