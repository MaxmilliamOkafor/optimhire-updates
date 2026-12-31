// E2E: the Easy Apply questions that were skipped in batch 535 (31 Dec 2026): notice period in weeks, driving licence, visa expiry,
// the dates of a job in LinkedIn's work history, a consent box LinkedIn only asks for after Next; and a false "Missing Questions".
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const until0=async(f,s)=>{for(let i=0;i<s*4&&!f();i++)await sleep(250);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const HTML=fs.readFileSync(path.join(__dirname,'site','linkedin.html'),'utf8'), INFO=JSON.parse(fs.readFileSync(path.join(__dirname,'site','linkedin_info.json')));
const url=i=>`https://www.linkedin.com/jobs/view/${i}000001/`, puts=[], asked=[], sent={}; let mode='fast', served=0;
const seeker={first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',phone:'+353871234567',notice_period_in_days:30,country:'Ireland',city:'Dublin',seeker_response:[]};
const ANS=[[/Mendix/,'0'],[/SAP ABAP/,'No'],[/Lisbon/,'No'],[/Dutch/,'None'],[/how many/i,'4 years'],[/./,'Yes']];
const app=i=>({copilot_job_id:String(i),application_id:'A'+i,ats_name:'linkedin',additional_info:INFO,seeker,source:{job_title:'Job '+i,company_name:'Confidential',apply_now_url:url(i)}});
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://'+(q.headers.host||'x')), J=o=>{r.writeHead(200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
  let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
    if(/linkedin/.test(u.hostname)){ if(/flagship/.test(u.pathname)) return J({}); r.writeHead(200,{'content-type':'text/html'}); return r.end(HTML.replace("L('SENT '","fetch('/flagship?'+JSON.stringify(S.v));L('SENT '")); }
    const P=u.pathname; let m;
    if(m=/application\/A(\d)\/status$/.exec(P)){ const b=JSON.parse(t); puts.push({job:+m[1],status:String(b.status),msg:b.status_message,at:Date.now()}); return J({status:1,data:{}}); }
    if(/\/application\/requirements$/.test(P)){ const b=JSON.parse(t), i=+b.application_id.slice(1); asked.push([i,b.requirements.map(x=>x.name)]);
      return J({status:1,data:{...app(i),seeker:{...seeker,seeker_response:b.requirements.map(x=>({q:x.name,type:x.type,a:null}))}}}); }
    if(/\/batches\/5\/action$/.test(P)) return J({status:1,data:{}});
    if(/\/batches\/5$/.test(P)) return J({status:1,data:{id:'5',count:2,job_ids:['6','1'],mode,status:'running',progress:{total:2,done:puts.length}}});
    if(/\/candidate\/77\/application$/.test(P)){ const next=[6,1].find(i=>i!==served); if(!u.searchParams.get('batch_id')||!next||(served&&puts.length<1)||puts.length>1) return J({status:0,message:'waiting',data:{waiting:true}}); served=next; return J({status:1,data:{...app(next),batch:{batch_id:5,mode}}}); }
    if(/\/candidate\/77$/.test(P)) return J({status:1,data:{...seeker,copilot_status:'PAID',matching_job_count:'9',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
    if(/api\//.test(P)) return J({status:1,data:{}});
    r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title><h1>Search Jobs</h1>');
  });
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_lirefused'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:700,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP optimhire.com 127.0.0.1, MAP www.linkedin.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker');
  const Y=Math.floor(Date.now()/1000)+86400;
  await ctx.addCookies([['at','tok','optimhire.com'],['did','77','optimhire.com'],['li_at','x','.www.linkedin.com']].map(([name,value,domain])=>({name,value,domain,path:'/',expires:Y,secure:true})));
  const sp=await ctx.newPage(); await sp.goto(sw.url().split('/static')[0]+'/sidepanel.html'); await sleep(3000);
  const P=await ctx.newPage(); if(process.env.V) P.on('console',m=>/OH-Patch/.test(m.text())&&console.log('  |',m.text().slice(0,200)));
  await P.goto('https://optimhire.com/d/search-jobs'); await sleep(1000);
  await sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id,ohTwoTabs:false,ohCvProfile:{url:'x',at:Date.now(),roles:2,profile:{work:[{company:'Accenture',title:'Solutions Architect',start:'2021-04',end:'2022-07'},{company:'Citigroup',title:'Data Analyst',start:'2019-05',end:'2021-03'}],education:[]}}}); self.__ohDispatch({action:'START_AUTO_APPLY_BATCH',batchId:'5'});});
  const S=()=>P.evaluate(()=>window.S&&JSON.parse(JSON.stringify(S))).catch(()=>null), last={}, start={};
  const watch=async(i,secs)=>{ for(let n=0;n<secs*4;n++){ const m=P.url().match(/view\/(\d)/); if(m){ const k=+m[1]; start[k]=start[k]||Date.now(); const s=await S(); if(s) last[k]=s; } if(puts.some(p=>p.job===i)) break; await sleep(250); } return puts.find(p=>p.job===i)||{}; };
  const took=(i,p)=>Math.round((p.at-start[i])/1000);
  await until0(()=>/view\/6/.test(P.url()),40); await sleep(2500);
  // OptimHire's own page checker calls the half-filled form "Missing Questions" (batch 535, jobs 34-36)
  const s=await ctx.newCDPSession(P), cs=[]; s.on('Runtime.executionContextCreated',e=>cs.push(e.context)); await s.send('Runtime.enable');
  for(let n=0;n<80&&!((await S())||{}).page;n++) await sleep(100);
  for(const x of cs.filter(k=>/OptimHire/.test(k.name)||/chrome-extension/.test(k.origin||''))) await s.send('Runtime.evaluate',{contextId:x.id,expression:"chrome.runtime.sendMessage({type:'COMPLEX_FORM_ERROR',errorType:'missing-questions',message:'Required fields are missing or invalid',url:location.href}),window.__ohLi?'li':'none'"}).then(r=>console.log('  context',r.result.value)).catch(()=>{});
  const p=await watch(6,80), v=(last[6]||{}).v||{}, asks=asked.flatMap(a=>a[1]);
  check(p.status==='1'&&last[6].sent,`a false "Missing Questions" while the form is being answered: the job is still sent (status ${p.status} ${p.msg}, ${took(6,p)}s)`);
  check(v.notice==='4',`notice period in weeks: 4 (${v.notice})`);
  check(v.lic==='Yes',`driving licence, as in your profile (${v.lic})`);
  check(v.visa==='N/A',`visa expiry: N/A for a citizen (${v.visa})`);
  check(v.fm==='4'&&v.fy==='2021',`"From" of the Accenture job LinkedIn left open: April 2021, from the CV (${v.fm}/${v.fy})`);
  check(v.gdpr==='ticked'&&v.news!=='ticked',`the consent LinkedIn insisted on is ticked, the newsletter is not (${v.gdpr}, ${v.news||'no'})`);
  check(puts.filter(x=>x.job===6).length===1,`one result for the job (${JSON.stringify(puts)})`);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); if(bad)console.log((last[6]||{}).log,asks); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
