// E2E: LinkedIn Easy Apply with screening questions (assets/li-easy.js, 31 Dec 2026).
// In Max's run of 30 Dec every Easy Apply job with questions sat until the 3-minute limit: two parts of
// OptimHire pressed Next at once and the questions were never read, and Job Genie's mark on LinkedIn
// pages kept OptimHire off the form. The page is LinkedIn's own markup (jobs/view/4505094371), the
// site instructions are the ones OptimHire's server sends for LinkedIn. One batch, five jobs:
// 1 no questions; 2 five questions with Job Genie's mark up; 3 location list, middle name, numbers, a
// dropdown; 4 the server has no answer: skipped within seconds, question named; 5 "review": stops at Submit.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const HTML=fs.readFileSync(path.join(__dirname,'site','linkedin.html'),'utf8'), INFO=JSON.parse(fs.readFileSync(path.join(__dirname,'site','linkedin_info.json')));
const url=i=>`https://www.linkedin.com/jobs/view/${i}000001/`, puts=[], asked=[], sent={}; let mode='fast', served=0;
const seeker={first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',phone:'+353871234567',country:'Ireland',city:'Dublin',seeker_response:[]};
const ANS=[[/Mendix/,'0'],[/SAP ABAP/,'No'],[/Lisbon/,'No'],[/Dutch/,'None'],[/how many/i,'4 years'],[/./,'Yes']];
const app=i=>({copilot_job_id:String(i),application_id:'A'+i,ats_name:'linkedin',additional_info:INFO,seeker,source:{job_title:'Job '+i,company_name:'Confidential',apply_now_url:url(i)}});
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://'+(q.headers.host||'x')), J=o=>{r.writeHead(200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
  let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
    if(/linkedin/.test(u.hostname)){ if(/flagship/.test(u.pathname)) return J({}); r.writeHead(200,{'content-type':'text/html'}); return r.end(HTML.replace("L('SENT '","fetch('/flagship?'+JSON.stringify(S.v));L('SENT '")); }
    const P=u.pathname; let m;
    if(m=/application\/A(\d)\/status$/.exec(P)){ const b=JSON.parse(t); puts.push({job:+m[1],status:String(b.status),msg:b.status_message,at:Date.now()}); return J({status:1,data:{}}); }
    if(/\/application\/requirements$/.test(P)){ const b=JSON.parse(t), i=+b.application_id.slice(1); asked.push([i,b.requirements.map(x=>x.name)]);
      return J({status:1,data:{...app(i),seeker:{...seeker,seeker_response:b.requirements.map(x=>({q:x.name,type:x.type,a:i===4?null:ANS.find(a=>a[0].test(x.name))[1]}))}}}); }
    if(/\/batches\/5\/action$/.test(P)) return J({status:1,data:{}});
    if(/\/batches\/5$/.test(P)) return J({status:1,data:{id:'5',count:5,job_ids:['1','2','3','4','5'],mode,status:'running',progress:{total:5,done:puts.length}}});
    if(/\/candidate\/77\/application$/.test(P)){ const next=[1,2,3,4,5].find(i=>i>served); if(!u.searchParams.get('batch_id')||!next||served>puts.length) return J({status:0,message:'waiting',data:{waiting:true}}); served=next; if(next===5) mode='review'; return J({status:1,data:{...app(next),batch:{batch_id:5,mode}}}); }
    if(/\/candidate\/77$/.test(P)) return J({status:1,data:{...seeker,copilot_status:'PAID',matching_job_count:'9',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
    if(/api\//.test(P)) return J({status:1,data:{}});
    r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title><h1>Search Jobs</h1>');
  });
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_linkedin'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:700,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP optimhire.com 127.0.0.1, MAP www.linkedin.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker');
  const Y=Math.floor(Date.now()/1000)+86400;
  await ctx.addCookies([['at','tok','optimhire.com'],['did','77','optimhire.com'],['li_at','x','.www.linkedin.com']].map(([name,value,domain])=>({name,value,domain,path:'/',expires:Y,secure:true})));
  const sp=await ctx.newPage(); await sp.goto(sw.url().split('/static')[0]+'/sidepanel.html'); await sleep(3000);
  const P=await ctx.newPage(); if(process.env.V) P.on('console',m=>/OH-Patch/.test(m.text())&&console.log('  |',m.text().slice(0,200)));
  await P.goto('https://optimhire.com/d/search-jobs'); await sleep(1000);
  await sw.evaluate(async()=>{const t=(await chrome.tabs.query({url:'https://optimhire.com/d/search-jobs*'})).pop(); await chrome.storage.local.set({copilotTabId:t.id,ohTwoTabs:false}); self.__ohDispatch({action:'START_AUTO_APPLY_BATCH',batchId:'5'});});
  const S=()=>P.evaluate(()=>window.S&&JSON.parse(JSON.stringify(S))).catch(()=>null), last={}, start={};
  const watch=async(i,secs)=>{ for(let n=0;n<secs*4;n++){ const m=P.url().match(/view\/(\d)/); if(m){ const k=+m[1]; start[k]=start[k]||Date.now(); const s=await S(); if(s) last[k]=s; } if(puts.some(p=>p.job===i)) break; await sleep(250); } return puts.find(p=>p.job===i)||{}; };
  const took=(i,p)=>Math.round((p.at-start[i])/1000);
  let p=await watch(1,70); check(p.status==='1'&&last[1].opened===1,`no questions: sent, the form opened once (${took(1,p)}s)`);
  p=await watch(2,70); let v=(last[2]||{}).v||{};
  check(p.status==='1'&&last[2].sent,`five questions, Job Genie's mark up: answered and sent (${took(2,p)}s, status ${p.status} ${p.msg})`);
  check(v.years==='9'&&v.aws==='Yes'&&v.cicd==='Yes'&&v.code==='Yes'&&v.lis==='No',`…every answer from the profile, not in Lisbon (${JSON.stringify(v)})`);
  check(last[2]&&!last[2].log.some(l=>/refused/.test(l))&&last[2].log.filter(l=>/press/.test(l)).length===4,'…each page pressed once, nothing refused');
  p=await watch(3,70); v=(last[3]||{}).v||{};
  check(p.status==='1'&&v.loc==='Dublin, County Dublin, Ireland',`the location is picked from LinkedIn's list, not Ohio (${v.loc})`);
  check(!v.mid&&!asked.some(a=>a[1].some(q=>/middle/i.test(q))),'a middle name you never gave stays empty and is not asked for');
  check(v.sap==='No'&&v.aws==='9'&&v.dutch==='None'&&v.nl==='No',`experience you do not have is No, numbers are numbers (${JSON.stringify(v)})`);
  check(v.mendix==='0',`years with a tool you never used is 0, not your usual number (${v.mendix})`);
  check(last[3]&&last[3].log.some(l=>/refused/.test(l))&&p.status==='1','LinkedIn refuses a page once: read, tried again, sent');
  p=await watch(4,70);
  check(p.status==='4'&&/no answer for: "How many years of hands-on/.test(p.msg)&&took(4,p)<40,`no answer anywhere: skipped after ${took(4,p)}s with the question named (${p.msg})`);
  check(last[4]&&!last[4].sent,'…and not sent');
  for(let n=0;n<160&&!(/view\/5/.test(P.url())&&((await S())||{}).page===3);n++) await sleep(250); await sleep(6000); const s=await S();
  check(!!s&&s.page===3&&!s.sent&&s.v.lis==='No',`"review" batch: filled up to Submit, which is yours to press (page ${s&&s.page+1}, sent ${s&&s.sent})`);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
