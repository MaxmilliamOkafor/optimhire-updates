// E2E: the generic filler on a German form (and the answers it used to get wrong on any form).
// Labels in other languages are read in English (Vorname, Nachname, Telefonnummer, PLZ, Wohnort);
// date of birth is never filled; a monthly salary is the yearly one / 12; "Herr / Frau / Divers",
// "männlich / weiblich / Keine Angabe" and "Ja / Nein" options are matched by meaning; a numeric
// option id no longer gets an answer wiped back to "Yes"; "I do not have a disability" picks "No"
// (it used to default to Yes); the privacy consent is ticked (also an ARIA checkbox) but the
// newsletter / job-alert opt-ins are not; a field marked only with "✱" counts as required.
const path=require('path'), https=require('https'), fs=require('fs');
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js');
const EXT=process.argv[2];
let bad=0; const T0=Date.now(); const check=(c,m)=>{console.log((c?'PASS':'FAIL').padEnd(5),m,'['+Math.round((Date.now()-T0)/1000)+'s]'); if(!c)bad++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const site=https.createServer({key:fs.readFileSync(path.join(__dirname,'oh_key.pem')),cert:fs.readFileSync(path.join(__dirname,'oh_cert.pem'))},(q,r)=>{
  r.writeHead(200,{'content-type':'text/html; charset=utf-8'}); r.end(fs.readFileSync(path.join(__dirname,'site','de_form.html')));});
(async()=>{
  await new Promise(r=>site.listen(443,r));
  const prof=path.join(__dirname,'profile_multilang'); fs.rmSync(prof,{recursive:true,force:true});
  const ctx=await chromium.launchPersistentContext(prof,{channel:'chromium',headless:true,ignoreHTTPSErrors:true,viewport:{width:900,height:1400},
    args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`,'--host-resolver-rules=MAP acme.jobylon.com 127.0.0.1','--ignore-certificate-errors','--no-proxy-server']});
  let sw=ctx.serviceWorkers()[0]; if(!sw) sw=await ctx.waitForEvent('serviceworker'); const id=sw.url().split('/')[2];
  const qm=await ctx.newPage(); await qm.goto(`chrome-extension://${id}/tabs/jobQueue.html`); await qm.waitForTimeout(1500);
  const set=o=>qm.evaluate(o=>new Promise(r=>chrome.storage.local.set(o,r)),o);
  const U='https://acme.jobylon.com/applications/jobs/123/create/';
  const seeker={first_name:'Maxmilliam',last_name:'Okafor',email:'max@example.com',mobile_code:'353',mobile_num:'871234567',city:'Dublin',country:'Ireland',postal_code:'D02 X285',gender:'male',expected_salary:'72000'};
  await set({isAutoProcessStartJob:true,ohAutomationDisabled:false,candidateDetails:{first_name:'Maxmilliam',last_name:'Okafor'},
    autoApplyState:{isActive:true,applicationDetails:{copilot_job_id:'ML1',ats_name:'Jobylon',seeker,source:{apply_now_url:U}}}});
  const P=await ctx.newPage(); await P.goto(U);
  const val=s=>P.evaluate(s=>{const e=document.querySelector(s); return e.tagName==='SELECT'?(e.options[e.selectedIndex]||{}).text:e.value;},s);
  for(let i=0;i<30;i++){ await sleep(1000); if(await P.evaluate(()=>document.getElementById('vn').value&&document.getElementById('dsgvo').checked)) break; }
  await sleep(4000);   // let every pass (incl. the required sweep) run
  const v={}; for(const k of ['#anrede','#vn','#nn','#em','#tel','#plz','#ort','#gd','#geh','#sex','#travel','#crim','#komm']) v[k]=await val(k);
  const st=await P.evaluate(()=>({dis:[...document.querySelectorAll('[name=dis]')].find(r=>r.checked)?.id||'', prev:[...document.querySelectorAll('[name=prev]')].find(r=>r.checked)?.id||'',
    dsgvo:document.getElementById('dsgvo').checked, news:document.getElementById('news').checked, alerts:document.getElementById('alerts').checked, pp:document.getElementById('pp').getAttribute('aria-checked')}));
  console.log('      '+JSON.stringify(v)); console.log('      '+JSON.stringify(st));
  check(v['#vn']==='Maxmilliam'&&v['#nn']==='Okafor','Vorname / Nachname → first / last name');
  check(v['#em']==='max@example.com','E-Mail-Adresse → email (not taken for an address)');
  check(/871234567|87\s?123\s?4567/.test(v['#tel'].replace(/\s/g,'')),`Telefonnummer → phone ("${v['#tel']}")`);
  check(v['#plz']==='D02 X285','PLZ → postcode');
  check(v['#ort']==='Dublin','Wohnort → city');
  check(v['#gd']==='','Geburtsdatum (date of birth) is never filled');
  check(v['#geh']==='6000',`Gehaltsvorstellung (monatlich) → the yearly 72000 / 12 ("${v['#geh']}")`);
  check(v['#anrede']==='Herr','Anrede: "Herr" for a male profile (the honorific by meaning)');
  check(v['#sex']==='Keine Angabe','Geschlecht: "prefer not to say" → "Keine Angabe"');
  check(v['#travel']==='Ja','a German yes/no list ("Bitte wählen" on value 0) gets "Ja" — and keeps it (numeric option ids are not wiped)');
  check(v['#crim']==='No','"No" to a criminal-record question stays "No" (the old pass reset numeric-id answers to "Yes")');
  check(st.dis==='dis_n','"Do you have a disability?" → "No" (it used to default to "Yes")');
  check(st.prev==='prev_n','"Have you previously worked for this company?" → "No"');
  check(v['#komm']==='N/A','a field marked only with "✱" counts as required (filled by the required sweep)');
  check(st.dsgvo===true,'German privacy consent ("Datenschutzerklärung … stimme zu") ticked');
  check(st.news===false&&st.alerts===false,'newsletter / job-alert opt-ins left unticked');
  check(st.pp==='true','an ARIA checkbox (role=checkbox) privacy consent ticked once — not toggled back off');
  console.log(bad?`\n${bad} FAILED`:'\nALL PASS'); await ctx.close(); site.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e); process.exit(2);});
