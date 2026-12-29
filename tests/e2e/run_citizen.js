/* Two citizenships (28 Dec 2026). OptimHire keeps no citizenship, so "Are you a US citizen?"
   and "Do you hold dual citizenship?" were always No. The patch is run on a blank Greenhouse
   page and asked through the hook the Workday engine uses.
   Usage: node run_citizen.js <extension folder> */
const fs = require('fs'), path = require('path');
const { chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright/index.js');
let fails = 0;
const check = (ok, name, got) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' → ' + JSON.stringify(got))); };
(async () => {
  const src = fs.readFileSync(path.join(process.argv[2], 'assets/optimhire-patch.js'), 'utf8')
    .replace('window.__ohKnockout = ', 'window.__setProfile = (p) => { _koProfile = p; }; window.__setCv = (c) => { _koCv = c; }; window.__guess = guessValue; window.__ohKnockout = ');
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Engineer</title><body></body>' }));
  await p.goto('https://job-boards.greenhouse.io/acme/jobs/1');
  await p.evaluate(() => {
    const ev = { addListener() {} }, st = { get: (k, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); }, set: (o, cb) => { if (cb) cb(); return Promise.resolve(); }, remove: () => Promise.resolve() };
    window.chrome = { runtime: { id: 'x', getURL: (x) => x, sendMessage: (m, cb) => { if (typeof cb === 'function') cb(); return Promise.resolve(); }, onMessage: ev, getManifest: () => ({ version: '1' }) }, storage: { local: st, sync: st, session: st, onChanged: ev } };
  });
  await p.evaluate(src);
  const ask = (q, opts, prof) => p.evaluate(([q, o, prof]) => { window.__setProfile(prof); return window.__ohKnockout(q, o); }, [q, opts, prof || { country: 'Ireland' }]);
  const YN = ['Yes', 'No'], ADD = 'Do you hold an ADDITIONAL citizenship, nationality, or permanent residency of any other country that is NOT Iran, Cuba, Syria or North Korea?';
  const t = async (q, opts, want, prof, note) => { const g = await ask(q, opts, prof); check(g === want, q.slice(0, 70) + (note || '') + ': ' + want, g); };
  await t(ADD, ['N/A', 'Yes', 'No'], 'N/A', null, ' (N/A offered, as the form asks after a No)');
  await t(ADD, YN, 'Yes');
  for (const q of ['Are you a British citizen?', 'Are you a UK citizen?', 'Are you a UK national?', 'Do you hold British citizenship?', 'Do you hold more than one citizenship?', 'Do you hold dual citizenship?', 'Are you a citizen of more than one country?', 'Are you a US citizen?', 'Are you a U.S. citizen?', 'Are you an Irish citizen?', 'Are you a US Citizen, green card holder or a protected person under 8 USC 1324b?']) await t(q, YN, 'Yes');
  for (const q of ['Are you a German citizen?', 'Are you a citizen, national or permanent resident of Iran, Cuba, North Korea or Syria?']) await t(q, YN, 'No');
  // 29 Dec 2026: languages you do not speak, and a former employer named in the middle.
  for (const q of ['Do you have at least bilingual Spanish level in both oral and written communication?', 'Are you fluent in German?', 'Are you fluent in English and German?', 'Do you speak Dutch?', 'Are you a former Motive Employee?']) await t(q, YN, 'No');
  for (const q of ['Do you speak French fluently?', 'Are you fluent in English?', 'Are you fluent in French or Spanish?']) await t(q, YN, 'Yes');
  await t('Citizenship Status', ['Citizen (Ireland)', 'Citizen (United States)', 'Non EU Citizen'], 'Citizen (Ireland)');
  await t('What is your work authorization status?', ['No answer', 'U.S. Citizen/Permanent Resident', 'I have an ongoing application for a permit', 'Irish citizen'], 'Irish citizen');
  await t('What is your work authorization status in the United Kingdom?', ['U.S. Citizen', 'Irish citizen', 'British citizen'], 'British citizen');
  await t('What is your work authorization status in the United Kingdom?', ['U.S. Citizen', 'I need a visa', 'Irish citizen'], 'Irish citizen');
  await t('Do you hold dual citizenship?', YN, 'No', { country: 'France', citizenship: 'French' }, ' (a profile that states one)');
  { // Bound by no agreement (29 Dec 2026)
    const HELD = [
     "Are you bound by a continuing confidentiality or patent agreement or any agreements that contain a restrictive covenant including a non-compete, non-solicitation or non-disclosure?",
     "Are you subject to a non-compete agreement?",
     "Are you restricted by a non-competition clause?",
     "Are you bound by any confidentiality agreement?",
     "Are you currently bound by a confidentiality, non-disclosure or invention assignment agreement with a current or former employer?",
     "Are you party to any non-disclosure agreement (NDA) with a previous employer?",
     "Do you have any patent or invention assignment agreements with a former employer?",
     "Do you have any agreements with current or former employers that would restrict your ability to work for us?",
     "Have you signed a non-compete, non-solicit or confidentiality agreement with your current employer?",
     "Are you under any contractual obligation or restrictive covenant that could limit your ability to perform this job?",
     "Are you bound by any agreements, such as non-solicitation or trade secret agreements, that may affect your employment with us?",
     "Are you subject to any post-employment restrictions?",
     "Do you have a non-compete?"
    ];
    const FREE = [
     "Are you free from any non-compete or restrictive covenant?",
     "Can you confirm that you are not bound by any non-compete agreement?"
    ];
    const OTHER = [
     "Are you willing to sign a confidentiality agreement?",
     "Would you be willing to sign a non-disclosure agreement?",
     "Are you willing to sign a non-compete agreement?",
     "Do you agree to keep the interview process confidential?",
     "Do you have experience drafting non-disclosure agreements?",
     "Do you have experience with patent law?",
     "If you are bound by a non-compete agreement, please describe it.",
     "Do you have any prior inventions to exclude from the invention assignment agreement?"
    ];
    for (const q of HELD) await t(q, YN, 'No');
    for (const q of FREE) await t(q, YN, 'Yes');
    for (const q of OTHER.filter((x) => !/compet/.test(x))) await t(q, YN, null);
  }
  await p.evaluate(() => window.__setCv({ work: ['Meta Platforms Inc', 'Accenture plc', 'Citigroup Inc'].map((company) => ({ company })) }));
  for (const q of ['Have you ever worked for Citi?', 'Have you previously been employed by Citigroup?', 'Have you ever worked for Citibank?', 'Have you ever worked for Meta?', 'Have you ever worked for Accenture Ltd or any of its affiliates?']) await t(q, YN, 'Yes', null, ' (CV names in full)');
  for (const q of ['Have you ever worked for Citizens Bank?', 'Have you ever worked for Stripe?']) await t(q, YN, 'No');
  { // Isar Aerospace, 29 Dec 2026
    const g = (q) => p.evaluate((q) => { const me = { country: 'Ireland', city: 'Dublin' }; window.__setProfile(me); return String(window.__guess(q, me) || ''); }, q);
    for (const [q, want] of [['Country of birth', ''], ['In which country were you born?', ''], ['Select your citizenship(s) (both present and past)', 'Ireland'], ['Country', 'Ireland']]) { const a = await g(q); check(a === want, q + ': ' + (want || 'left blank'), a); }
    const eng = fs.readFileSync(path.join(process.argv[2], 'assets/wd-engine.js'), 'utf8');
    check(!/notify\("Workday autopilot needs you"/.test(eng), 'no "needs you" pop-up');
  }
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL crashed ' + e.message); process.exit(1); });
