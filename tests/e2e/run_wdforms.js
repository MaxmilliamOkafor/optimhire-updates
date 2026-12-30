// E2E: the Workday engine, with nothing switched on in storage, on a whole Workday application (site/wd/mock-workday.js, the mock tenant from
// Job Genie: React, data-automation-id markup, click_filter overlays, spinbutton dates, nested pickers,
// choices whose tick box alone takes the click, an upload box that is a new element after a delete).
//   acme    job page → Apply → Create Account → résumé page → five steps → Review → Submit
//   sf      Salesforce's My Experience: "Work History" with no automation id, degree codes, 3 skills at most
//   globex  the same tenant in German
//   stale   the sign-in page never draws its boxes the first time, then holds another tool's address
//   auto    the same job sent by OptimHire's own run (FILL_COMPLEX_FORM): filled and submitted by the engine, reported back
//   queue   the same job from the CSV queue
//   self    Workday pages you open yourself, no run going: not filled, never submitted
//   ghost   a site noted as known with no account on it: Create Account, not a password reset
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2], ONLY=process.argv[3];
let bad=0; const T0=Date.now(); const check=(c,m,d)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'+(c||d===undefined?'':'\n        got '+(typeof d==='string'?d:JSON.stringify(d)))); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const WD=path.join(__dirname,'site','wd'), js=f=>fs.readFileSync(path.join(WD,f));
const JS={'/__mock/react.js':js('react.production.min.js'),'/__mock/react-dom.js':js('react-dom.production.min.js'),'/__mock/app.js':js('mock-workday.js')};
const PDF=Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const HTML='<!doctype html><html><head><meta charset="utf-8"><title>Senior Software Engineer</title></head><body><div id="root"></div>'
  // another extension's hidden upload boxes, as on a real browser with one installed
  +'<div id="ua-drawer"><input type="file" id="ua-resume-file" style="display:none"><input type="file" id="ua-csv" style="position:absolute;left:-9999px"></div>'
  +'<script src="/__mock/react.js"></script><script src="/__mock/react-dom.js"></script><script src="/__mock/app.js"></script></body></html>';
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=q.url.split('?')[0];
  if(JS[u]){ r.setHeader('content-type','text/javascript; charset=utf-8'); return r.end(JS[u]); }
  if(/cv\.pdf$/.test(u)){ r.setHeader('content-type','application/pdf'); r.setHeader('access-control-allow-origin','*'); return r.end(PDF); }
  if(/\/wday\/|\.(ico|png|svg)$/.test(u)){ r.writeHead(404); return r.end(); }
  r.setHeader('content-type','text/html; charset=utf-8'); r.end(HTML);
});
const EMAIL='jane.doe@example.com', PW='Str0ng!Pass#1';
const PROFILE={
  personal:{firstName:'Jane',lastName:'Doe',preferredName:'',email:EMAIL,phone:{countryName:'United Kingdom',countryCode:'+44',number:'7700900123',deviceType:'Mobile'},
    address:{line1:'1 Test Street',line2:'',city:'London',region:'England',postalCode:'SW1A 1AA',country:'United Kingdom'},linkedin:'https://linkedin.com/in/janedoe',website:'',github:''},
  summary:'', skills:['Python','TypeScript','AWS','PostgreSQL','REST APIs'],
  work:[{id:'w1',title:'Senior Software Engineer',company:'Globex',location:'London',start:'2021-03',current:true,bullets:['Built Python services on AWS','Led the REST API redesign']},
        {id:'w2',title:'Software Engineer',company:'Initech',location:'Manchester',start:'2017-09',end:'2021-02',current:false,bullets:['Shipped TypeScript tooling']}],
  education:[{id:'e1',school:'University of Manchester',degree:'BSc Computer Science',field:'Artificial Intelligence and Machine Learning',start:'2013-09',end:'2017-06'}],
  certifications:[],languages:[],
  answers:{authorizedCountries:['United Kingdom'],needsSponsorship:false,salaryExpectation:'85000',noticePeriod:'1 month',earliestStartDate:'',willingToRelocate:false,openToHybrid:true,openToOnsite:true,source:'LinkedIn',previouslyWorkedHere:false},
  eeo:{gender:'decline',hispanicOrLatino:'decline',ethnicity:'decline',veteran:'decline',disability:'decline'} };
const HOSTS={acme:'acme.wd5.myworkdayjobs.com',sf:'sfdc.wd12.myworkdayjobs.com',globex:'globex.wd3.myworkdayjobs.com',ghost:'ghost.wd1.myworkdayjobs.com',stale:'stale.wd1.myworkdayjobs.com',auto:'autorun.wd5.myworkdayjobs.com',queue:'queued.wd5.myworkdayjobs.com',self:'selfopen.wd5.myworkdayjobs.com'};
const EN='/en-US/External/job/London/Senior-Software-Engineer_R-12345', DE='/de-DE/External/job/Berlin/Senior-Software-Engineer_R-777';
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_wdforms'+path.basename(__filename)); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules='+Object.values(HOSTS).map(h=>`MAP ${h} 127.0.0.1`).join(',')+',MAP optimhire.com ~NOTFOUND,MAP *.optimhire.com ~NOTFOUND,MAP mail.google.com ~NOTFOUND','--ignore-certificate-errors','--no-proxy-server',
      '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1200);
  await qm.evaluate(a=>new Promise(r=>chrome.storage.local.set(a,r)),{ohWorkdayProfile:PROFILE,
    ohWorkdayLogin:{email:EMAIL,password:PW,sites:{[HOSTS.ghost]:{state:'account'}}},
    userDetails:{first_name:'Jane',last_name:'Doe',email:EMAIL,country:'United Kingdom',city:'London',resume:`https://${HOSTS.acme}/cv.pdf`}});
  const run=async(name,url,via)=>{
    let page=null; const log=[];
    if(via&&via.opens){ const p=ctx.waitForEvent('page',{predicate:p=>p.url().includes(HOSTS[name])||p.url()==='about:blank',timeout:30000}); await via.go(); page=await p; }
    else page=await ctx.newPage();
    page.on('console',m=>{const t=m.text(); if(/\[(OH|WD|Workday)|workday/i.test(t)) log.push(t.slice(0,220));});
    page.on('pageerror',e=>log.push('PAGE ERROR '+e.message));
    if(!(via&&via.opens)){ await page.goto(url); await page.waitForSelector('[data-automation-id="jobPostingDescription"]'); await sleep(1500); }
    if(via) { if(!via.opens) await via.go(); }
    else await qm.evaluate(async h=>{const [t]=await chrome.tabs.query({url:'https://'+h+'/*'}); chrome.tabs.sendMessage(t.id,{type:'OH_AUTOFILL_THIS_PAGE',submit:true},()=>void chrome.runtime.lastError);},HOSTS[name]);
    let m=null, last='', still=0;
    const keep={};                                // each step's data as it stood when it was left
    const k=via&&via.opens?5:1;                    // the queue closes its tab right after Submit: look more often
    for(let i=0;i<(+process.env.WD_MAX||150)*k;i++){
      await sleep(1000/k);
      const seen=await page.evaluate(()=>JSON.parse(JSON.stringify(window.__mock||null))).catch(()=>null);
      if(!seen){ if(page.isClosed()) break; continue; }
      m=seen;
      keep[m.route+':'+m.step]=m;
      if(m.route==='submitted') break;
      const now=JSON.stringify(m)+await page.evaluate(()=>document.body.innerText.length).catch(()=>0);
      still=now===last?still+1:0; last=now; if(still>20*k||(still>3*k&&/WD-Engine\] (paused|error)/.test(log.slice(-1)[0]||''))) break;
    }
    const accounts=await page.evaluate(()=>localStorage.getItem('accounts')||'').catch(()=>''), start=await page.evaluate(()=>localStorage.getItem('startChoice')||'').catch(()=>'');
    const body=await page.evaluate(()=>document.body.innerText.slice(-700)).catch(()=>'');
    if(process.env.WD_DEBUG){ const runs=await qm.evaluate(()=>new Promise(r=>chrome.storage.local.get(null,d=>{const o=[];const walk=(v,n)=>{ if(!v||typeof v!=='object'||n>4) return; if(Array.isArray(v.log)&&v.tenantHost) o.push([v.tenantHost,v.log.map(l=>[l.t||l.at||l.ts,l.msg||l.message||l.text])]); else for(const k in v) walk(v[k],n+1); }; walk(d,0); r(o);})));
      for(const [h,l] of runs) if(h===HOSTS[name]){ const t0=+new Date(l[0]&&l[0][0]); for(const [t,x] of l) console.log('     +'+Math.round((+new Date(t)-t0)/1000)+'s '+String(x).slice(0,170)); } }
    if(process.env.WD_DEBUG||!m||m.route!=='submitted') console.log('   ['+name+'] ended on',m&&m.route,m&&m.step,'\n     '+log.slice(-40).join('\n     ')+'\n     page: '+body.replace(/\s+/g,' '));
    return {page,m,d:(m&&m.data)||{},accounts,start,log};
  };
  const want=n=>!ONLY||ONLY.split(',').includes(n);
  const mon=x=>String((x||{}).m||'').replace(/^0/,'')+'/'+((x||{}).y||'');
  const acme=async()=>{ const {m,d,accounts,start}=await run('acme','https://'+HOSTS.acme+EN);
    check(start==='manual','acme: "Apply Manually" chosen',start);
    check(accounts.includes(EMAIL),'acme: account created',accounts);
    check(d.first==='Jane'&&d.last==='Doe'&&d.country==='United Kingdom'&&d.city==='London'&&d.region==='England'&&d.postal==='SW1A 1AA'&&d.phoneType==='Mobile'&&d.phone==='7700900123','acme: My Information',d);
    check(!d.phoneExt,'acme: phone extension left empty',d.phoneExt);
    check((d.source||[]).join()==='LinkedIn'&&/\+44/.test((d.phoneCode||[])[0]||''),'acme: nested source and phone-code pickers',[d.source,d.phoneCode]);
    check(d.prev==='No','acme: worked here before: No',d.prev);
    check((d.work||[]).map(w=>w.company).join()==='Globex,Initech',"acme: the parser's junk roles replaced by your two",(d.work||[]).map(w=>w.jobTitle+'@'+w.company));
    check(d.work&&d.work[0].current===true&&mon(d.work[0].start)==='3/2021'&&mon((d.work[1]||{}).start)==='9/2017'&&mon((d.work[1]||{}).end)==='2/2021','acme: dates, and the current role ticked',(d.work||[]).map(w=>[w.current,mon(w.start),mon(w.end)]));
    const e=(d.edu||[])[0]||{};
    check((d.edu||[]).length===1&&e.school==='University of Manchester'&&e.degree==="Bachelor's Degree",'acme: education',d.edu);
    check((e.field||[]).join()==='Computer Science','acme: a field of study not in the list becomes its parent, Computer Science',e.field);
    const k=d.skills||[];
    check(['Python (Programming Language)','TypeScript','Amazon Web Services (AWS)','PostgreSQL'].every(s=>k.includes(s))&&!k.includes('Python IDLE'),'acme: your skills, and no lookalike ("Python IDLE")',k);
    check(m.files.filter(f=>/^Jane-Doe/.test(f)).length===1&&m.files.length===1,'acme: your CV uploaded once',m.files);
    check(d.qAuth==='Yes'&&d.qSponsor==='No'&&/85,?000/.test(d.qSalary||'')&&d.qCrim==='No'&&/6\+/.test(d.qYears||''),'acme: screening questions',[d.qAuth,d.qSponsor,d.qSalary,d.qCrim,d.qYears]);
    check(/not wish/.test(d.gender||'')&&/decline/.test(d.eth||'')&&/wish/.test(d.vet||'')&&d.agree===true,'acme: disclosures declined, terms ticked',[d.gender,d.eth,d.vet,d.agree]);
    check(d.siName==='Jane Doe'&&d.siDate&&+d.siDate.y===new Date().getFullYear()&&/not want/.test(d.dis||''),"acme: Self Identify, today's date",[d.siName,d.siDate,d.dis]);
    check(m.route==='submitted','acme: through Review to Submit',m.route+' '+m.step); };
  const sf=async()=>{ const {m,d}=await run('sf','https://'+HOSTS.sf+EN+'?sf=1'); const e=(d.edu||[])[0]||{};
    check((d.work||[]).map(w=>w.company).join()==='Globex,Initech','sf: "Work History" is the work section',(d.work||[]).map(w=>w.company));
    check(e.degree==='BS','sf: BSc is "BS" in a list of codes, not "BA"',e.degree);
    check((d.skills||[]).length>0&&(d.skills||[]).length<=3,'sf: "Add up to 3 skills" is kept',d.skills);
    check(m.route==='submitted','sf: through to Submit',m.route+' '+m.step); };
  const globex=async()=>{ const {m,d,log}=await run('globex','https://'+HOSTS.globex+DE);
    check(d.country==='Vereinigtes Königreich'&&d.phoneType==='Mobil'&&d.prev==='Nein'&&/\+44/.test((d.phoneCode||[])[0]||''),'globex (German): My Information',[d.country,d.phoneType,d.prev,d.phoneCode]);
    check((d.work||[]).length===2&&(d.edu||[]).length===1&&d.edu[0].degree==='Bachelor'&&(d.edu[0].field||[]).join()==='Informatik','globex (German): experience and education',[d.work,d.edu]);
    check(d.qAuth==='Ja'&&d.qSponsor==='Nein','globex (German): Ja / Nein questions',[d.qAuth,d.qSponsor]);
    check(m.route==='wizard'&&m.step===2&&!d.qCrim&&log.some(l=>/paused.*Straftat/i.test(l)),'globex (German): stops for you at the criminal-record question, nothing guessed',[m.route,m.step,d.qCrim]); };
  const ghost=async()=>{ const {accounts,log}=await run('ghost','https://'+HOSTS.ghost+EN);
    check(accounts.includes(EMAIL),'ghost: noted as known, no account there: one is created',accounts);
    check(!log.some(l=>/reset email|resetting/i.test(l)),'ghost: with no password reset asked for'); };
  const stale=async()=>{ const {accounts}=await run('stale','https://'+HOSTS.stale+EN);
    check(accounts===JSON.stringify({[EMAIL]:PW}),"stale: a sign-in page that never draws is reloaded once, and your address replaces another tool's",accounts); };
  const auto=async()=>{
    await qm.evaluate(()=>{ window.__msgs=[]; chrome.runtime.onMessage.addListener(m=>{ window.__msgs.push(m); }); });
    const {m,d,log}=await run('auto','https://'+HOSTS.auto+EN,{go:()=>sw.evaluate(async h=>{ const [t]=await chrome.tabs.query({url:'https://'+h+'/*'});
      await chrome.tabs.sendMessage(t.id,{type:'FILL_COMPLEX_FORM',applicationDetails:{copilot_job_id:'J1',application_id:'A1',ats_name:'workday',seeker:{first_name:'Jane',last_name:'Doe',email:'jane.doe@example.com'}},complexInstructions:{},autoApplyEnabled:true}); },HOSTS.auto)});
    for(let i=0;i<15&&!await qm.evaluate(()=>window.__msgs.some(x=>x&&x.type==='COMPLEX_FORM_SUCCESS'));i++) await sleep(1000);
    await sleep(3000);                              // a second report would come now
    const msgs=await qm.evaluate(()=>window.__msgs.filter(x=>x&&/^COMPLEX_FORM/.test(x.type)).map(x=>({type:x.type,wd:x.fromWdEngine,p:x.progress,m:x.message})));
    check(m&&m.route==='submitted',"auto: OptimHire's own run goes through every page to Submit",m&&(m.route+' '+m.step));
    check((d.work||[]).map(w=>w.company).join()==='Globex,Initech'&&d.qSponsor==='No','auto: filled by the engine',(d.work||[]).map(w=>w.company));
    check(!log.some(l=>/own Workday autofill fills/.test(l)),"auto: not handed to OptimHire's filler");
    check(msgs.filter(x=>x.type==='COMPLEX_FORM_SUCCESS'&&x.wd).length===1&&!msgs.some(x=>x.type==='COMPLEX_FORM_ERROR'),'auto: success reported to OptimHire once',msgs); };
  const queue=async()=>{
    const {m,d}=await run('queue','https://'+HOSTS.queue+EN,{opens:true,go:()=>qm.evaluate(u=>new Promise(r=>chrome.storage.local.set({ohPreferAts:false,ohJobQueue:[{id:'q1',title:'Senior Software Engineer',url:u,status:'pending'}]},()=>chrome.runtime.sendMessage({type:'OH_QUEUE_START',concurrency:1},()=>{void chrome.runtime.lastError; r();}))),'https://'+HOSTS.queue+EN)});
    check(m&&m.route==='submitted'&&(d.work||[]).length===2,'queue: a CSV queue job goes through every page to Submit',m&&(m.route+' '+m.step));
    let st=''; for(let i=0;i<15&&st!=='applied';i++){ await sleep(1000); st=await qm.evaluate(()=>new Promise(r=>chrome.storage.local.get('ohJobQueue',x=>r(((x.ohJobQueue||[])[0]||{}).status)))); }
    check(st==='applied','queue: marked applied',st);
    await qm.evaluate(()=>new Promise(r=>chrome.runtime.sendMessage({type:'OH_QUEUE_STOP'},()=>{void chrome.runtime.lastError; r();}))); };
  const self=async()=>{ const base='https://'+HOSTS.self+EN;
    const a=await ctx.newPage(); await a.goto(base+'?start=wizard&step=5'); const b=await ctx.newPage(); await b.goto(base+'?start=wizard&step=2'); await sleep(14000);
    const st=p=>p.evaluate(()=>({route:window.__mock.route,step:window.__mock.step,d:window.__mock.data,cd:!!document.getElementById('oh-wd-submit-countdown')}));
    const r=await st(a), q=await st(b);
    check(r.route==='wizard'&&r.step===5&&!r.cd,'self: Review you opened yourself is not submitted, and no countdown starts',r);
    check(q.route==='wizard'&&q.step===2,'self: a questions page you opened yourself stays where you left it',q); console.log('      questions page data:',JSON.stringify([q.d.qAuth,q.d.qSponsor,q.d.qSalary])); };
  await Promise.all([want('auto')&&auto(),want('self')&&self(),want('stale')&&stale(),want('acme')&&acme(),want('sf')&&sf(),want('globex')&&globex(),want('ghost')&&ghost()].filter(Boolean));
  if(want('queue')) await queue();                    // the queue marks a run as going: after the others
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
