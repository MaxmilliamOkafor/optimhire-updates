// E2E: OptimHire 2.11.10's batch runs (the jobs you tick on optimhire.com) with our own automation (27 Dec 2026).
// 1. The jobs of a batch are the ones you ticked: "Quickest sites first" never swaps them for others.
// 2. Pause: nothing of ours fills or presses anything until Resume.
// 3. Review mode: the form is filled, Submit stays yours and the job is not skipped. Hands-free: sent as before.
// 4. A batch that ends does not start your whole queue. The renamed button ("Start auto-apply") is still known.
// 5. "Current or most recent company?" gets your employer from your CV, never "N/A".
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const FORM=fs.readFileSync(path.join(__dirname,'site','gh_phone.html'),'utf8')
  .replace(/<label for="phone">/,'<label for="employer">Current or most recent company?*</label><input id="employer" name="employer" type="text" required aria-required="true"><label for="phone">');
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://optimhire.com');
  if(u.pathname==='/api/v1/candidate/77/application'){ r.setHeader('content-type','application/json');
    if(u.searchParams.get('batch_id')) return r.end(JSON.stringify({status:1,data:{copilot_job_id:'TICKED',ats_name:'Reed',batch:{batch_id:5,mode:'fast'},source:{job_title:'Analyst',apply_now_url:'https://www.reed.co.uk/jobs/a/9'}}}));
    return r.end(JSON.stringify({status:1,data:{copilot_job_id:'OTHER',ats_name:'Greenhouse',source:{job_title:'Engineer',apply_now_url:'https://job-boards.greenhouse.io/acme/jobs/7'}}})); }
  r.writeHead(200,{'content-type':'text/html'}); r.end(FORM);
});
const COUNT=()=>{ window.__presses=0; document.addEventListener('click',e=>{ const b=e.target&&e.target.closest&&e.target.closest('button[type=submit]'); if(b&&!e.isTrusted) window.__presses++; },true); };
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_batch'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:1100,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1, MAP optimhire.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  await qm.evaluate(()=>{window.__seen=[]; chrome.runtime.onMessage.addListener(m=>{window.__seen.push(m&&(m.action||m.type));});});
  const seen=()=>qm.evaluate(()=>window.__seen);
  const next=q=>sw.evaluate(async q=>{const r=await fetch('https://optimhire.com/api/v1/candidate/77/application'+q); const b=await r.json(); return b.data&&b.data.copilot_job_id;},q);

  // 1. ticked jobs are never swapped
  await set({ohPreferAts:true,ohAutoPressTs:Date.now(),ohAutoApplyEngaged:true,ohAutoApplyEngagedTs:Date.now()}); await sleep(500);
  check(await next('?batch_id=5')==='TICKED','a batch: the job you ticked is applied to, even a Reed one');
  check(await next('?batch_id=5&job_id=9')==='TICKED','…also when the batch starts from one job');

  const CV={url:'x',at:Date.now(),roles:2,profile:{work:[{title:'Engineer',company:'Northwind Ltd',current:true,bullets:[]},{title:'Analyst',company:'Old Co',current:false,bullets:[]}],education:[],skills:[],languages:[],summary:'',contact:{}}};
  const run=(u,x)=>Object.assign({ohAutoTrigger:true,ohAutoApplyEngaged:false,ohCvProfile:CV,isAutoProcessStartJob:true,isAutoApplyPaused:false,
    candidateDetails:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com'},ohMyPhone:'+353 87 123 4567',
    autoApplyState:{isActive:true,statusMessage:'Form filled',progress:95,applicationDetails:{copilot_job_id:'C'+u.slice(-3),source:{apply_now_url:u}}}},x);
  const look=P=>P.evaluate(()=>({first:document.getElementById('first_name').value,phone:document.getElementById('phone').value,employer:document.getElementById('employer').value,presses:window.__presses}));
  const open=async(n,x)=>{const u='https://job-boards.greenhouse.io/acme/jobs/'+n; await set(run(u,x)); const P=await ctx.newPage(); await P.addInitScript(COUNT); await P.goto(u); return P;};

  // 2. paused, then resumed
  let P=await open(201,{isAutoApplyPaused:true,autoApplyBatch:{batch_id:5,mode:'fast'}}); await sleep(15000);
  let s=await look(P);
  check(s.presses===0&&!s.first&&!s.phone,`paused: nothing filled, nothing pressed (${JSON.stringify(s)})`);
  await set({isAutoApplyPaused:false});
  for(let i=0;i<45;i++){ await sleep(1000); s=await look(P); if(s.presses>0) break; }
  check(/87/.test(s.phone)&&s.presses>=1,`resumed, hands-free: filled and sent (${JSON.stringify(s)})`);
  check(s.employer==='Northwind Ltd',`"Current or most recent company?" → the current job on your CV ("${s.employer}")`);
  await P.close();

  // 3. review mode
  const before=(await seen()).filter(a=>a==='AUTO_APPLY_SKIP').length;
  P=await open(202,{autoApplyBatch:{batch_id:6,mode:'review'}}); await sleep(45000);
  s=await look(P);
  check(/87/.test(s.phone)&&!!s.first,`review mode: the form is filled (${JSON.stringify(s)})`);
  check(s.presses===0,'…and Submit is left to you');
  check((await seen()).filter(a=>a==='AUTO_APPLY_SKIP').length===before,'…and the job is not skipped while you read it');
  await P.close();

  // 4. after a batch, OptimHire's Start button is not pressed; after a run of your whole queue that stopped early, it is
  const sp=await ctx.newPage(); await sp.goto(`chrome-extension://${id}/sidepanel.html`); await sleep(2500);
  await sp.evaluate(()=>{ window.__starts=0; const b=document.createElement('button'); b.id='fake-start'; b.innerHTML='<img alt=""><span>Start auto-apply</span>'; b.style.cssText='position:fixed;top:120px;left:20px;width:200px;height:40px';
    b.addEventListener('click',()=>window.__starts++); document.body.appendChild(b); });
  await set({isAutoProcessStartJob:true,autoApplyBatch:{batch_id:7,mode:'fast'},autoApplyState:{isActive:true}}); await sleep(7000);
  await qm.evaluate(()=>new Promise(r=>chrome.storage.local.remove(['autoApplyBatch','autoApplyState'],r))); await set({isAutoProcessStartJob:false}); await sleep(12000);
  check(await sp.evaluate(()=>window.__starts)===0,'the batch ended: your whole queue is not started after it');
  await set({isAutoProcessStartJob:true,autoApplyState:{isActive:true}}); await sleep(8000);
  await qm.evaluate(()=>new Promise(r=>chrome.storage.local.remove(['autoApplyState'],r))); await set({isAutoProcessStartJob:false}); await sleep(12000);
  check(await sp.evaluate(()=>window.__starts)>=1,'a normal run that stopped early: "Start auto-apply" (its new name) is pressed again');
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
