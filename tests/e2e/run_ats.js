// E2E: the same application — contact details, screening questions, EEO, consent boxes — laid out the
// way each supported ATS draws it, and every answer checked after the extension's run:
//   Greenhouse (new boards: react-select dropdowns), Greenhouse (old boards: native <select>),
//   Lever (radio cards + selects), Ashby (Yes/No buttons + radios), Workable (radios), Jobvite and
//   iCIMS (selects with their own "Please Select" / "— Make a Selection —"), Recruitee, Teamtailor,
//   BreezyHR and others (no adapter: the generic filler).
// Trap boxes too: a referee's e-mail, an emergency contact's phone and a middle name stay empty, and
// "experience with GitHub Actions?" / "leadership role?" get Yes, not your GitHub link or job title.
// The sites are shared out over SHARDS browsers at once (run_ats.js <ext> [name filter]).
// Expected answers are the profile's and the user's chosen defaults: authorised Yes, sponsorship No,
// heard via LinkedIn, years from the CV (9 → "6-9"), relocate Yes, not a past employee, 18+ Yes,
// gender / race declined, not a protected veteran, no disability, privacy consent ticked, job alerts not.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const SHARDS=6;
if(process.env.SHARD===undefined){
  const {spawn}=require('child_process'); let out='',left=SHARDS,failed=0;
  for(let i=0;i<SHARDS;i++){ const c=spawn(process.execPath,[__filename,...process.argv.slice(2)],{env:{...process.env,SHARD:String(i)}});
    c.stdout.on('data',d=>{out+=d;process.stdout.write(d);}); c.stderr.on('data',d=>process.stderr.write(d));
    c.on('close',code=>{ if(code) failed++; if(!--left){ console.log(failed||!/^PASS/m.test(out)?'\nFAILED':'\nALL PASS'); process.exit(failed?1:0); } }); }
  return;
}
const SHARD=+process.env.SHARD, PORT=8450+SHARD; const EXT=process.argv[2]; const ONLY=process.argv[3]||'';
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const YN=['Yes','No'];
const CHOICE=[
  {k:'auth',  q:'Are you legally authorized to work in Ireland?', o:YN, want:/^Yes$/},
  {k:'spons', q:'Will you now or in the future require sponsorship for employment visa status?', o:YN, want:/^No$/},
  {k:'hear',  q:'How did you hear about this job?', o:['Indeed','LinkedIn','Company website','Employee referral','Other'], want:/^LinkedIn$/},
  {k:'yrs',   q:'How many years of professional software engineering experience do you have?', o:['0-2 years','3-5 years','6-9 years','10+ years'], want:/^6-9/},
  {k:'reloc', q:'Are you willing to relocate for this role?', o:YN, want:/^Yes$/},
  {k:'emp',   q:'Have you previously been employed by Acme Corp?', o:YN, want:/^No$/},
  {k:'gha',   q:'Do you have hands-on experience with GitHub Actions?', o:YN, want:/^Yes$/},
  {k:'comp',  q:'Are you subject to a non-compete agreement?', o:YN, want:/^No$/},
  {k:'age',   q:'Are you at least 18 years of age?', o:YN, want:/^Yes$/},
];
const EEO=[
  {k:'gender',q:'Gender', o:['Male','Female','Non-binary','Decline to self-identify'], want:/Decline/},
  {k:'race',  q:'Race / Ethnicity', o:['Hispanic or Latino','White','Black or African American','Asian','Two or More Races','Decline to self-identify'], want:/Decline/},
  {k:'vet',   q:'Veteran Status', o:['I am a protected veteran','I am not a protected veteran','I decline to self-identify'], want:/not a protected/},
  {k:'dis',   q:'Disability Status', o:['Yes, I have a disability (or previously had a disability)','No, I do not have a disability and have not had one in the past','I do not want to answer'], want:/^No, I do not/},
];
const TEXT=[
  {k:'first', q:'First Name', id:'first_name', want:/^Maxmilliam$/},
  {k:'last',  q:'Last Name',  id:'last_name',  want:/^Okafor$/},
  {k:'email', q:'Email', id:'email', type:'email', want:/^max@example\.com$/},
  {k:'phone', q:'Phone', id:'phone', type:'tel', want:/87\s?123\s?4567/},
  {k:'city',  q:'City', id:'city', want:/^Dublin/},
  {k:'li',    q:'LinkedIn Profile', id:'linkedin', want:/linkedin\.com\/in\/test-profile/},
  {k:'co',    q:'Current Company', id:'current_company', want:/^Acme Ltd$/},
  {k:'title', q:'Current Job Title', id:'current_title', want:/^Senior Software Engineer$/},
  {k:'sal',   q:'What are your salary expectations?', id:'q_salary', want:/^9\d,?000/},
  {k:'notice',q:'What is your notice period?', id:'q_notice', want:/month/},
  {k:'lead',  q:'Have you worked in a leadership role on mobile products?', id:'q_lead', want:/^Yes/},
  {k:'refmail',q:'Reference email', id:'q_refmail', want:/^$/},
  {k:'emerg', q:'Emergency contact phone number', id:'q_emerg', want:/^$/},
  {k:'mid',   q:'Middle Name', id:'q_middle', want:/^$/},
];
const BOX=[
  {k:'privacy', q:'I agree to the processing of my personal data in accordance with the Privacy Policy *', req:true, want:true},
  {k:'alerts',  q:'Send me job alerts and news about similar roles', req:false, want:false},
];
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
// ---- widget renderers -------------------------------------------------------------------------
const R={
  select:(f,ph='Select...')=>`<div class="field"><label for="${f.k}">${esc(f.q)} *</label><select id="${f.k}" name="${f.k}" required data-k="${f.k}" data-w="select"><option value="">${ph}</option>${f.o.map((o,i)=>`<option value="${100+i}">${esc(o)}</option>`).join('')}</select></div>`,
  radio:(f,wrap='field')=>`<fieldset class="${wrap}" data-k="${f.k}" data-w="radio"><legend>${esc(f.q)} *</legend>${f.o.map((o,i)=>`<label><input type="radio" name="${f.k}" value="${esc(o)}" required> ${esc(o)}</label>`).join(' ')}</fieldset>`,
  lever:(f)=>`<li class="application-question" data-k="${f.k}" data-w="radio"><div class="application-label"><div class="text">${esc(f.q)}<span class="required">✱</span></div></div><div class="application-field"><ul data-qa="multiple-choice">${f.o.map(o=>`<li><label><input type="radio" name="cards[${f.k}][field0]" value="${esc(o)}" required><span class="application-answer-alternative">${esc(o)}</span></label></li>`).join('')}</ul></div></li>`,
  buttons:(f)=>`<div class="_fieldEntry_1 field" data-k="${f.k}" data-w="buttons"><label class="_label_1 _required">${esc(f.q)}</label><div class="_yesno_1">${f.o.map(o=>`<button type="button" class="_option_1" onclick="for(const b of this.parentNode.children)b.classList.remove('_active_1');this.classList.add('_active_1');this.parentNode.nextElementSibling.checked=${o==='Yes'};this.parentNode.dataset.v='${o}'">${o}</button>`).join('')}</div><input type="checkbox" name="${f.k}" style="display:none"></div>`,
  combo:(f)=>`<div class="field" data-k="${f.k}" data-w="combo"><label id="${f.k}-label" for="${f.k}">${esc(f.q)}<span aria-hidden="true">*</span></label><div class="select__container"><div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div><div class="select__input-container"><input class="select__input" role="combobox" aria-expanded="false" aria-haspopup="true" aria-autocomplete="list" aria-required="true" id="${f.k}" aria-labelledby="${f.k}-label" autocomplete="off" value=""></div></div><div class="select__indicators"><button type="button" class="select__dropdown-indicator" tabindex="-1" aria-label="Toggle flyout">▾</button></div></div></div><script type="application/json" class="opts">${JSON.stringify(f.o)}</script></div>`,
  text:(f,lbl)=>`<div class="field"><label for="${f.id}">${esc(f.q)}${/sal|notice|lead|ref|emerg|mid/.test(f.k)?'':' *'}</label>${/notice|sal/.test(f.k)&&lbl==='ta'?`<textarea id="${f.id}" name="${f.id}"></textarea>`:`<input id="${f.id}" name="${f.id}" type="${f.type||'text'}" ${/sal|notice|co|title|li|lead|ref|emerg|mid/.test(f.k)?'':'required'}>`}</div>`,
  box:(f)=>`<div class="field"><label><input type="checkbox" id="cb_${f.k}" name="${f.k}" ${f.req?'required':''}> ${esc(f.q)}</label></div>`,
};
// react-select-like behaviour (Greenhouse's new boards): menu opens on mousedown / typing, filters, a
// click on an option shows it as select__single-value and clears the input.
const COMBO_JS=`<script>
document.querySelectorAll('[data-w=combo]').forEach(w=>{
  const opts=JSON.parse(w.querySelector('.opts').textContent), inp=w.querySelector('input'), ctl=w.querySelector('.select__control'), vc=w.querySelector('.select__value-container');
  let menu=null;
  const close=()=>{ if(menu){menu.remove();menu=null;} inp.setAttribute('aria-expanded','false'); };
  const pick=o=>{ vc.querySelectorAll('.select__placeholder,.select__single-value').forEach(n=>n.remove());
    const sv=document.createElement('div'); sv.className='select__single-value'; sv.textContent=o; vc.insertBefore(sv,vc.firstChild);
    w.dataset.v=o; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(inp,''); close(); };
  const open=()=>{ close(); menu=document.createElement('div'); menu.className='select__menu'; menu.setAttribute('role','listbox'); menu.id=inp.id+'-listbox';
    const q=inp.value.toLowerCase(); opts.filter(o=>o.toLowerCase().includes(q)).forEach((o,i)=>{ const d=document.createElement('div'); d.className='select__option'; d.setAttribute('role','option'); d.id=inp.id+'-option-'+i; d.textContent=o;
      d.addEventListener('mousedown',e=>e.preventDefault()); d.addEventListener('click',()=>pick(o)); menu.appendChild(d); });
    if(!menu.children.length){ const d=document.createElement('div'); d.className='select__menu-notice--no-options'; d.textContent='No options'; menu.appendChild(d); }
    w.querySelector('.select__container').appendChild(menu); inp.setAttribute('aria-expanded','true'); inp.setAttribute('aria-controls',menu.id); };
  ctl.addEventListener('mousedown',e=>{ if(e.target!==inp) e.preventDefault(); inp.focus(); menu?close():open(); });
  inp.addEventListener('input',()=>{ const ph=vc.querySelector('.select__placeholder'); if(ph) ph.style.display=inp.value?'none':''; open(); });
  inp.addEventListener('keydown',e=>{ if(e.key==='Enter'&&menu&&menu.querySelector('[role=option]')){ e.preventDefault(); pick(menu.querySelector('[role=option]').textContent);} if(e.key==='Escape') close(); });
  inp.addEventListener('blur',()=>setTimeout(close,150));
});</script>`;
// ---- sites ------------------------------------------------------------------------------------
const SITES=[
 {name:'Greenhouse (new)', host:'job-boards.greenhouse.io', path:'/acme/jobs/4001', ats:'Greenhouse', ch:'combo', eeo:'combo'},
 {name:'Greenhouse (old)', host:'boards.greenhouse.io', path:'/acme/jobs/4002', ats:'Greenhouse', ch:f=>R.select(f,'--'), eeo:f=>R.select(f,'Please select')},
 {name:'Lever', host:'jobs.lever.co', path:'/acme/5001/apply', ats:'Lever', ch:'lever', eeo:f=>R.select(f,'Select ...'), ids:{first_name:null,last_name:null,name:'name',email:'email',phone:'phone',linkedin:'urls[LinkedIn]',current_company:'org'}},
 {name:'Ashby', host:'jobs.ashbyhq.com', path:'/acme/7001/application', ats:'Ashby', ch:f=>f.o===YN?R.buttons(f):R.radio(f), eeo:'radio', ids:{first_name:null,last_name:null,name:'_systemfield_name',email:'_systemfield_email',phone:'_systemfield_phone',linkedin:'_systemfield_linkedin'}},
 {name:'Workable', host:'apply.workable.com', path:'/acme/j/ABCD1234/apply/', ats:'Workable', ch:'radio', eeo:'radio', ids:{first_name:'firstname',last_name:'lastname'}},
 {name:'Jobvite', host:'jobs.jobvite.com', path:'/acme/job/oXYZ/apply', ats:'Jobvite', ch:f=>R.select(f,'Please Select'), eeo:f=>R.select(f,'Please Select')},
 {name:'iCIMS', host:'careers-acme.icims.com', path:'/jobs/1234/software-engineer/candidate', ats:'iCIMS', ch:f=>R.select(f,'— Make a Selection —'), eeo:f=>R.select(f,'— Make a Selection —')},
 {name:'Recruitee', host:'acme.recruitee.com', path:'/o/software-engineer/c/new', ats:'Recruitee', ch:'radio', eeo:f=>R.select(f,'Select an option')},
 {name:'Teamtailor', host:'acme.teamtailor.com', path:'/jobs/123-software-engineer/applications/new', ats:'Teamtailor', ch:f=>R.select(f,'Choose'), eeo:f=>R.select(f,'Choose')},
 {name:'BreezyHR', host:'acme.breezy.hr', path:'/p/abc123-software-engineer/apply', ats:'BreezyHR', ch:'radio', eeo:f=>R.select(f,'Select')},
 {name:'SmartRecruiters', host:'jobs.smartrecruiters.com', path:'/Acme/123-software-engineer', ats:'SmartRecruiters', ch:'radio', eeo:f=>R.select(f,'Select')},
 {name:'JazzHR', host:'acme.applytojob.com', path:'/apply/abc/Software-Engineer', ats:'JazzHR', ch:f=>R.select(f,'-- Select --'), eeo:f=>R.select(f,'-- Select --')},
 {name:'Pinpoint', host:'acme.pinpointhq.com', path:'/postings/1/applications/new', ats:'Pinpoint', ch:'radio', eeo:f=>R.select(f,'Please select')},
 {name:'Paylocity', host:'recruiting.paylocity.com', path:'/Recruiting/Jobs/Apply/1', ats:'Paylocity', ch:'radio', eeo:f=>R.select(f,'Select')},
 {name:'SuccessFactors', host:'career5.successfactors.eu', path:'/career?career_job_req_id=1', ats:'SuccessFactors', ch:f=>R.select(f,'No Selection'), eeo:f=>R.select(f,'No Selection')},
 {name:'UKG', host:'recruiting.ultipro.com', path:'/ACM1/JobBoard/1/OpportunityApply', ats:'UKG', ch:'radio', eeo:f=>R.select(f,'Select...')},
 {name:'Avature', host:'acme.avature.net', path:'/careers/ApplicationMethods?jobId=1', ats:'Avature', ch:f=>R.select(f,'Select an option'), eeo:f=>R.select(f,'Select an option')},
 {name:'Rippling', host:'ats.rippling.com', path:'/acme/jobs/1/apply', ats:'Rippling', ch:'combo', eeo:'combo'},
 {name:'Personio', host:'acme.jobs.personio.com', path:'/job/1/apply', ats:'Personio', ch:f=>R.select(f,'Please select'), eeo:f=>R.select(f,'Please select')},
 {name:'ADP', host:'workforcenow.adp.com', path:'/mascsr/default/apply.html', ats:'ADP', ch:f=>R.select(f,'-- Select --'), eeo:f=>R.select(f,'-- Select --')},
 {name:'Taleo', host:'acme.taleo.net', path:'/careersection/2/jobapply.ftl', ats:'Taleo', ch:'radio', eeo:f=>R.select(f,'Not Specified')},
 {name:'BrassRing', host:'sjobs.brassring.com', path:'/TGnewUI/Apply/1', ats:'BrassRing', ch:f=>R.select(f,'Select'), eeo:f=>R.select(f,'Select')},
 {name:'Comeet', host:'www.comeet.com', path:'/jobs/acme/1/apply', ats:'Comeet', ch:'radio', eeo:f=>R.select(f,'Select')},
 {name:'Zoho Recruit', host:'acme.zohorecruit.com', path:'/jobs/Careers/1/apply', ats:'Zoho', ch:f=>R.select(f,'-None-'), eeo:f=>R.select(f,'-None-')},
];
function form(s){
  const ren=x=>typeof x==='function'?x:(f=>R[x](f));
  const ids=s.ids||{};
  const text=[]; let nameDone=false;
  for(const f of TEXT){
    let id=f.id; if(f.id in ids){ id=ids[f.id]; }
    if(id===null){ if(!nameDone&&ids.name){ nameDone=true; text.push(`<div class="field"><label for="${ids.name}">Full name *</label><input id="${ids.name}" name="${ids.name}" required></div>`);} continue; }
    text.push(R.text({...f,id},'ta'));
  }
  return `<h1>Senior Software Engineer</h1><p>Acme Corp · Dublin, Ireland</p><form id="application-form">
<div id="contact">${text.join('\n')}</div>
<div id="questions">${CHOICE.map(ren(s.ch)).join('\n')}</div>
<div id="eeo"><h3>Voluntary Self-Identification</h3>${EEO.map(ren(s.eeo)).join('\n')}</div>
${BOX.map(R.box).join('\n')}
<button type="submit" id="submit-app" onclick="__c.send++">Submit application</button></form>${COMBO_JS}`;
}
const page=body=>`<!doctype html><html><head><meta charset="utf-8"><title>Apply - Senior Software Engineer</title><style>.field{margin:8px 0}label{display:block}fieldset{border:0}.select__menu{border:1px solid #888;background:#fff}.select__option{padding:4px}._active_1{background:#36f;color:#fff}</style></head><body><script>window.__c={send:0};
document.addEventListener('submit',e=>e.preventDefault(),true);</script>${body}</body></html>`;
const srv=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  const host=String(q.headers.host||'').split(':')[0]; const s=SITES.find(x=>x.host===host);
  if(q.method!=='GET'){ r.writeHead(405); return r.end(); }
  r.writeHead(200,{'content-type':'text/html'}); r.end(page(s?form(s):'<h1>?</h1>'));
});
const READ=()=>{
  const out={};
  document.querySelectorAll('[data-k]').forEach(w=>{ const k=w.dataset.k, t=w.dataset.w;
    if(t==='select') out[k]=w.value?w.options[w.selectedIndex].text:'';
    else if(t==='radio'){ const c=w.querySelector('input:checked'); out[k]=c?c.value:''; }
    else out[k]=w.dataset.v||(t==='buttons'?(w.querySelector('._yesno_1').dataset.v||''):'');
    if(t==='buttons') out[k]=w.querySelector('._yesno_1').dataset.v||'';
  });
  document.querySelectorAll('#contact input,#contact textarea').forEach(i=>out['#'+i.id]=i.value);
  document.querySelectorAll('input[type=checkbox][id^=cb_]').forEach(c=>out[c.id]=c.checked);
  out.__send=__c.send; return out;
};
(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  const prof=path.join(__dirname,'profile_ats_'+SHARD); fs.rmSync(prof,{recursive:true,force:true});
  const hosts=SITES.map(s=>`MAP ${s.host} 127.0.0.1:${PORT}`).join(',');
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:1100,height:900},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,`--host-resolver-rules=${hosts}`,'--ignore-certificate-errors','--no-proxy-server']});
  await ctx.route('**/*',rt=>{ const u=rt.request().url(); if(rt.request().method()!=='GET'&&!/^chrome-extension:/.test(u)) return rt.abort(); return rt.continue(); });
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await sleep(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  // OptimHire empties its storage once, on install. On a busy machine that came after the first
  // form's details were set, and that form stayed empty: wait for it (a marker disappears).
  await set({__installing:1});
  for(let i=0;i<40&&await qm.evaluate(()=>new Promise(r=>chrome.storage.local.get('__installing',x=>r(!!x.__installing))));i++) await sleep(500);
  const summary=[];
  const mine=SITES.filter(s=>!ONLY||s.name.toLowerCase().includes(ONLY.toLowerCase())).filter((_,i)=>i%SHARDS===SHARD);
  for(const s of mine){
    const url=`https://${s.host}${s.path}`;
    await set({isAutoProcessStartJob:true,ohAutomationDisabled:false,ohMyPhone:'+353 87 123 4567',candidateDetails:{first_name:'Maxmilliam',last_name:'Okafor'},
      autoApplyState:{isActive:true,applicationDetails:{copilot_job_id:'A'+Date.now(),ats_name:s.ats,source:{apply_now_url:url},
        seeker:{first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',city:'Dublin',country:'Ireland',mobile_code:'353',mobile_num:'871234567',
          linkedin_profile_url:'https://www.linkedin.com/in/test-profile',current_title:'Senior Software Engineer',current_company:'Acme Ltd',expected_salary:'90000'}}}});
    const P=await ctx.newPage(); const logs=[]; P.on('console',m=>{const t=m.text(); if(/OH-Patch|error/i.test(t)) logs.push(t);}); P.on('pageerror',e=>logs.push('PAGEERR '+e.message));
    await P.goto(url);
    let v, prev='', stable=0;
    for(let i=0;i<40;i++){ await sleep(1000); v=await P.evaluate(READ); const j=JSON.stringify(v); if(j===prev){ /* nothing filled yet: a busy machine has not started, keep waiting (40 s at most) */ if(++stable>=6&&i>12&&Object.values(v||{}).some(x=>x&&String(x).trim())) break; } else stable=0; prev=j; }
    const miss=[];
    for(const f of [...CHOICE,...EEO]) if(!f.want.test(v[f.k]||'')) miss.push(`${f.k}="${v[f.k]||''}"`);
    const ids=s.ids||{};
    for(const f of TEXT){ let id=f.id in ids?ids[f.id]:f.id; if(id===null) continue; if(!f.want.test(v['#'+id]||'')) miss.push(`${f.k}="${String(v['#'+id]||'').slice(0,40)}"`); }
    if(ids.name&&!/^Maxmilliam Okafor$/.test(v['#'+ids.name]||'')) miss.push(`name="${v['#'+ids.name]}"`);
    for(const b of BOX) if(v['cb_'+b.k]!==b.want) miss.push(`${b.k}=${v['cb_'+b.k]}`);
    check(!miss.length,`${s.name}: every field answered right${miss.length?' — wrong/empty: '+miss.join(', '):''}`);
    if(miss.length&&process.env.LOGS) console.log(logs.slice(-40).map(l=>'      '+l.slice(0,220)).join('\n'));
    summary.push([s.name,miss.length]);
    await P.close();
  }
  await ctx.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
