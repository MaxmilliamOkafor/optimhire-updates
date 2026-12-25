// The job read off a page (title, employer, the whole ad), the cover letter that names it, and its PDF.
// Pages are made up, in the shapes the real sites use. Extra args: saved real pages to print (no checks).
const {chromium}=require(require('child_process').execSync('npm root -g').toString().trim()+'/playwright/index.js'); const fs=require('fs'),path=require('path');
const [ext,...saved]=process.argv.slice(2);
const src=fs.readFileSync(path.join(ext,'assets/optimhire-patch.js'),'utf8').replace(/\r\n/g,'\n');
const cut=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);if(i<0||j<0)throw new Error('not found: '+a);return src.slice(i,j);};
const code='const $=s=>document.querySelector(s),$$=s=>Array.from(document.querySelectorAll(s)),HOST=location.hostname;\n'+
  cut('  const JOB_SITE_NAME_RE','  /* ── T29:')+cut('  function leverAdText','  async function cvLib()')+
  ';window.t={ctx:extractJobContext,letter:generateCoverLetter,ad:jobAdText};';
let bad=0; const check=(ok,name,got)=>{console.log((ok?'PASS  ':'FAIL  ')+name);if(!ok){bad++;console.log('        got',JSON.stringify(got));}};
const me={first_name:'Jane',last_name:'Doe',email:'jane.doe@example.com',mobile_code:'353',mobile_num:'85 123 4567',city:'Dublin',linkedin_profile_url:'https://www.linkedin.com/in/jane-doe-example/'};
const long=w=>(w+' ').repeat(90);
const lever=`<title>Acme Energy Group - Backend Engineer - Python</title><div class="posting-page"><div class="content"><div class="section page-centered posting-header"><div class="posting-headline"><h2>Backend Engineer - Python</h2></div></div>
 <div class="section-wrapper"><div class="section page-centered" data-qa="job-description"><div>${long('intro')}</div></div><div class="section page-centered"><h3>What you'll need</h3><ul class="posting-requirements" data-qa="posting-requirements"><li>Kubernetes in production</li><li>Terraform</li></ul></div><div class="section page-centered" data-qa="closing-description">Closing words</div></div></div></div>`;
const PAGES={
 'https://jobs.lever.co/acme/1':lever,
 'https://jobs.lever.co/acme/1/apply':'<title>Acme Energy Group - Backend Engineer - Python</title><div class="posting-header"><h2>Backend Engineer - Python</h2></div><form><textarea name="comments"></textarea></form>',
 'https://jobs.smartrecruiters.com/Acme/2':`<title>Acme Senior Engineer | SmartRecruiters</title><main itemscope itemtype="http://schema.org/JobPosting"><h1 itemprop="title">Senior Engineer</h1><div itemprop="hiringOrganization" itemscope itemtype="http://schema.org/Organization"><meta itemprop="name" content="Acme"></div><div itemprop="description"><p>${long('about')}</p></div><div itemprop="qualifications"><p>Rust and Go</p></div></main>`,
 'https://jobs.ashbyhq.com/acme/3':'<title>Full-Stack Engineer (Backend Leaning) @ Acme Labs</title><h1>Full-Stack Engineer (Backend Leaning)</h1>',
 'https://careers.example.com/4':'<title>Senior Engineer - Python | Acme</title><h1>Senior Engineer</h1>',
 'https://careers.example.com/5':'<title>Senior Engineer - Python</title><h1>Senior Engineer</h1>',
 'https://careers.example.com/6':'<title>Branch Manager at Acme | Acme Careers</title><meta property="og:site_name" content="Acme Careers"><h1>Apply for this job</h1>',
 'https://boards.greenhouse.io/7':`<title>Job Application for Data Engineer at Acme</title><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"JobPosting","title":"Data Engineer","hiringOrganization":{"name":"Acme"},"description":"&lt;p&gt;${long('data')}&lt;/p&gt;&lt;p&gt;Airflow&lt;/p&gt;"}]}</script><h1>Data Engineer</h1>`,
 'https://careers.example.com/8':'<title>Jobs</title><div itemscope itemtype="https://schema.org/JobPosting"><span itemprop="title">One</span></div><div itemscope itemtype="https://schema.org/JobPosting"><span itemprop="title">Two</span></div>',
};
(async()=>{
  const b=await chromium.launch({headless:true}); const c=await b.newContext();
  await c.route('**/*',r=>{const h=PAGES[r.request().url()];return r.fulfill(h?{contentType:'text/html; charset=utf-8',body:h}:{status:404,body:''});});
  const p=await c.newPage();
  const at=async(u,prof)=>{await p.goto(u);await p.addScriptTag({content:code});return p.evaluate(async x=>({...t.ctx(),letter:t.letter(x),ad:await t.ad()}),prof||{first_name:'Jane',last_name:'Doe'});};
  let r=await at('https://jobs.lever.co/acme/1');
  check(r.title==='Backend Engineer - Python'&&r.company==='Acme Energy Group','Lever: the employer is the employer, the job the job',r);
  check(/intro/.test(r.ad)&&/Kubernetes in production/.test(r.ad)&&/Closing words/.test(r.ad),'Lever: the whole ad, requirements included',r.ad.slice(-200));
  r=await at('https://jobs.lever.co/acme/1/apply');
  check(r.company==='Acme Energy Group'&&/Terraform/.test(r.ad),'Lever form page: the ad is read from the posting',[r.company,r.ad.slice(-120)]);
  r=await at('https://jobs.smartrecruiters.com/Acme/2');
  check(r.title==='Senior Engineer'&&r.company==='Acme'&&/Rust and Go/.test(r.ad),'SmartRecruiters: marked-up ad read whole',[r.title,r.company]);
  r=await at('https://jobs.ashbyhq.com/acme/3'); check(r.company==='Acme Labs','Ashby: "Job @ Employer"',r);
  r=await at('https://careers.example.com/4'); check(r.company==='Acme'&&!/Dear Python/.test(r.letter),'"Senior Engineer - Python | Acme": Acme, not Python',r);
  r=await at('https://careers.example.com/5'); check(r.company===''&&/^Dear Hiring Team,/.test(r.letter),'no sure employer: none is named',r);
  r=await at('https://careers.example.com/6'); check(r.title==='Branch Manager'&&r.company==='Acme','a form headed "Apply for this job": read from the tab',r);
  r=await at('https://boards.greenhouse.io/7'); check(r.company==='Acme'&&/Airflow/.test(r.ad)&&!/<p>/.test(r.ad),'JobPosting data, in a @graph, escaped HTML',[r.company,r.ad.slice(-60)]);
  check(r.letter==='Dear Acme Hiring Team,\n\nI am applying for the Data Engineer role at Acme. My background and skills match what the role asks for, and I would welcome a conversation about how I can help.\n\nKind regards,\nJane Doe','no letter of your own: short, says it once',r.letter);
  r=await at('https://careers.example.com/8'); check(r.title!=='One'&&r.title!=='Two','a list of jobs is no job',r);
  const whole='Dear Hiring Manager,\n\nMy own words.\n\nBest regards,\nJane Doe';
  r=await at('https://boards.greenhouse.io/7',{first_name:'Jane',last_name:'Doe',cover_letter:whole}); check(r.letter===whole,'your whole letter goes in untouched',r.letter);
  r=await at('https://boards.greenhouse.io/7',{first_name:'Jane',last_name:'Doe',cover_letter:'I am applying because I build data pipelines.'});
  check((r.letter.match(/apply/g)||[]).length===1&&/^Dear Acme/.test(r.letter)&&/Jane Doe$/.test(r.letter),'the middle of a letter gets a greeting and your name, nothing twice',r.letter);
  // the PDF
  await p.addScriptTag({path:path.join(ext,'assets/wd-cvtext.js')});
  const pdf=(text)=>p.evaluate(async([text,me])=>{const d=window.__ohCv.coverLetter({text,person:me,title:'Data Engineer'});let back='';try{back=(await window.__ohCv.read(d.base64,d.mime)).text;}catch(e){back='ERR '+e.message;}return{name:d.fileName,b64:d.base64,back};},[text,me]);
  const n=(s,x)=>s.split(x).length-1;
  let d=await pdf('Jane Doe\njane.doe@example.com | +353 85 123 4567\nDublin, Ireland\n1 January 2026\n\nHiring Manager\nAcme\n\nDear Hiring Manager,\n\nI build data pipelines and would like to do so at Acme.\n\nKind regards,\n[Your Name]');
  check(d.name==='Jane-Doe-Data-Engineer-Cover-Letter.pdf'&&n(d.back,'jane.doe@example.com')===1&&n(d.back,'Jane Doe')===2&&!/1 January 2026|\[Your/.test(d.back),'PDF: one header, not two',d.back);
  check(/Hiring Manager\s+Acme/.test(d.back)&&/linkedin\.com\/in\/jane-doe-example/.test(d.back)&&!/https/.test(d.back),'PDF: who it is to stays; LinkedIn in the contact line',d.back);
  if(process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT,Buffer.from(d.b64,'base64'));
  d=await pdf('Dear Hiring Manager,\n\nI build data pipelines and would like to do so at Acme.\n\nKind regards,'); check(/Kind regards,\s*Jane Doe/.test(d.back),'PDF: a sign-off gets your name',d.back);
  for(const f of saved){ const u='https://saved.example.com/'+path.basename(f); PAGES[u]=fs.readFileSync(f,'utf8').replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>/gi,''); const x=await at(u); console.log('      '+path.basename(f)+':',JSON.stringify([x.title,x.company,x.ad.length])); }
  console.log(bad?`${bad} FAILED`:'ALL PASS'); await b.close(); process.exit(bad?1:0);
})().catch(e=>{console.log('FAIL  crashed: '+e.message);process.exit(1);});
