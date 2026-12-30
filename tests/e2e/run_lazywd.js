// E2E: on a Workday form LazyApply is filling, OptimHire does nothing (30 Dec 2026, Julius Baer and Guidehouse).
//   a  a step with an empty required field, OptimHire's own run marked as going: not filled over LazyApply
//   b  a fill that began a moment before LazyApply marked the tab stops
//   c  the same step without LazyApply is still filled
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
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
const HOSTS={acme:'acme.wd5.myworkdayjobs.com',a:'aaa.wd5.myworkdayjobs.com',b:'bbb.wd5.myworkdayjobs.com',c:'ccc.wd5.myworkdayjobs.com'};
const EN='/en-US/External/job/London/Senior-Software-Engineer_R-12345';
const LAZY=()=>{ const mark=()=>document.documentElement.setAttribute('data-lazyapply-run',String(Date.now())); mark(); window.__lz=setInterval(mark,1000); };
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_lazywd'+path.basename(__filename)); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules='+Object.values(HOSTS).map(h=>`MAP ${h} 127.0.0.1`).join(',')+',MAP optimhire.com ~NOTFOUND,MAP *.optimhire.com ~NOTFOUND,MAP mail.google.com ~NOTFOUND','--ignore-certificate-errors','--no-proxy-server',
      '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1200);
  await qm.evaluate(a=>new Promise(r=>chrome.storage.local.set(a,r)),{ohWorkdayProfile:PROFILE,
    ohWorkdayLogin:{email:EMAIL,password:PW,sites:{[HOSTS.a]:{state:'account'}}},
    userDetails:{first_name:'Jane',last_name:'Doe',email:EMAIL,country:'United Kingdom',city:'London',resume:`https://${HOSTS.acme}/cv.pdf`}});
  const st=p=>p.evaluate(()=>({step:window.__mock.step,d:JSON.stringify(window.__mock.data),box:!!document.getElementById('wd-autopilot-overlay')}));
  const err=p=>p.evaluate(()=>document.querySelectorAll('[data-automation-id="errorMessage"]').length);
  await qm.evaluate(()=>new Promise(r=>chrome.storage.local.set({isAutoProcessStartJob:true},r)));
  const flagged=async(h,lazy)=>{ const p=await ctx.newPage(); await p.goto('https://'+HOSTS[h]+EN+'?start=wizard&step=0'); await p.waitForSelector('[data-automation-id="pageFooterNextButton"]');
    if(lazy) await p.evaluate(LAZY); await p.evaluate(()=>{ const f=document.querySelector('[data-automation-id^="formField-"]'), e=document.createElement('div'); e.setAttribute('data-automation-id','errorMessage'); e.textContent='Error: The field is required and must have a value.'; f.after(e); }); await sleep(500); const n=await err(p), before=await st(p); let box=false;
    for(let i=0;i<40;i++){ await sleep(500); box=box||(await st(p)).box; } const after=await st(p); await p.close(); return {n,box,same:before.d===after.d&&before.step===after.step,after}; };
  const a=await flagged('a',true);
  check(a.n>0,'a: the step shows its empty required fields',a);
  check(!a.box&&a.same,'a: LazyApply is applying: OptimHire neither fills the step nor opens its box',a);
  const b=await ctx.newPage(); await b.goto('https://'+HOSTS.b+EN+'?start=wizard&step=0'); await b.waitForSelector('[data-automation-id="pageFooterNextButton"]'); await sleep(1500);
  await qm.evaluate(async h=>{const [t]=await chrome.tabs.query({url:'https://'+h+'/*'}); chrome.tabs.sendMessage(t.id,{type:'OH_AUTOFILL_THIS_PAGE',submit:true},()=>void chrome.runtime.lastError);},HOSTS.b);
  let on=false; for(let i=0;i<40&&!on;i++){ await sleep(100); on=(await st(b)).box; }
  check(on,'b: a fill has begun'); await b.evaluate(LAZY); await sleep(4000); const b1=await st(b); await sleep(9000); const b2=await st(b);
  check(b1.d===b2.d&&b1.step===b2.step&&b2.step<5&&!b2.box,'b: it stops once LazyApply marks the tab',{b1,b2}); await b.close();
  const c=await flagged('c',false);
  check(c.box&&!c.same,'c: without LazyApply the step is filled as before',c);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
