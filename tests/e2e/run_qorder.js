// E2E: optimhire.com's own job lists come ATS first — company ATS, then career sites, then job boards
// (eFinancialCareers, Totaljobs, LinkedIn…), Reed last — whether the page asks with fetch or XHR.
// Order inside a group is kept; "Quickest ATS first" off leaves the site's order. And a board job the
// job page picks (eFinancialCareers) is swapped for a waiting ATS job, like Reed.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const J=(id,url,extra)=>Object.assign({job_id:id,job_title:'Job '+id,company_name:'Co '+id,source:{apply_now_url:url}},extra||{});
const LIST=[J('reed1','https://www.reed.co.uk/jobs/a/1'), J('efc1','https://www.efinancialcareers.co.uk/jobs-UK-London-x.id1'),
  J('gh1','https://job-boards.greenhouse.io/acme/jobs/1'), J('site1','https://careers.acme.com/jobs/1'), J('li1','https://www.linkedin.com/jobs/view/1'),
  J('wd1','https://acme.wd1.myworkdayjobs.com/en-US/ext/job/X_1'), J('lev1','https://jobs.lever.co/acme/1'), J('tj1','https://www.totaljobs.com/job/1'),
  J('gh2','https://job-boards.greenhouse.io/acme/jobs/2'), J('named','',{ats_name:'eFinancialCareers'})];
let byIdMode='efc', calls=[];
// The Search Jobs list, as optimhire.com serves it (29 Dec 2026): POST index.php/SearchJobController/matchingJobs,
// 20 a page whatever the page asks, job boards scored highest, limited by filters.jobsite_desktop / career_jobsite_desktop.
const CAREER=['greenhouse','breezyhr','jazzhr','manatal','jobvite','lever','gohire','ashby','rippling','bamboohr','paylocity','recruitee','recooty','comeet','smartrecruiters','freshteam','workable'];
const HOST={linkedin:'www.linkedin.com/jobs/view',reed:'www.reed.co.uk/jobs',greenhouse:'job-boards.greenhouse.io/a/jobs',workable:'apply.workable.com/a/j',workday:'a.wd1.myworkdayjobs.com/x/job',ashby:'jobs.ashbyhq.com/a',manatal:'www.careers-page.com/a/job',newats:'jobs.newats.com/a'};
const HAVE={linkedin:33,reed:5,greenhouse:23,workable:2,workday:4,ashby:14,manatal:6,newats:3}, ALLJ=[];
Object.keys(HAVE).forEach(k=>{for(let i=1;i<=HAVE[k];i++)ALLJ.push({id:k+i,job_title:'Job '+i,jobsite:k,apply_now_url:'https://'+HOST[k]+'/'+i});});
let matchReqs=[], failGroups=false;
const FILT={jobsite_desktop:['linkedin','reed','indeed','workday'],career_jobsite_desktop:1,skills:[],search_keywords:['cloud','ai'],
  location_keywords:[{name:'Dublin, Ireland',place_id:'D',latitude:'53'},{name:'United Kingdom',place_id:'U',latitude:'55'},{name:'Manchester, UK',place_id:'M'}]};
const PROFILE={location_keyword:JSON.stringify([{name:'Dublin, Ireland',place_id:'D',address_components:[{long_name:'Dublin'},{short_name:'IE',types:['country']}]}]),search_keyword:'old',filters:FILT};
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const u=new URL(q.url,'https://optimhire.com'); calls.push(u.pathname+u.search);
  if(u.pathname==='/api/v1/candidate/77/jobs'){ r.writeHead(200,{'content-type':'application/json'}); return r.end(JSON.stringify({status:1,data:{total:10,jobs:LIST}})); }
  if(u.pathname==='/api/v1/candidate/77/application'){ r.setHeader('content-type','application/json');
    if(u.searchParams.get('job_id')) return r.end(JSON.stringify({status:1,data:{copilot_job_id:'E1',ats_name:'eFinancialCareers',source:{job_title:'Analyst',apply_now_url:'https://www.efinancialcareers.co.uk/jobs-UK-London-x.id9'}}}));
    const site=u.searchParams.get('jobsite');
    if(site==='greenhouse') return r.end(JSON.stringify({status:1,data:{copilot_job_id:'G7',ats_name:'Greenhouse',source:{job_title:'Engineer',apply_now_url:'https://job-boards.greenhouse.io/acme/jobs/7'}}}));
    r.writeHead(404); return r.end('{"status":0,"message":"No data found"}'); }
  if(/\/developers\/getJobSiteList$/.test(u.pathname)){ r.writeHead(200,{'content-type':'application/json'});
    return r.end(JSON.stringify({status:1,data:{job_site_groups:[{key:'career_sites',is_career:1,sites:CAREER.concat('newats')},{key:'linkedin',is_career:0,sites:['linkedin']}]}})); }
  if(/\/SearchJobController\/matchingJobs$/.test(u.pathname)){ let t=''; q.on('data',c=>t+=c); q.on('end',()=>{ const b=JSON.parse(t), f=b.matching_job_filter.filters; matchReqs.push(b);
      if(failGroups&&Number(f.career_jobsite_desktop)!==1){ r.writeHead(500); return r.end('{}'); }
      const ok=new Set(f.jobsite_desktop.concat(Number(f.career_jobsite_desktop)===1?CAREER.concat('newats'):[])), l=ALLJ.filter(j=>ok.has(j.jobsite)), p=Number(b.pageIndex);
      r.writeHead(200,{'content-type':'application/json; charset=utf-8'}); r.end(JSON.stringify({status:true,tab:'x',count:l.length,offset_result_start:(p-1)*20+1,offset_result_end:p*20,allData:l.slice((p-1)*20,p*20)})); }); return; }
  r.writeHead(200,{'content-type':'text/html'});
  r.end(`<!doctype html><html><body><h1>Job apply</h1><script>
    window.viaFetch=async()=>{const r=await fetch('/api/v1/candidate/77/jobs'); const b=await r.json(); return b.data.jobs.map(j=>j.job_id);};
    window.viaXhr=(type)=>new Promise(res=>{const x=new XMLHttpRequest(); x.open('GET','/api/v1/candidate/77/jobs'); if(type) x.responseType=type;
      x.onload=()=>{const b=type==='json'?x.response:JSON.parse(x.responseText); res(b.data.jobs.map(j=>j.job_id));}; x.send();});
    window.match=(p,filt,extra,stop)=>new Promise(res=>{const x=new XMLHttpRequest(); x.open('POST','/index.php/SearchJobController/matchingJobs',true); x.setRequestHeader('Content-Type','application/json'); x.setRequestHeader('device_type','desktop');
      x.onload=()=>res({st:x.status,ct:x.getResponseHeader('content-type'),b:JSON.parse(x.responseText)}); x.onerror=()=>res('error'); x.onabort=()=>res('abort');
      x.send(JSON.stringify(Object.assign({developer_id:77,Auth_Token:'t',pageIndex:p,sortBy:'recent',api_type:'',is_sort_by:'',matching_job_filter:filt},extra||{}))); if(stop) setTimeout(()=>x.abort(),0);});
  </script></body></html>`);
});
(async()=>{
  await new Promise(r=>srv.listen(443,r));
  const prof=path.join(__dirname,'profile_qorder'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP optimhire.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  const P=await ctx.newPage(); await P.goto('https://optimhire.com/d/job-apply'); await sleep(1500);
  const f=await P.evaluate(()=>window.viaFetch()); console.log('      fetch:',f.join(' '));
  const x=await P.evaluate(()=>window.viaXhr('')); console.log('      xhr  :',x.join(' '));
  const xj=await P.evaluate(()=>window.viaXhr('json')); console.log('      xhr/json:',xj.join(' '));
  const order=['gh1','gh2','wd1','lev1','site1','li1','tj1','reed1','efc1','named'];
  check(f.join()===order.join(),'fetch: Greenhouse, Workday, Lever (your order), company site, LinkedIn, Totaljobs, Reed, then eFinancialCareers last');
  check(x.join()===order.join()&&xj.join()===order.join(),'XHR (text and json): the same order');
  check(f.indexOf('gh1')<f.indexOf('gh2')&&f.indexOf('efc1')<f.indexOf('named'),'order inside a group kept (as the site had it)');
  await set({ohPreferAts:false}); await sleep(800);
  const off=await P.evaluate(()=>window.viaFetch());
  check(off.join()===LIST.map(j=>j.job_id).join(),'"Quickest ATS first" off: the site\'s own order');
  await set({ohPreferAts:true}); await sleep(500);
  // Search Jobs: the whole list, page by page
  const M=(...a)=>P.evaluate(a=>window.match(...a),a), ids=r=>r.b.allData.map(j=>j.id), site=i=>i.replace(/\d+$/,'');
  let all=[], pages=[]; for(let p=1;p<=5;p++){ const r=await M(p,PROFILE); pages.push(r); all=all.concat(ids(r)); }
  const runs=all.map(site).filter((k,i,a)=>k!==a[i-1]); console.log('      list :',runs.join(' > '),all.length);
  check(runs.join()==='greenhouse,workable,workday,ashby,manatal,newats,linkedin,reed','Search Jobs: Greenhouse, Workable, Workday, Ashby, other ATS (a new one too), LinkedIn, Reed last, across pages');
  check(all.length===ALLJ.length&&new Set(all).size===ALLJ.length&&pages.every(r=>r.b.count===ALLJ.length&&r.st===200),`every job once, the total unchanged (${all.length} of ${ALLJ.length})`);
  check(pages.map(r=>r.b.allData.length).join()==='20,20,20,20,10'&&pages[2].b.offset_result_start===41&&pages[2].b.offset_result_end===60&&/json/.test(pages[0].ct),'20 a page, offsets and type as the site sends them');
  const m0=matchReqs[0].matching_job_filter, L=JSON.parse(m0.location_keyword);
  check(L.map(x=>x.name).join('|')==='Dublin, Ireland|United Kingdom|Manchester, UK'&&m0.search_keyword==='cloud,ai','searches with the places and keywords you saved, not the old copy');
  check(L.every(x=>x.address_components.some(c=>c.short_name===({D:'IE',U:'GB',M:'GB'})[x.place_id])),'each place carries its country code');
  matchReqs=[]; await M(1,PROFILE,{api_type:'rematch'});
  check(matchReqs[0].api_type==='rematch'&&matchReqs[0].matching_job_filter.filters.jobsite_desktop.length===4&&matchReqs.slice(1).every(b=>b.api_type===''),'new preferences: the site\'s own request first, whole');
  matchReqs=[]; const only=await M(1,Object.assign({},PROFILE,{filters:Object.assign({},FILT,{jobsite_desktop:['linkedin'],career_jobsite_desktop:0})}));
  check(matchReqs.length===1&&ids(only).every(i=>/^linkedin/.test(i)),'only LinkedIn ticked: one request, nothing added');
  check(await M(1,PROFILE,null,true)==='abort','a search the page gives up on ends as given up');
  failGroups=true; const fb=await M(1,PROFILE); failGroups=false;
  check(fb.b.allData.length===20&&fb.b.count===ALLJ.length,'a group search fails: the site\'s own list is shown');
  await set({ohPreferAts:false}); await sleep(600); matchReqs=[]; const raw=await M(1,PROFILE); await set({ohPreferAts:true}); await sleep(500);
  check(matchReqs.length===1&&ids(raw)[0]==='linkedin1','"Quickest ATS first" off: the site\'s own list, one request');
  // the job page picks an eFinancialCareers job: an ATS job waiting goes first (job board, like Reed)
  await set({ohAutoPressTs:Date.now()}); await sleep(500);
  const swapped=await sw.evaluate(async()=>{const r=await fetch('https://optimhire.com/api/v1/candidate/77/application?job_id=E1',{headers:{Auth_Token:'t'}}); const b=await r.json(); return b.data&&b.data.copilot_job_id;});
  check(swapped==='G7',`the job page picks an eFinancialCareers job → a waiting Greenhouse job is applied to first (got ${swapped})`);
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
