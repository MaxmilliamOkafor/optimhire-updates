// E2E: a run whose job page crashes goes on with the next job (static/background/run-keeper.js, 31 Dec 2026).
// Max's batch 521 went silent on job 32 of 50. With 2.13.2 a crashed job page ended the run for good: the
// background wrote "error" and every timer that skips a stuck job had died with the page.
// Three LinkedIn jobs: 1 is sent, 2's page is crashed while it opens, 3 must be sent.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const HTML=fs.readFileSync(path.join(__dirname,'site','linkedin.html'),'utf8'), INFO=JSON.parse(fs.readFileSync(path.join(__dirname,'site','linkedin_info.json')));
const url=i=>`https://www.linkedin.com/jobs/view/1${i}00001/`, puts=[], asked=[], sent={}; let mode='fast', served=0;
const seeker={first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',phone:'+353871234567',country:'Ireland',city:'Dublin',seeker_response:[]};
const ANS=[[/SAP ABAP/,'No'],[/Lisbon/,'No'],[/Dutch/,'None'],[/how many/i,'4 years'],[/./,'Yes']];
const app=i=>({copilot_job_id:String(i),application_id:'A'+i,ats_name:'linkedin',additional_info:INFO,seeker,source:{job_title:'Job '+i,company_name:'Confidential',apply_now_url:url(i)}});
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://'+(q.headers.host||'x')), J=o=>{r.writeHead(200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
  let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
    if(/linkedin/.test(u.hostname)){ if(/flagship/.test(u.pathname)) return J({}); r.writeHead(200,{'content-type':'text/html'}); return r.end(HTML.replace("L('SENT '","fetch('/flagship?'+JSON.stringify(S.v));L('SENT '")); }
    const P=u.pathname; let m;
    if(m=/application\/A(\d)\/status$/.exec(P)){ const b=JSON.parse(t); puts.push({job:+m[1],status:String(b.status),msg:b.status_message,at:Date.now()}); return J({status:1,data:{}}); }
    if(/\/application\/requirements$/.test(P)){ const b=JSON.parse(t), i=+b.application_id.slice(1); asked.push([i,b.requirements.map(x=>x.name)]);
      return J({status:1,data:{...app(i),seeker:{...seeker,seeker_response:b.requirements.map(x=>({q:x.name,type:x.type,a:i===9?null:ANS.find(a=>a[0].test(x.name))[1]}))}}}); }
    if(/\/batches\/5\/action$/.test(P)) return J({status:1,data:{}});
    if(/\/batches\/5$/.test(P)) return J({status:1,data:{id:'5',count:3,job_ids:['1','2','3'],mode,status:'running',progress:{total:3,done:puts.length}}});
    if(/\/candidate\/77\/application$/.test(P)){ const next=[1,2,3].find(i=>i>served); if(!u.searchParams.get('batch_id')||!next||served>puts.length) return J({status:0,message:'waiting',data:{waiting:true}}); served=next;  return J({status:1,data:{...app(next),batch:{batch_id:5,mode}}}); }
    if(/\/candidate\/77$/.test(P)) return J({status:1,data:{...seeker,copilot_status:'PAID',matching_job_count:'9',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
    if(/api\//.test(P)) return J({status:1,data:{}});
    r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title><h1>Search Jobs</h1>');
  });
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_keeper'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:700,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP optimhire.com 127.0.0.1, MAP www.linkedin.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker');
  const Y=Math.floor(Date.now()/1000)+86400;
  await ctx.addCookies([['at','tok','optimhire.com'],['did','77','optimhire.com'],['li_at','x','.www.linkedin.com']].map(([name,value,domain])=>({name,value,domain,path:'/',expires:Y,secure:true})));
  const sp=await ctx.newPage(); await sp.goto(sw.url().split('/static')[0]+'/sidepanel.html'); await sleep(3000);
  const P=await ctx.newPage(); if(process.env.V) P.on('console',m=>/OH-Patch/.test(m.text())&&console.log('  |',m.text().slice(0,200)));
  await P.goto('https://optimhire.com/d/search-jobs'); await sleep(1000);
  await sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id,ohTwoTabs:false}); self.__ohDispatch({action:'START_AUTO_APPLY_BATCH',batchId:'5'});});
  const cdp=await ctx.newCDPSession(P); let at=0;
  for(let n=0;n<480&&puts.length<3;n++){ await sleep(250); if(!at&&puts.length===1&&/view\/12/.test(P.url())){ at=Date.now(); await sleep(1000); cdp.send('Page.crash').catch(()=>{}); } }
  const by=i=>puts.find(p=>p.job===i)||{};
  check(at>0&&by(1).status==='1','the first job is sent, then the page of the second one crashes');
  check(by(2).status==='4'&&/page crashed/.test(by(2).msg||''),`that job is reported as skipped, never as applied (${by(2).status} ${by(2).msg}, ${Math.round((by(2).at-at)/1000)}s after the crash)`);
  check(by(3).status==='1',`the next job is opened and sent (${by(3).status})`);
  check(puts.filter(p=>p.job===2).length===1,'the crashed job is not tried a second time');
  const k=await sw.evaluate(async()=>(await chrome.storage.local.get('ohRunKeeper')).ohRunKeeper).catch(()=>null);
  check(!!k&&k.length===1&&/crashed/.test(k[0].why),`what happened is kept for later (${JSON.stringify(k&&k[0]).slice(0,160)})`);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
