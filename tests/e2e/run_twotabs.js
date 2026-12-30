// E2E: LinkedIn in one tab, ATS sites in another, at the same time (30 Dec 2026; two-tabs.js, index.lane.js, lane-storage.js).
// 1. "Start both tabs": the first tab gets only LinkedIn jobs, the second only ATS jobs, Greenhouse first, from the saved search.
// 2. Each keeps its own job, result and count; the second tab's form is filled and sent; its page never sees the first tab's run.
// 3. One confirmation reported twice counts once (it was booked on the next job, which was never sent).
// 4. Stopping stops both. The first run ending leaves the second going.
// 5. A batch from optimhire.com: total = the batch, a second tab with as many ATS jobs; a batch that dies part-way is taken up again.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const FORM=fs.readFileSync(path.join(__dirname,'site','gh_phone.html'),'utf8');
const URLS={linkedin:i=>'https://www.linkedin.com/jobs/view/'+(1000+i)+'/',greenhouse:i=>'https://job-boards.greenhouse.io/acme/jobs/'+(2000+i),ashby:i=>'https://jobs.ashbyhq.com/acme/'+i};
const JOBS=[]; Object.keys(URLS).forEach((k,n)=>{for(let i=1;i<=(k==='ashby'?3:25);i++)JOBS.push({id:String((n+1)*1000+i),job_title:k+' job '+i,jobsite:k,is_closed:'0',apply_now_url:URLS[k](i)});});
let flaked=false;                                      // the real list is sometimes empty once (SmartRecruiters, 30 Dec)
let puts=[], asked=[], plain=0, actions=[], listReqs=[]; const done=new Set();
const batch={id:'5',count:4,job_ids:['1021','1022','1023','2020'],mode:'fast',status:'running'}, bs={}; batch.job_ids.forEach(j=>bs[j]='pending');
const prog=()=>({total:4,done:batch.job_ids.filter(j=>bs[j]!=='pending'&&bs[j]!=='sent').length});
const app=j=>({copilot_job_id:j.id,application_id:'A'+j.id,ats_name:j.jobsite,additional_info:[],seeker:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',phone:'+353871234567'},source:{job_title:j.job_title,company_name:'Acme',apply_now_url:j.apply_now_url}});
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://'+(q.headers.host||'x')), J=(o,s)=>{r.writeHead(s||200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
  let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
    if(!/optimhire\.com/.test(u.hostname)){ r.writeHead(200,{'content-type':'text/html'}); return r.end(/greenhouse/.test(u.hostname)?FORM:'<!doctype html><title>Job</title><h1>'+u.pathname+'</h1>'); }
    const P=u.pathname;
    if(/\/my_job\//.test(P)) return J({data:[{developer_id:'77',location_keyword:'[]',filters:{jobsite_desktop:['linkedin','workday'],career_jobsite_desktop:1,search_keywords:['pre-sales'],location_keywords:[{name:'Dublin, Ireland',place_id:'D'}]}}]});
    if(/getJobSiteList$/.test(P)) return J({data:{job_site_groups:[{is_career:1,sites:['greenhouse','ashby']}]}});
    if(/matchingJobs$/.test(P)){ const b=JSON.parse(t), s=b.matching_job_filter.filters.jobsite_desktop; listReqs.push(b); const l=JOBS.filter(j=>s.includes(j.jobsite)&&!done.has(j.id)), n=(b.pageIndex-1)*20; if(s.includes('greenhouse')&&!flaked){ flaked=true; return J({status:true,count:l.length,allData:[]}); } return J({status:true,count:l.length,allData:l.slice(n,n+20)}); }
    let m=/\/candidate\/77\/application\/([^/]+)\/status$/.exec(P);
    if(m){ const b=JSON.parse(t), id=m[1].slice(1); puts.push({app:m[1],status:String(b.status),msg:b.status_message}); if(String(b.status)==='1')done.add(id); if(bs[id])bs[id]='done'+b.status; return J({status:1,data:{}}); }
    if(P==='/api/v1/candidate/77/application'){ const id=u.searchParams.get('job_id');
      if(u.searchParams.get('batch_id')){ if(batch.job_ids.some(j=>bs[j]==='sent')) return J({status:0,message:'waiting',data:{waiting:true}},404); const n=batch.job_ids.find(j=>bs[j]==='pending'); if(!n) return J({status:0,message:'All jobs were sent',data:{waiting:true}},404);
        bs[n]='sent'; return J({status:1,data:Object.assign(app(JOBS.find(j=>j.id===n)),{batch:{batch_id:5,mode:'fast'}})}); }
      if(!id){ plain++; return J({status:1,data:app(JOBS[0])}); }                       // the real server: LinkedIn, whatever job site was asked for
      asked.push(id); return J({status:1,data:app(JOBS.find(j=>j.id===id))}); }
    if(/\/batches\/5\/action$/.test(P)){ actions.push(JSON.parse(t).action); return J({status:1,data:{}}); }
    if(/\/batches\/5$/.test(P)) return J({status:1,data:Object.assign({},batch,{status:batch.status==='paused'?'paused':prog().done<4?'running':'complete',progress:prog()})});
    if(P==='/api/v1/candidate/77') return J({status:1,data:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',copilot_status:'PAID',matching_job_count:'476',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
    if(/\/api\//.test(P)) return J({status:1,data:{}});
    r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title><h1>Search Jobs</h1>');
  });
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_twotabs'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:420,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP optimhire.com 127.0.0.1, MAP www.linkedin.com 127.0.0.1, MAP job-boards.greenhouse.io 127.0.0.1, MAP jobs.ashbyhq.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  if(process.env.SWLOG) sw.on('console',m=>console.log('   sw|',m.text().slice(0,220)));
  const Y=Math.floor(Date.now()/1000)+86400;
  await ctx.addCookies([['at','tok','optimhire.com'],['did','77','optimhire.com'],['li_at','x','.www.linkedin.com']].map(([name,value,domain])=>({name,value,domain,path:'/',expires:Y,secure:true})));
  const sp=await ctx.newPage(); await sp.goto(`chrome-extension://${id}/sidepanel.html`); await sleep(3500);
  const get=k=>sp.evaluate(k=>new Promise(r=>chrome.storage.local.get(k,r)),k), set=o=>sp.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  const st=()=>sw.evaluate(()=>JSON.parse(JSON.stringify(self.__ohTwoTabsState())));
  const until=async(f,s)=>{for(let i=0;i<s*4;i++){try{const v=await f(); if(v)return v;}catch(e){} await sleep(250);} return null;};
  if(process.env.SWLOG) await set({ohDebugEnabled:true,ohDebugUntil:Date.now()+9e6});
  const dump=async()=>{ if(!process.env.SWLOG)return; await sleep(2500); const d=await get(['ohBgLog','ohJobTab','copilotTabId']); console.log(ctx.pages().map(p=>p.url()).join('\n'),JSON.stringify([d.ohJobTab,d.copilotTabId])); d.ohBgLog.slice(-260).forEach(l=>/keepAlive|PostHog/.test(l.msg)||console.log('  |',new Date(l.ts).toISOString().slice(14,23),l.msg.slice(0,200))); };
  const page=re=>ctx.pages().find(p=>re.test(p.url()));
  // a message from the page's own content script (isolated world)
  const ISO=new Map();
  const say=async(P,expr)=>{ let c=ISO.get(P); if(!c){ const s=await ctx.newCDPSession(P); c={s,ctxs:[]}; s.on('Runtime.executionContextsCleared',()=>c.ctxs=[]); s.on('Runtime.executionContextCreated',e=>c.ctxs.push(e.context)); await s.send('Runtime.enable'); ISO.set(P,c); await sleep(200); }
    const x=c.ctxs.filter(k=>String(k.origin||'').includes(id)||/OptimHire/.test(k.name)).pop(); const v=await c.s.send('Runtime.evaluate',{expression:expr,contextId:x.id,awaitPromise:true,returnByValue:true}); return v.result.value; };
  const success=(P,m)=>say(P,`chrome.runtime.sendMessage({type:'COMPLEX_FORM_SUCCESS',message:${JSON.stringify(m)}}).catch(()=>{}),1`);

  // 1. start both, from the panel's button
  const btn=await sp.evaluate(()=>{const b=document.getElementById('oh-qc-two-btn'); return b&&b.getClientRects().length?b.textContent:'';});
  check(/Start both tabs/.test(btn),`the panel has the button ("${btn}")`);
  await sp.evaluate(()=>document.getElementById('oh-qc-two-btn').click());
  const LI=await until(()=>page(/linkedin\.com\/jobs\/view/),25), GH=await until(()=>page(/greenhouse\.io\/acme\/jobs/),25);
  check(!!LI&&!!GH,`two tabs at once: ${LI&&LI.url()} and ${GH&&GH.url()}`);
  if(!LI||!GH){ console.log(JSON.stringify(await st())); console.log(await sp.evaluate(()=>document.getElementById('oh-qc-two-note').textContent)); throw new Error('no tabs'); }
  let s=await st(); const li1=LI.url(), gh1=GH.url();
  check(plain===0,`OptimHire's own next-job request, which ignores the job site, is not used (${plain})`);
  check(/pre-sales/.test(listReqs[0].matching_job_filter.search_keyword)&&/"IE"/.test(listReqs[0].matching_job_filter.location_keyword),'the jobs come from your saved search: keywords and places with their country');
  const mine=await get(['autoApplyState','L2:autoApplyState']);
  check(/linkedin/.test(JSON.stringify(mine.autoApplyState))&&/greenhouse/.test(JSON.stringify(mine['L2:autoApplyState'])),'each run has its own state');
  const seen=await until(()=>say(GH,`chrome.storage.local.get(['autoApplyState','copilotTabId','candidateDetails']).then(d=>JSON.stringify([d.autoApplyState&&d.autoApplyState.applicationDetails.source.apply_now_url,!!d.copilotTabId,d.candidateDetails&&d.candidateDetails.first_name]))`),8);
  check(seen===JSON.stringify([gh1,true,'Maxmilliam']),`the ATS page reads its own job, and your profile as before (${seen})`);
  const seenL=await say(LI,`chrome.storage.local.get(['autoApplyState']).then(d=>d.autoApplyState.applicationDetails.source.apply_now_url)`);
  check(seenL===li1,'the LinkedIn page reads the LinkedIn job');
  // 2. the ATS tab fills its form by itself
  const filled=await until(()=>GH.url()===gh1&&GH.evaluate(()=>{const v=document.getElementById('first_name').value,p=document.getElementById('phone').value;return v&&/87/.test(p)?v+' '+p:'';}),60);
  check(!!filled,`the ATS tab's form is filled while LinkedIn is open in the other (${filled})`);
  // 3. one confirmation, reported twice, a moment apart
  puts=[]; success(LI,'successMessage'); await sleep(1200);                    // the gap that booked it on the next job before 2.13.0 await success(LI,'Your application was sent to Acme').catch(()=>{});
  await until(()=>LI.url()!==li1,20); await sleep(1500);
  const ok=puts.filter(p=>p.status==='1');
  check(ok.length===1&&ok[0].app==='A1001',`one LinkedIn confirmation reported twice: one job marked applied (${ok.map(p=>p.app)})`);
  check(LI.url()===URLS.linkedin(2),`…then the next LinkedIn job, one at a time (${LI.url()})`);
  check(GH.url()===gh1,'the ATS tab stayed on its own job meanwhile');
  puts=[]; await success(GH,'Application submitted'); await until(()=>GH.url()!==gh1,20); await sleep(800);
  check(puts.length===1&&puts[0].app==='A2001'&&GH.url()===URLS.greenhouse(2)&&LI.url()===URLS.linkedin(2),`the ATS tab's result goes to its own job and moves only that tab (${JSON.stringify(puts)})`);
  s=await st(); check(s.counts.first.submitted===1&&s.counts.second.submitted===1,`counts per tab (${JSON.stringify(s.counts)})`);
  await sleep(6000);
  const row=await sp.evaluate(()=>['first','second'].map(x=>document.getElementById('oh-qc-two-'+x).innerText.replace(/\s+/g,' ')).concat(document.getElementById('oh-qc-two-btn').textContent));
  check(/LinkedIn tab 1 done 1 submitted/.test(row[0])&&/ATS tab 1 done 1 submitted/.test(row[1])&&row[2]==='Stop both tabs',`the panel shows both (${row.join(' | ')})`);
  if(process.env.SHOT){ await sp.evaluate(()=>{const c=document.getElementById('oh-queue-card'); if(!c.classList.contains('qc-open'))c.querySelector('.qc-head').click();}); await sleep(700); await sp.screenshot({path:process.env.SHOT}); }
  // 4. the first run ends: the second carries on; then Stop stops both
  await LI.close(); await sleep(2500); s=await st();
  check(s.lane.on&&!GH.isClosed()&&!!(await get('L2:isAutoProcessStartJob'))['L2:isAutoProcessStartJob'],'closing the LinkedIn tab leaves the ATS tab working');
  puts=[]; success(GH,'Application submitted'); await until(()=>GH.url()===URLS.greenhouse(3),20);
  check(GH.url()===URLS.greenhouse(3),`…and it goes on to the next job (${GH.url()})`);
  await sp.evaluate(()=>{const b=document.getElementById('oh-qc-two-btn'); b.disabled=false; b.click();}); await sleep(3000); s=await st();
  check(!s.lane.on&&GH.isClosed()&&!(await get('L2:autoApplyState'))['L2:autoApplyState'],'Stop ends it, closes the ATS tab and clears its state');
  // 5. a batch started on optimhire.com
  asked=[]; await set({ohRunStats:null}); const OH=await ctx.newPage(); await OH.goto('https://optimhire.com/d/search-jobs'); await sleep(1500);
  const oh=await sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id}); self.__ohDispatch({action:'START_AUTO_APPLY_BATCH',batchId:'5'}); return t.id;});
  await until(()=>/linkedin/.test(OH.url()),20); const G2=await until(()=>page(/greenhouse\.io/),20); s=await st();
  check(OH.url()===URLS.linkedin(21)&&s.run.mode==='batch'&&s.run.total===4&&s.lane.cap===4&&!!G2,`a batch of 4 runs as you made it, with a second tab for up to 4 ATS jobs (${OH.url()}, ${G2&&G2.url()}, of ${s.run.total}/${s.lane.cap})`);
  // it dies on job 1 without a result
  puts=[]; await sw.evaluate(()=>chrome.storage.local.set({isAutoProcessStartJob:false,isManuallyStartJob:false}).then(()=>chrome.storage.local.remove(['autoApplyState','autoApplyBatch','copilotTabId'])));
  const back=await until(()=>OH.url()===URLS.linkedin(22),25);
  check(!!back&&puts.some(p=>p.app==='A1021'&&p.status==='2'),`a batch that stops part-way reports the lost job and goes on with the next (${OH.url()}, ${JSON.stringify(puts)})`);
  const rb=await until(async()=>{const v=await sp.evaluate(()=>document.getElementById('oh-qc-two-first').innerText.replace(/\s+/g,' ')); return /1 of 4 done/.test(v)&&v;},7);
  check(/^Your batch 1 of 4 done/.test(rb||''),`its total is the batch, not all 476 matches (${rb})`);
  if(bad&&process.env.SWLOG){ await dump(); process.exit(3); }
  success(OH,'sent'); await until(()=>OH.url()===URLS.linkedin(23),20); success(OH,'sent'); await until(()=>/greenhouse/.test(OH.url()),20);
  const g=OH.url(); check(g===URLS.greenhouse(20)&&!asked.includes('2020'),`the batch's own ATS job is not given to the second tab too (${g}; second tab: ${asked})`);
  await success(OH,'sent'); await sleep(6000); s=await st();
  check(s.counts.first.done===4&&s.counts.first.submitted===3&&s.counts.first.error===1,`batch: 3 sent, 1 not sent, 4 of 4 (${JSON.stringify(s.counts.first)})`);
  check(s.lane.on,'the ATS tab goes on after the batch is through');
  await sw.evaluate(()=>chrome.storage.local.set({ohAutomationDisabled:true})); await sleep(2500); s=await st();
  check(!s.lane.on,'Autofill off stops it');
  // 6. a batch the server paused while the panel still says "running": the button starts anyway
  await sw.evaluate(()=>chrome.storage.local.set({ohAutomationDisabled:false})); await sleep(1500); batch.status='paused'; bs['1021']='pending';
  const dead=await ctx.newPage(); await dead.goto('https://optimhire.com/d/search-jobs'); await sleep(1000);
  await sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id,isAutoProcessStartJob:true,autoApplyBatch:{batch_id:5,mode:'fast'}});}); await sleep(800);
  const n0=ctx.pages().length; await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_START'},r))).then(r=>check(r&&r.ok===true,`a batch that is already paused does not block "Start both tabs" (${JSON.stringify(r)})`));
  s=await st(); check(s.run.mode==='both'&&s.lane.on&&ctx.pages().length>=n0+2,'…both tabs open');
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_STOP'},r)));
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
