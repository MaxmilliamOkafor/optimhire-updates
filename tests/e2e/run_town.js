// E2E: a home in Lucan, Co. Dublin gets "Dublin, Ireland" in Greenhouse's Location (City) list, which offers
// "Lucan, Ireland" too and has "Dublin, Ohio" first; so does a text question. With no Dublin in your country
// on the list, nothing abroad is picked.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const page=fs.readFileSync(path.join(__dirname,'site','gh_town.html'),'utf8');
const site=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  r.writeHead(200,{'content-type':'text/html; charset=utf-8'}); r.end(/\/99$/.test(q.url)?page.replace("'Dublin, Ireland',",'').replace("'Lucan, Ireland','Lucan, County Dublin, Ireland',",''):page);});
(async()=>{
  await new Promise(r=>site.listen(443,r));
  const prof=path.join(__dirname,'profile_town'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await qm.waitForTimeout(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  async function job(n,seeker){
    const U=`https://job-boards.greenhouse.io/striveworks/jobs/${n}`, me=Object.assign({first_name:'Alex',last_name:'Example',email:'alex@test.test'},seeker);
    await set({isAutoProcessStartJob:true,ohAutomationDisabled:false,candidateDetails:{first_name:'Alex',last_name:'Example'},ohWdSeeker:me,
      autoApplyState:{isActive:true,applicationDetails:{copilot_job_id:'P'+n,ats_name:'Greenhouse',seeker:me,source:{apply_now_url:U}}}});
    const P=await ctx.newPage(); await P.goto(U); let v={};
    for(let i=0;i<30;i++){await sleep(1000); const now=await P.evaluate(()=>window.__submitted||{loc:(document.getElementById('sv')||{}).textContent,based:(document.getElementById('q1')||{}).value,typed:window.__typed}).catch(()=>({})); if(now.typed) v=now; if(v.loc&&v.based) break; if(n===99&&i>17) break;}
    await P.close(); return v;
  }
  let v=await job(1,{city:'Lucan',state:'Dublin',country:'Ireland'});
  check(v.loc==='Dublin, Ireland',`home in Lucan: the list is set to "${v.loc}" (typed ${(v.typed||[]).join(' | ')})`);
  check(v.based==='Dublin, Ireland',`"Where are you currently based?" gets "${v.based}"`);
  v=await job(2,{city:'Dublin',country:'Ireland',location:'Lucan, Ireland'});
  check(v.loc==='Dublin, Ireland'&&v.based==='Dublin, Ireland',`a saved location "Lucan, Ireland": "${v.loc}" / "${v.based}"`);
  v=await job(99,{city:'Dublin',country:'Ireland'});
  check(!v.loc,`only Dublins abroad on the list: left for you ("${v.loc||''}")`);
  // LazyApply is filling this page: nothing is typed, picked or ticked here.
  { const U='https://job-boards.greenhouse.io/striveworks/jobs/3', me={first_name:'Alex',last_name:'Example',email:'alex@test.test',city:'Dublin',country:'Ireland'};
    await ctx.addInitScript(()=>{const m=()=>document.documentElement&&document.documentElement.setAttribute('data-lazyapply-run',String(Date.now())); m(); setInterval(m,1000);});
    await set({ohWdSeeker:me,autoApplyState:{isActive:true,applicationDetails:{copilot_job_id:'P3',ats_name:'Greenhouse',seeker:me,source:{apply_now_url:U}}}});
    const P=await ctx.newPage(); await P.goto(U); await sleep(15000);
    const r=await P.evaluate(()=>({typed:window.__typed,first:(document.getElementById('first_name')||{}).value,q:(document.getElementById('q1')||{}).value,sent:!!window.__submitted}));
    check(!r.typed.length&&!r.first&&!r.q&&!r.sent,'LazyApply is filling: OptimHire leaves every box alone '+JSON.stringify(r)); await P.close(); }
  await ctx.close(); site.close(); console.log(bad?bad+' FAILED':'ALL PASS'); process.exit(bad?1:0);
})().catch(e=>{console.log('FAIL',e.message);process.exit(1);});
