// E2E: the second tab is one nobody looks at (30 Dec 2026). Chrome slows such a tab's timers to one a second, after a while one a
// minute, and draws no frames in it. Playwright shows every tab as visible, so this suite drives a visible Chromium by itself (raw
// DevTools, needs a display: run it under xvfb-run), with nothing about background tabs switched off.
//   greenhouse   the site's own security policy, which forbids Workers: the extension's waits and frames keep their pace
//   workday      two whole applications (site/wd/mock-workday.js) one after the other in the second tab, a dead link between them,
//                while LinkedIn runs in the first
const path=require('path'), https=require('https'), fs=require('fs'), cp=require('child_process');
const {chromium}=require(cp.execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2], ONLY=process.argv[3];
if(!process.env.DISPLAY){ const r=cp.spawnSync('xvfb-run',['-a',process.execPath,__filename,...process.argv.slice(2)],{stdio:'inherit'}); process.exit(r.status==null?2:r.status); }
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(f,s)=>{for(let i=0;i<s*2;i++){try{const v=await f(); if(v)return v;}catch(e){} await sleep(500);} return null;};
const FORM=fs.readFileSync(path.join(__dirname,'site','gh_phone.html'),'utf8');
const WD=path.join(__dirname,'site','wd'), js=f=>fs.readFileSync(path.join(WD,f));
const JS={'/__mock/react.js':js('react.production.min.js'),'/__mock/react-dom.js':js('react-dom.production.min.js'),'/__mock/app.js':js('mock-workday.js')};
const PDF=Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const WDHTML='<!doctype html><html><head><meta charset="utf-8"><title>Senior Software Engineer</title></head><body><div id="root"></div><script src="/__mock/react.js"></script><script src="/__mock/react-dom.js"></script><script src="/__mock/app.js"></script></body></html>';
const GONE='<!doctype html><title>Workday</title><div data-automation-id="errorMessage"><h2>The page you are looking for doesn\'t exist.</h2><a href="/External">Search for Jobs</a></div>';
const CSP="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src * data:";       // job-boards.greenhouse.io, 30 Dec: no worker-src
const JP='/en-US/External/job/London/Senior-Software-Engineer_R-1234';
const EMAIL='jane.doe@example.com', PORT=443;
const PROFILE={personal:{firstName:'Jane',lastName:'Doe',preferredName:'',email:EMAIL,phone:{countryName:'United Kingdom',countryCode:'+44',number:'7700900123',deviceType:'Mobile'},
    address:{line1:'1 Test Street',line2:'',city:'London',region:'England',postalCode:'SW1A 1AA',country:'United Kingdom'},linkedin:'https://linkedin.com/in/janedoe',website:'',github:''},
  summary:'',skills:['Python','TypeScript','AWS'],
  work:[{id:'w1',title:'Senior Software Engineer',company:'Globex',location:'London',start:'2021-03',current:true,bullets:['Built Python services on AWS']}],
  education:[{id:'e1',school:'University of Manchester',degree:'BSc Computer Science',field:'Computer Science',start:'2013-09',end:'2017-06'}],certifications:[],languages:[],
  answers:{authorizedCountries:['United Kingdom'],needsSponsorship:false,salaryExpectation:'85000',noticePeriod:'1 month',earliestStartDate:'',willingToRelocate:false,openToHybrid:true,openToOnsite:true,source:'LinkedIn',previouslyWorkedHere:false},
  eeo:{gender:'decline',hispanicOrLatino:'decline',ethnicity:'decline',veteran:'decline',disability:'decline'}};
async function scene(kind, body){
  const ATS=kind==='workday'?[['3001','https://w1.wd5.myworkdayjobs.com'+JP],['3002','https://gone.wd5.myworkdayjobs.com'+JP],['3003','https://w3.wd5.myworkdayjobs.com'+JP]]:[1,2,3].map(i=>['200'+i,'https://job-boards.greenhouse.io/acme/jobs/200'+i]);
  const JOBS=ATS.map(([id,u])=>({id,job_title:'Senior Software Engineer',jobsite:kind,is_closed:'0',apply_now_url:u})); for(let i=1;i<=9;i++) JOBS.push({id:'100'+i,job_title:'li '+i,jobsite:'linkedin',is_closed:'0',apply_now_url:'https://www.linkedin.com/jobs/view/100'+i+'/'});
  const puts=[], opened=[];
  const app=j=>({copilot_job_id:j.id,application_id:'A'+j.id,ats_name:j.jobsite,additional_info:[],seeker:{first_name:'Jane',last_name:'Doe',email:EMAIL,phone:'+447700900123'},source:{job_title:j.job_title,company_name:'Acme',apply_now_url:j.apply_now_url}});
  const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
    const u=new URL(q.url,'https://'+(q.headers.host||'x')), h=u.hostname, P=u.pathname, J=(o,s)=>{r.writeHead(s||200,{'content-type':'application/json'}); r.end(JSON.stringify(o));};
    let t=''; q.on('data',c=>t+=c); q.on('end',()=>{
      if(JS[P]){ r.setHeader('content-type','text/javascript; charset=utf-8'); return r.end(JS[P]); }
      if(/cv\.pdf$/.test(P)){ r.writeHead(200,{'content-type':'application/pdf','access-control-allow-origin':'*'}); return r.end(PDF); }
      if(/\.(ico|png|svg)$|\/wday\//.test(P)){ r.writeHead(404); return r.end(); }
      if(/myworkdayjobs/.test(h)){ r.writeHead(200,{'content-type':'text/html; charset=utf-8'}); return r.end(/^gone/.test(h)?GONE:WDHTML); }
      if(/greenhouse/.test(h)){ r.writeHead(200,{'content-type':'text/html','content-security-policy':CSP}); return r.end(FORM); }
      if(!/optimhire/.test(h)){ r.writeHead(200,{'content-type':'text/html'}); return r.end('<!doctype html><title>Job</title><h1>'+P+'</h1>'); }
      if(/\/my_job\//.test(P)) return J({data:[{developer_id:'77',location_keyword:'[]',filters:{jobsite_desktop:['linkedin','workday'],career_jobsite_desktop:1,location_keywords:[]}}]});
      if(/getJobSiteList$/.test(P)) return J({data:{job_site_groups:[{is_career:1,sites:['greenhouse']}]}});
      if(/matchingJobs$/.test(P)){ const s=JSON.parse(t).matching_job_filter.filters.jobsite_desktop, l=JOBS.filter(j=>s.includes(j.jobsite)); return J({status:true,count:l.length,allData:l}); }
      const m=/\/application\/([^/]+)\/status$/.exec(P); if(m){ const b=JSON.parse(t); puts.push({app:m[1],status:String(b.status),msg:b.status_message,at:Date.now()}); return J({status:1,data:{}}); }
      if(P==='/api/v1/candidate/77/application'){ const j=JOBS.find(j=>j.id===u.searchParams.get('job_id')); opened.push({id:j&&j.id,at:Date.now()}); return j?J({status:1,data:app(j)}):J({status:0},404); }
      if(P==='/api/v1/candidate/77') return J({status:1,data:{first_name:'Jane',last_name:'Doe',email:EMAIL,copilot_status:'PAID',matching_job_count:'9',free_left_credits:'0',is_copilot_automatic_apply_to_job:'1'}});
      if(/\/api\//.test(P)) return J({status:1,data:{}});
      r.writeHead(200,{'content-type':'text/html'}); r.end('<!doctype html><title>OptimHire</title>');
    });
  });
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_hidden'), dbg=PORT+400+(kind==='workday'?1:0); fs.rmSync(prof,{recursive:true,force:true});
  const br=cp.spawn(chromium.executablePath(),['--user-data-dir='+prof,'--remote-debugging-port='+dbg,'--no-first-run','--no-default-browser-check','--no-sandbox','--password-store=basic','--window-size=1100,800','--ignore-certificate-errors','--no-proxy-server',
    `--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--host-resolver-rules=MAP optimhire.com 127.0.0.1, MAP *.optimhire.com 127.0.0.1, MAP www.linkedin.com 127.0.0.1, MAP *.greenhouse.io 127.0.0.1, MAP *.myworkdayjobs.com 127.0.0.1, MAP mail.google.com ~NOTFOUND'.replace(/127\.0\.0\.1(?!:)/g,'127.0.0.1:'+PORT),'about:blank'],{stdio:'ignore'});
  const list=()=>fetch(`http://127.0.0.1:${dbg}/json/list`).then(r=>r.json());
  const conns=new Map();
  // one DevTools connection per tab; `iso` = the extension's own script world in it
  const conn=async t=>{ let c=conns.get(t.id); if(c&&c.ws.readyState===1) return c; const ws=new WebSocket(t.webSocketDebuggerUrl); await new Promise((r,j)=>{ws.onopen=r; ws.onerror=j;}); let n=0; const wait=new Map(); c={ws,ctxs:[],send:(method,params)=>new Promise(r=>{const id=++n; wait.set(id,r); setTimeout(()=>r({}),20000); ws.send(JSON.stringify({id,method,params}));})};
    ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id){wait.get(m.id)(m.result||{}); return;} if(m.method==='Runtime.executionContextsCleared')c.ctxs=[]; if(m.method==='Runtime.executionContextCreated')c.ctxs.push(m.params.context);}; await c.send('Runtime.enable'); conns.set(t.id,c); await sleep(150); return c; };
  const ev=async(t,expr,iso)=>{ const c=await conn(t), x=iso?c.ctxs.filter(k=>String(k.origin||'').includes(id)).pop():null; const v=await c.send('Runtime.evaluate',Object.assign({expression:expr,awaitPromise:true,returnByValue:true},x?{contextId:x.id}:{})); return v.result&&v.result.value; };
  const find=async re=>(await list()).find(t=>t.type==='page'&&re.test(t.url));
  let id=''; const swt=await until(async()=>(await list()).find(t=>t.type==='service_worker'&&/^chrome-extension/.test(t.url)),20); if(!swt) throw new Error('the extension did not load'); id=swt.url.split('/')[2];
  const Y=Math.floor(Date.now()/1000)+86400, first=await find(/about:blank/);
  await (await conn(first)).send('Network.setCookies',{cookies:[['at','tok','optimhire.com'],['did','77','optimhire.com'],['li_at','x','.www.linkedin.com']].map(([name,value,domain])=>({name,value,domain,path:'/',expires:Y,secure:true}))});
  await (await conn(first)).send('Page.navigate',{url:`chrome-extension://${id}/sidepanel.html`}); await sleep(3500);
  const sp=await find(/sidepanel/);
  await ev(sp,`new Promise(r=>chrome.storage.local.set(${JSON.stringify({ohWorkdayProfile:PROFILE,ohWorkdayLogin:{email:EMAIL,password:'Str0ng!Pass#1',sites:{}},userDetails:{first_name:'Jane',last_name:'Doe',email:EMAIL,country:'United Kingdom',city:'London',resume:'https://w1.wd5.myworkdayjobs.com/cv.pdf'}})},r))`);
  await ev(sp,`document.getElementById('oh-qc-two-btn').click()`);
  const S={puts,opened,find,ev,sp,list,st:()=>ev(sp,`new Promise(r=>chrome.storage.local.get(['ohTwoRun','L2:autoApplyState'],r))`)};
  try{ await body(S); } finally { try{br.kill('SIGKILL');}catch(e){} srv.close(); srv.closeAllConnections(); await sleep(800); }
}
(async()=>{
  if(!ONLY||ONLY==='greenhouse') await scene('greenhouse',async S=>{
    const g=await until(()=>S.find(/greenhouse\.io\/acme/),25); check(!!g,'the second tab opened its Greenhouse job'); if(!g) return;
    await until(()=>S.ev(g,`document.readyState==='complete'`),15);
    check(await S.ev(g,`Object.getOwnPropertyDescriptor(Document.prototype,'hidden').get.call(document)`)===true,'the tab is really hidden');
    const filled=await until(()=>S.ev(g,`(()=>{const v=document.getElementById('first_name').value,p=document.getElementById('phone').value;return v&&/7700/.test(p)?v+' '+p:''})()`),60);
    check(!!filled,`its form is filled in the background (${filled})`);
    await sleep(12000);                              // Chrome slows a loaded hidden tab further after 10 s
    const own=await S.ev(g,`new Promise(r=>{let n=0;const t=Date.now(),f=()=>{if(++n>=40||Date.now()-t>15000)r([n,Date.now()-t]);else setTimeout(f,100)};setTimeout(f,100)})`,false);
    const ours=await S.ev(g,`new Promise(r=>{let n=0;const t=Date.now(),f=()=>{if(++n>=40||Date.now()-t>15000)r([n,Date.now()-t]);else setTimeout(f,100)};setTimeout(f,100)})`,true);
    check(own&&own[0]<20,`the site's own waits are slowed there (${own&&own[0]} of 40 waits of 0.1 s in ${own&&own[1]} ms)`);
    check(ours&&ours[0]===40&&ours[1]<9000,`the extension's are not (${ours&&ours[0]} in ${ours&&ours[1]} ms)`);
    const raf=await S.ev(g,`Promise.race([new Promise(r=>{let n=0;const f=()=>{if(++n>=10)r(n);else requestAnimationFrame(f)};requestAnimationFrame(f)}),new Promise(r=>setTimeout(()=>r('none'),6000))])`,true);
    check(raf===10,`frames its filler waits for come although nothing is drawn (${raf})`);
    check(await S.ev(g,`document.hidden`,true)===false,"OptimHire's filler does not hold a form back because the tab is hidden (Paylocity)");
  });
  if(!ONLY||ONLY==='workday') await scene('workday',async S=>{
    const t0=Date.now(), w=await until(()=>S.find(/w1\.wd5/),25); check(!!w,'the second tab opened its Workday job'); if(!w) return;
    check(await S.ev(w,`Object.getOwnPropertyDescriptor(Document.prototype,'hidden').get.call(document)`)===true,'hidden behind LinkedIn');
    const got=a=>S.puts.find(p=>p.app===a);
    let last='', m=null; await until(async()=>{ const t=await S.find(/w1\.wd5/); if(t){ const x=await S.ev(t,`JSON.stringify(window.__mock||null)`); if(x&&x!=='null'){ m=JSON.parse(x); const k=m.route+':'+m.step; if(k!==last){ last=k; console.log('      w1',k,'+'+Math.round((Date.now()-t0)/1000)+'s'); } } } return got('A3001'); },300);
    check(got('A3001')&&got('A3001').status==='1',`Workday job 1 filled, sent and reported (${JSON.stringify(got('A3001'))}, last page ${last})`);
    await until(()=>got('A3002'),240); check(got('A3002')&&got('A3002').status!=='1',`the dead Workday link is not counted as applied (${JSON.stringify(got('A3002'))})`);
    await until(()=>got('A3003'),300); check(got('A3003')&&got('A3003').status==='1',`…and Workday job 3 is applied to after it (${JSON.stringify(got('A3003'))})`);
    const li=await S.find(/linkedin\.com\/jobs/); check(!!li&&!S.puts.some(p=>/^A100/.test(p.app)&&p.status==='1'),`the LinkedIn tab was not touched by it (${li&&li.url})`);
    console.log('      opened:',S.opened.map(o=>o.id+'+'+Math.round((o.at-t0)/1000)+'s').join(' '),'| results:',S.puts.map(p=>p.app+'='+p.status).join(' '));
  });
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
