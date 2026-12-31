// E2E: LinkedIn's daily Easy Apply limit in the middle of a batch (31 Dec 2026, batch 535: it stopped at 38 of 50,
// said "paused", and every Resume stopped again). The limit window is LinkedIn's own markup.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const LIMIT=fs.readFileSync(path.join(__dirname,'site','linkedin_limit.html'),'utf8');
const LIPAGE='<!doctype html><meta charset=utf-8><title>Job</title><main><h1>Security Engineer</h1><button aria-label="Easy Apply to this job" onclick="window.n=(window.n||0)+1;if(!document.getElementById(\'z\').innerHTML)setTimeout(()=>{document.getElementById(\'z\').innerHTML=document.getElementById(\'t\').innerHTML},400)">Easy Apply</button></main><div id=z></div><template id=t>'+LIMIT+'</template>';
let limitOn=false;
const FORM=fs.readFileSync(path.join(__dirname,'site','gh_phone.html'),'utf8');
const URLS={linkedin:i=>'https://www.linkedin.com/jobs/view/'+(1000+i)+'/',greenhouse:i=>'https://job-boards.greenhouse.io/acme/jobs/'+(2000+i),ashby:i=>'https://jobs.ashbyhq.com/acme/'+i};
const JOBS=[]; Object.keys(URLS).forEach((k,n)=>{for(let i=1;i<=(k==='ashby'?3:25);i++)JOBS.push({id:String((n+1)*1000+i),job_title:k+' job '+i,jobsite:k,is_closed:'0',apply_now_url:URLS[k](i)});});
let flaked=false;                                      // the real list is sometimes empty once (SmartRecruiters, 30 Dec)
let puts=[], asked=[], plain=0, actions=[], listReqs=[]; const done=new Set();
const batch={id:'5',count:6,job_ids:['1021','1022','2020','1023','1024','2021'],mode:'fast',status:'running'}, bs={}; batch.job_ids.forEach(j=>bs[j]='pending');
const prog=()=>({total:6,done:batch.job_ids.filter(j=>bs[j]!=='pending'&&bs[j]!=='sent').length});
const app=j=>({copilot_job_id:j.id,application_id:'A'+j.id,ats_name:j.jobsite,additional_info:[],seeker:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',phone:'+353871234567'},source:{job_title:j.job_title,company_name:'Acme',apply_now_url:j.apply_now_url}});
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://'+(q.headers.host||'x')), J=(o,s)=>{r.writeHead(s||200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
  let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
    if(!/optimhire\.com/.test(u.hostname)){ r.writeHead(200,{'content-type':'text/html'}); return r.end(/linkedin/.test(u.hostname)&&limitOn?LIPAGE:/greenhouse/.test(u.hostname)?FORM:'<!doctype html><title>Job</title><h1>'+u.pathname+'</h1>'); }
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
    if(/\/batches\/5$/.test(P)) return J({status:1,data:Object.assign({},batch,{status:batch.status==='paused'?'paused':prog().done<6?'running':'complete',progress:prog()})});
    if(P==='/api/v1/candidate/77') return J({status:1,data:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',copilot_status:'PAID',matching_job_count:'476',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
    if(/\/api\//.test(P)) return J({status:1,data:{}});
    r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title><h1>Search Jobs</h1>');
  });
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_limit'); fs.rmSync(prof,{recursive:true,force:true});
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


  const ok=async(P,re)=>{ await success(P,'sent'); return until(()=>re.test(P.url()),25); };
  // 1. a batch: job 1 goes, on job 2 LinkedIn shows its limit window
  const OH=await ctx.newPage(); await OH.goto('https://optimhire.com/d/search-jobs'); await sleep(1500);
  const start=()=>sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id}); self.__ohDispatch({action:'START_AUTO_APPLY_BATCH',batchId:'5'}); return t.id;});
  await start(); await until(()=>OH.url()===URLS.linkedin(21),25); await until(async()=>(await st()).lane.on,20);
  limitOn=true; puts=[]; await ok(OH,/view\/1022/); const t1=Date.now();
  const moved=await until(()=>OH.url()===URLS.greenhouse(20),60);
  check(!!moved,`LinkedIn's limit on job 2: the batch goes on with its next job site by itself, ${Math.round((Date.now()-t1)/1000)}s (${OH.url()})`);
  const of=n=>puts.filter(p=>p.app==='A'+n);
  check(of(1022).length===1&&of(1022)[0].status==='4'&&/limit/.test(of(1022)[0].msg),`…job 2 reported once, as put aside, never as applied (${JSON.stringify(of(1022))})`);
  let s=await st(); check(s.lane.on&&!!s.lane.tab,'…the ATS tab keeps going');
  check((await get('isAutoProcessStartJob')).isAutoProcessStartJob===true,'…the run was never stopped');
  await sleep(5500); const row=await sp.evaluate(()=>document.getElementById('oh-qc-two-first').innerText.replace(/\s+/g,' '));
  check(/daily Easy Apply limit is reached/.test(row),`the panel says why (${row})`);
  const seen=[]; OH.on('framenavigated',f=>{if(f===OH.mainFrame())seen.push(f.url());});
  await ok(OH,/2021$/);
  check(OH.url()===URLS.greenhouse(21)&&!seen.some(x=>/linkedin/.test(x)),`its two other LinkedIn jobs are not opened at all (${seen})`);
  check([1023,1024].every(n=>of(n).length===1&&of(n)[0].status==='4'),`…and are reported as put aside (${JSON.stringify([of(1023),of(1024)])})`);
  await success(OH,'sent'); await sleep(7000); s=await st();
  check(s.counts.first.done===6&&s.counts.first.submitted===3&&s.counts.first.skipped===3&&prog().done===6,`the batch reaches 6 of 6: 3 sent, 3 kept for later (${JSON.stringify(s.counts.first)})`);
  const L=(await get('ohLiLater')).ohLiLater||[]; check(L.map(x=>x.id).sort().join()==='1022,1023,1024',`the three LinkedIn jobs are remembered (${L.map(x=>x.id)})`);
  // 2. Start both while the limit holds: both tabs on ATS jobs, never the same one
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_STOP'},r))); await sleep(2500); asked=[];
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_START'},r)));
  await until(()=>asked.length>=2,25); await sleep(1500);
  check(asked.length>=2&&asked.every(x=>/^[23]/.test(x))&&new Set(asked).size===asked.length,`Start both under the limit: ATS jobs in both tabs, all different (${asked})`);
  // 3. the limit is over: the put-aside jobs come first
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_STOP'},r))); await sleep(2500); limitOn=false; asked=[];
  await sw.evaluate(()=>self.__ohTwoTabsState&&self.__ohLimitOver&&self.__ohLimitOver());
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_START'},r)));
  const li=await until(()=>asked.find(x=>/^1/.test(x)),25); check(li==='1022',`when LinkedIn allows it again the jobs put aside come first (${li})`);
  await sp.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_TWO_STOP'},r)));
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
