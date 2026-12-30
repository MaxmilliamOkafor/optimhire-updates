/**
 * Page handlers for every Workday application step, plus the generic filler
 * that answers whatever the tenant added on top.
 */
import {
  DECLINE_RX,
  NeedsHuman,
  buttonByText,
  byAid,
  field,
  humanClick,
  isRequired,
  isVisible,
  labelOf,
  norm,
  q,
  qa,
  similarity,
  sleep,
  text,
  waitFor,
  waitStable,
} from "./dom.js";
import {
  checkInGroup,
  keepOnly,
  kindOf,
  multiselectPick,
  multiselectSelected,
  optionLabel,
  optionsOf,
  readValue,
  selectDropdown,
  selectRadio,
  setCheckbox,
  setDate,
  setText,
  skillFits,
  uploadFile,
  uploadedFileNames,
  writeValue,
} from "./controls.js";
import { eeoWanted, resolveAnswer } from "./answers.js";
import { addFlag, pace, pickCoverLetter, pickCv, type Ctx } from "./context.js";
import { sel, type AidKey } from "./selectors.js";
import type { EducationEntry, WorkEntry } from "./types.js";
import { ADD_TEXT_RX, DELETE_TEXT_RX } from "./i18n.js";
import { hooks, type OpenQuestion } from "./ohHooks.js";

/* ---------------- helpers ---------------- */

/** Containers this pass already handled, so the generic filler skips them. */
let handled = new WeakSet<HTMLElement>();

function containerOf(el: HTMLElement): HTMLElement {
  return el.closest<HTMLElement>('[data-automation-id^="formField-"]') ?? el;
}

/**
 * When a profile value has no fuzzy match among a localised form's options
 * ("Computer Science" vs "Informatik"), ask the LLM which listed option means
 * the same. Only an option that exists in the list is accepted.
 */
async function translateChoice(ctx: Ctx, c: HTMLElement, value: string): Promise<boolean> {
  // Search-box multiselects can't be enumerated up front, so only enumerable controls qualify.
  if (!ctx.settings.llmAnswers || kindOf(c) === "multiselect") return false;
  const options = (await optionsOf(c)).filter((o) => o && !/^select one$/i.test(o));
  if (!options.length) return false;
  try {
    const reply = await ctx.llm(
      `Pick the option that means the same as the given value (the form may be in another language). Return ONLY JSON {"option": string|null} with the option copied verbatim, or null if none fits.`,
      `VALUE: ${value}\nFIELD: ${labelOf(c)}\nOPTIONS: ${JSON.stringify(options.slice(0, 150))}`
    );
    const pick = (JSON.parse(reply.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as { option?: string | null }).option;
    const exact = pick ? options.find((o) => o === pick || similarity(o, pick) >= 0.95) : undefined;
    if (!exact) return false;
    ctx.log(`"${value}" → "${exact}" (translated option)`);
    return writeValue(c, exact);
  } catch {
    return false;
  }
}

/** Fields a person typed in or picked from (trusted events only): kept as they are. */
const touched = new WeakSet<HTMLElement>();
if (typeof document !== "undefined") {
  const mark = (e: Event) => {
    if (!e.isTrusted) return;
    const c = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-automation-id^="formField-"]');
    if (c) touched.add(c);
  };
  for (const t of ["keydown", "mousedown", "paste"]) document.addEventListener(t, mark, true);
}

/** Values a tenant pre-selects that are wrong for you unless you chose them: Country defaults
 *  to "United States of America" on some sites, and the phone code and device type follow it. */
const TENANT_DEFAULTS = new Set<AidKey>(["country", "phoneCode", "phoneType"]);
/** Skills already tried on this page (path|skill), so no pass repeats them. */
const skillsTried = new Set<string>();

/** Same text, different case ("MAXMILLIAM" from a CV parse): never what you meant. */
function caseOnly(a: string, b: string): boolean {
  return a !== b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

async function fill(ctx: Ctx, key: AidKey, value: string | undefined, root: ParentNode = document): Promise<boolean> {
  const el = field(key, root);
  if (!el) return false;
  const c = containerOf(el);
  handled.add(c);
  if (!value) return false;
  const existing = readValue(kindOf(c) === "none" ? el : c);
  const keep = existing && (touched.has(c) || (!TENANT_DEFAULTS.has(key) && !caseOnly(existing, value)));
  if (hooks.keepExisting?.() && keep) return true; // [oh] yours stays
  await pace(ctx);
  let ok = await writeValue(kindOf(c) === "none" ? el : c, value).catch((e) => {
    if (e instanceof NeedsHuman) return false;
    throw e;
  });
  if (!ok && ["dropdown", "radio", "checkboxGroup"].includes(kindOf(c))) ok = await translateChoice(ctx, c, value);
  if (!ok) {
    const label = labelOf(c) || key;
    if (isRequired(c)) ctx.flag(label, `Couldn't set "${value}"`);
    else ctx.log(`Skipped optional "${label}" (couldn't set "${value}")`, "warn");
  }
  return ok;
}

function bulletsText(bullets: string[]): string {
  return bullets.map((b) => `• ${b.replace(/^[•\-*]\s*/, "")}`).join("\n");
}

/** Find a section (Work Experience, Education…) by automation id or heading text. */
function section(key: AidKey, heading: RegExp): HTMLElement | null {
  const byId = byAid(key);
  if (byId) return byId;
  const h = qa("h2, h3, h4, legend, [role='heading']").find((e) => isVisible(e) && heading.test(text(e)));
  return h ? h.closest<HTMLElement>("section, fieldset, [role='group'], div[data-automation-id]") ?? h.parentElement : null;
}

/** Repeated blocks in a section: the smallest ancestors that each hold one `anchor` field. */
function blocks(sectionEl: HTMLElement, anchor: AidKey): HTMLElement[] {
  // A field matches both as its formField container and as its input; keep the outermost only.
  const all = qa(sel(anchor), sectionEl).filter(isVisible);
  const anchors = all.filter((a) => !all.some((o) => o !== a && o.contains(a)));
  const count = (el: HTMLElement) => anchors.filter((a) => el.contains(a)).length;
  const out: HTMLElement[] = [];
  for (const a of anchors) {
    let b: HTMLElement = a;
    while (b.parentElement && b.parentElement !== sectionEl && count(b.parentElement) === 1) b = b.parentElement;
    if (!out.includes(b)) out.push(b);
  }
  return out;
}

function addButton(sectionEl: HTMLElement): HTMLElement | null {
  return (
    qa(sel("addButton"), sectionEl).filter(isVisible).pop() ??
    buttonByText(ADD_TEXT_RX, sectionEl)
  );
}

async function ensureBlockCount(ctx: Ctx, sectionEl: HTMLElement, anchor: AidKey, n: number): Promise<HTMLElement[]> {
  let bs = blocks(sectionEl, anchor);
  // Remove extra blocks (e.g. ones the resume parser invented), last first.
  while (bs.length > n) {
    const last = bs[bs.length - 1];
    const del = qa(sel("deleteBlock"), last).find(isVisible) ?? buttonByText(DELETE_TEXT_RX, last);
    if (!del) break;
    await humanClick(del);
    await sleep(300);
    await waitStable(300, 5000);
    bs = blocks(sectionEl, anchor);
  }
  for (let guard = 0; bs.length < n && guard < n + 2; guard++) {
    const add = addButton(sectionEl);
    if (!add) {
      ctx.flag(text(sectionEl.querySelector("h2,h3,h4,legend")) || anchor, "No Add button found");
      break;
    }
    const before = bs.length;
    await humanClick(add);
    const grew = () => blocks(sectionEl, anchor).length > before;
    // Workday can swallow the synthetic click (focus change re-renders the form):
    // re-find "Add Another" and click it natively until the new entry appears.
    let ok = await waitFor(grew, 2500).then(() => true, () => false);
    for (let attempt = 0; !ok && attempt < 3; attempt++) {
      await waitStable(200, 4000);
      const fresh = addButton(sectionEl);
      if (!fresh) break;
      fresh.scrollIntoView({ block: "center" });
      await sleep(120);
      fresh.click();
      ok = await waitFor(grew, 3500).then(() => true, () => false);
    }
    await waitStable(200, 3000);
    bs = blocks(sectionEl, anchor);
  }
  return bs;
}

/**
 * [oh] Unattended, with no history of this kind in the profile: remove the entries the CV parser
 * left that Workday would reject (a required field empty), rather than stop on them.
 */
async function pruneIncomplete(ctx: Ctx, sectionEl: HTMLElement, anchor: AidKey): Promise<void> {
  for (let guard = 0; guard < 12; guard++) {
    const bad = blocks(sectionEl, anchor)
      .filter((b) => qa('[data-automation-id^="formField-"]', b).some((c) => isVisible(c) && isRequired(c) && kindOf(c) !== "none" && !readValue(c)))
      .pop();
    if (!bad) return;
    const del = qa(sel("deleteBlock"), bad).find(isVisible) ?? buttonByText(DELETE_TEXT_RX, bad);
    if (!del) return;
    const what = qa('[data-automation-id^="formField-"]', bad).map(readValue).find(Boolean) || "untitled";
    ctx.log(`Removed an incomplete entry the CV parser left: ${what.slice(0, 40)}`);
    await humanClick(del);
    await sleep(300);
    await waitStable(300, 5000);
  }
}

/**
 * [oh] The most recent role with a start date and no end date is the one you are in now: tick
 * "I currently work here" (Workday then drops the end date it was asking for). Whoever filled
 * the role — this engine, Workday's CV parse or another filler.
 */
async function markCurrentRole(ctx: Ctx, sectionEl: HTMLElement): Promise<void> {
  const first = blocks(sectionEl, "jobTitleF")[0];
  if (!first) return;
  const box = field("currentlyF", first);
  if (!box) return;
  const c = containerOf(box);
  if (readValue(c) === "true") return;
  const start = dateContainer(first, "start");
  const end = dateContainer(first, "end");
  if (!start || !readValue(start) || (end && readValue(end))) return;
  handled.add(c);
  if (await setCheckbox(c, true)) {
    ctx.log('Ticked "I currently work here" on your most recent role (it has no end date)');
    if (end) handled.add(end);
    await waitStable(300, 4000);
  }
}

function dateContainer(block: HTMLElement, which: "start" | "end"): HTMLElement | null {
  const byId = which === "start" ? field("startDateF", block) : field("endDateF", block);
  if (byId) return containerOf(byId);
  const rx =
    which === "start"
      ? /^(from|start|first year|von|beginn|de$|du|début|desde|inicio|início|da$|dal|inizio|van|begin|od|開始|开始)/iu
      : /^(to|end|last year|graduation|bis|ende|à$|au|fin|hasta|até|término|a$|al|fine|tot|eind|do|終了|结束)/iu;
  return qa('[data-automation-id^="formField-"]', block).find((c) => isVisible(c) && rx.test(labelOf(c)) && kindOf(c) === "date") ?? null;
}

/* ---------------- My Information ---------------- */

/**
 * The number as Workday wants it beside a Country Phone Code: digits only, without the
 * country code or the trunk 0 ("+353 087 426 1508" → "874261508"). Italy (+39) keeps its
 * leading 0, which is part of the number there.
 */
export function nationalNumber(raw: string, countryCode = ""): string {
  const s = String(raw || "").trim();
  const cc = countryCode.replace(/\D/g, "");
  let d = s.replace(/\D/g, "");
  const international = /^(\+|00)/.test(s);
  if (international && s.startsWith("00")) d = d.slice(2);
  if (international && cc && d.startsWith(cc)) d = d.slice(cc.length);
  else if (international) {
    // No code to compare with: drop the code written before the first separator ("+44 7700…").
    const m = s.match(/^\(?(?:\+|00)\s*(\d{1,3})\)?[\s.\-)]/);
    if (m) d = d.slice(m[1].length);
  }
  if (cc !== "39") d = d.replace(/^0+/, "");
  return d;
}

/**
 * "How did you hear about us?" on tenants with a folder-style list (Mastercard, Workday): open
 * the category your source sits in, then the source; failing that, a job board ("LinkedIn,
 * else Job Board").
 */
async function sourceFallback(ctx: Ctx, c: HTMLElement): Promise<boolean> {
  const src = ctx.profile.answers.source;
  const accept = (w: string, o: string) => similarity(w, o) >= 0.75 && !foreignBoard(o, ctx.profile.personal.address.country);
  if (kindOf(c) === "dropdown") {
    const opts = await optionsOf(c);
    for (const v of [src, "Job Board", "Online Job Board", "Social Media", "Internet", "Website", "Career Site", "Other"].filter(Boolean)) {
      const hit = opts.filter((o) => accept(v, o)).sort((a, b) => similarity(v, b) - similarity(v, a))[0];
      if (hit) return selectDropdown(c, hit, 0.95);
    }
    return false;
  }
  const paths: [string[], boolean][] = [
    [["Social Media", src], false],
    [["Social Networking", src], false],
    [["Social", src], false],
    [["Social Network", src], false],
    [["Job Board", src], false],
    [["Online Job Board", src], false],
    [["Internet", src], false],
    [["Job Board", "Other"], true],
    [["Online Job Board", "Other"], true],
    [["Job Posting", "Other"], true],
    [["Website", "Other"], true],
  ];
  if (kindOf(c) === "multiselect") {
    for (const [path, fallbackFirst] of paths) {
      if (await multiselectPick(c, path[path.length - 1], { path, min: 0.75, fallbackFirst, accept })) return true;
    }
  }
  // One flat list: a choice of its own that is true enough, never another country's job board.
  for (const v of ["Job Board", "Company Website", "Career Site", "Careers Website", "Website", "Other"]) if (await multiselectPick(c, v, { min: 0.75, noRetry: true, accept })) return true;
  return false;
}

/** "104 Job Board (Taiwan)": a source for another country is not how you heard. */
export function foreignBoard(option: string, home: string): boolean {
  const m = option.match(/\(([^)]+)\)\s*$/);
  if (!m) return false;
  const t = m[1].toLowerCase();
  return !/global|international|worldwide|europe|emea|online|other|linkedin|please|specify|e\.?g/.test(t) && !(home && t.includes(home.toLowerCase()));
}

/* "Masters" picked "M.P.H. (Master's Public Health)": the closest text, and the wrong degree.
   A generic level ("Masters", "Master's", "MSc", "Bachelors") takes the plain option of that
   level, or Master/Bachelor of Science, never a specialised one. A specific degree is matched
   as written. */
const SPECIALISED_DEGREE_RX = /\b(m\.?\s?p\.?\s?h|public health|m\.?\s?b\.?\s?a|business admin|m\.?\s?f\.?\s?a|b\.?\s?f\.?\s?a|fine arts|m\.?\s?s\.?\s?w|b\.?\s?s\.?\s?w|social work|m\.?\s?ed\b|b\.?\s?ed\b|of education|m\.?\s?p\.?\s?a|public admin|ll\.?\s?[bm]\b|of laws|m\.?\s?arch|b\.?\s?arch|architecture|m\.?\s?d\b|medicine|m\.?\s?p\.?\s?p|public policy|m\.?\s?div|divinity|m\.?\s?h\.?\s?a|health admin|m\.?\s?s\.?\s?n|b\.?\s?s\.?\s?n|nursing|music|m\.?\s?a\.?\s?t\b|teaching|physical therapy|pharm|dental|veterinar|j\.?\s?d\b|juris)/i;
function degreeLevel(t: string): string {
  const s = t.toLowerCase();
  if (/\b(ph\.?\s?d|doctor|doctorate|d\.?\s?phil)/.test(s)) return "doctor";
  if (/\bmaster|\bm\.?\s?sc?\b|\bm\.?\s?a\b|\bm\.?\s?eng\b|\bm\.?\s?res\b|\bmba\b|\bmph\b|\bm\.?\s?s\.?\b/.test(s)) return "master";
  if (/\bbachelor|\bb\.?\s?sc?\b|\bb\.?\s?a\b|\bb\.?\s?eng\b|\bb\.?\s?s\.?\b|undergraduate/.test(s)) return "bachelor";
  if (/\bassociate/.test(s)) return "associate";
  return "";
}
/** Your degree as a short code (BA, BS, MA, MS, MBA, PhD), "" when none says it. */
export function degreeCode(degree: string): string {
  const x = String(degree || "");
  if (/\bph\.?\s?d\b|doctor of philosophy/i.test(x)) return "PhD";
  if (/\bm\.?b\.?a\b|master.{0,8}business administration/i.test(x)) return "MBA";
  const science = /\b(?:m\.?sc|b\.?sc|m\.s\.|b\.s\.|ms|bs)\b|\b(?:master|bachelor)'?s? of science\b/i.test(x);
  const arts = /\b(?:m\.?a|b\.?a)\b|\b(?:master|bachelor)'?s? of arts\b/i.test(x);
  const master = /\bm\.?sc\b|\bm\.?[as]\b|master/i.test(x);
  const bachelor = /\bb\.?sc\b|\bb\.?[as]\b|bachelor/i.test(x);
  if (science === arts || master === bachelor) return "";
  return (master ? "M" : "B") + (science ? "S" : "A");
}
export function pickDegreeOption(options: string[], wanted: string): string | null {
  const w = String(wanted || "").trim();
  const lvl = degreeLevel(w);
  const generic =
    /^(master'?s?|masters|bachelor'?s?|bachelors|doctorate|ph\.?\s?d|associate'?s?)(\s+degree)?$/i.test(w) ||
    /^(m\.?\s?sc?|b\.?\s?sc?|m\.?\s?a|b\.?\s?a|m\.?\s?eng|b\.?\s?eng)\.?$/i.test(w);
  // A list of short codes (BA, BS, MA, MS, MBA…): the exact one, or "" when none says it (an MEng is not an MS).
  if (["BA", "BS", "MA", "MS"].filter((x) => options.includes(x)).length >= 2) {
    const code = degreeCode(w);
    return code && options.includes(code) ? code : "";
  }
  // "MSc in Computer Science" is a Master of Science, never "Master of Arts": matched by its short name.
  if (!generic && !options.some((o) => norm(o) === norm(w))) {
    const short = degreeCode(w);
    if (/^[MB][AS]$/.test(short)) return pickDegreeOption(options, short === "MS" ? "MSc" : short === "BS" ? "BSc" : short);
  }
  if (!lvl || !generic) return null;
  const arts = /^(m|b)\.?\s?a\.?$/i.test(w);
  let best: string | null = null;
  let top = -1;
  for (const o of options) {
    if (degreeLevel(o) !== lvl || SPECIALISED_DEGREE_RX.test(o)) continue;
    const plain = o.replace(/\(.*?\)/g, "").trim();
    let sc = 0;
    if (/^(master|bachelor|doctor|associate)'?s?(\s+degree)?$/i.test(plain) || /'?s degree$/i.test(plain)) sc += 3;
    if (/science|\b[mb]\.?\s?s\.?c?\b/i.test(o)) sc += arts ? 1 : 2;
    if (/\barts?\b|\b[mb]\.?\s?a\b/i.test(o)) sc += arts ? 2 : 0;
    if (sc > top) {
      top = sc;
      best = o;
    }
  }
  return best;
}

export async function myInformation(ctx: Ctx): Promise<void> {
  const me = ctx.profile.personal;
  const sourceEl = field("source");
  if (sourceEl) {
    const c = containerOf(sourceEl);
    handled.add(c);
    const want = ctx.profile.answers.source;
    if (!readValue(c) && want) {
      await pace(ctx);
      const ok =
        (await multiselectPick(c, want, { accept: (w, o) => similarity(w, o) >= 0.6 && !foreignBoard(o, me.address.country) })) ||
        (await sourceFallback(ctx, c));
      if (ok) ctx.log(`How did you hear → ${readValue(c) || want}`);
      else if (isRequired(c)) ctx.flag(labelOf(c) || "How did you hear about us", `No option like "${want}"`);
    }
  }
  const prev = field("previousWorker");
  if (prev) {
    const c = containerOf(prev);
    handled.add(c);
    if (!readValue(c)) await selectRadio(c, ctx.profile.answers.previouslyWorkedHere ? "Yes" : "No");
  }

  // Country first: it re-renders the address and phone fields. Some tenants pre-select
  // "United States of America": a different country is corrected even when existing values are kept.
  const countryEl = field("country");
  const shown = countryEl ? readValue(containerOf(countryEl)) : "";
  if (countryEl && shown && me.address.country && similarity(shown, me.address.country) < 0.85) {
    const c = containerOf(countryEl);
    handled.add(c);
    await pace(ctx);
    if (await writeValue(c, me.address.country).catch(() => false)) {
      ctx.log(`Country was "${shown}" — set to ${me.address.country}`);
      await waitStable(500, 8000);
    } else if (isRequired(c)) ctx.flag(labelOf(c) || "Country", `Shows "${shown}", couldn't set "${me.address.country}"`);
  } else if (await fill(ctx, "country", me.address.country)) await waitStable(500, 8000);

  await fill(ctx, "firstName", me.firstName);
  await fill(ctx, "lastName", me.lastName);
  if (me.preferredName && me.preferredName !== me.firstName) {
    const box = field("preferredCheck");
    if (box && (await setCheckbox(box, true))) {
      await waitStable(300, 4000);
      await fill(ctx, "preferredFirst", me.preferredName);
    }
  }
  await fill(ctx, "address1", me.address.line1);
  await fill(ctx, "address2", me.address.line2);
  // Lines 2 and 3 stay empty when your address has one line; a copy of line 1 left in one goes.
  for (const box of qa('[data-automation-id^="formField-"]').filter((c) => isVisible(c) && /address line [23]/i.test(labelOf(c)))) {
    if (/line 2/i.test(labelOf(box)) && me.address.line2) continue;
    handled.add(box);
    if (me.address.line1 && norm(readValue(box)) === norm(me.address.line1)) await setText(box, "");
  }
  await fill(ctx, "city", me.address.city);
  // [oh] County / state: your profile's region, else (Ireland, UK) the county your city is in.
  // Irish and UK forms ask "County" and the profile rarely has one: the page was refused with
  // "The field County is required" until the job was given up.
  await fill(ctx, "region", me.address.region || countyFor(me.address.city, me.address.country));
  await fill(ctx, "postal", me.address.postalCode);

  await fill(ctx, "phoneType", me.phone.deviceType || "Mobile");
  const code = field("phoneCode");
  if (code) {
    const c = containerOf(code);
    handled.add(c);
    const want = me.phone.countryName || me.address.country;
    if (want && !multiselectSelected(c).some((s) => similarity(want, s) >= 0.6)) {
      await pace(ctx);
      const ok = (await multiselectPick(c, want)) || (me.phone.countryCode ? await multiselectPick(c, me.phone.countryCode) : false);
      if (!ok) ctx.flag("Country Phone Code", `No option like "${want}"`);
    }
  }
  // Workday wants the national number: no country code, no spaces, no leading 0 (874261508 with +353).
  // Refused last time ("Enter a valid format")? The other form, with the leading 0, goes in.
  const national = nationalNumber(me.phone.number, me.phone.countryCode);
  const pn = field("phoneNumber");
  const refused = !!pn && qa(sel("errorMessage"), containerOf(pn)).some(isVisible);
  if (pn && refused && national && !/^(\+?1|)$/.test(me.phone.countryCode)) {
    handled.add(containerOf(pn));
    const other = readValue(containerOf(pn)) === national ? "0" + national : national;
    ctx.log("Workday refused the phone number — entering it the other way");
    await setText(pn, other);
  } else await fill(ctx, "phoneNumber", national);
  // An extension is for a desk phone: left empty.
  const ext = field("phoneExt");
  if (ext) handled.add(containerOf(ext));
  const email = field("email");
  if (email && !readValue(containerOf(email))) await fill(ctx, "email", me.email);
}

/** [oh] The county a city is in, for Irish and UK addresses ("" when not known). */
export function countyFor(city: string, country: string): string {
  const c = String(city || "").toLowerCase().replace(/\bcity\b|,.*$/g, "").trim();
  const k = String(country || "").toLowerCase();
  if (!c) return "";
  if (/ireland|^ie$/.test(k) && !/northern/.test(k)) {
    const IE: Record<string, string> = { dublin: "Dublin", "dun laoghaire": "Dublin", swords: "Dublin", tallaght: "Dublin", cork: "Cork", galway: "Galway", limerick: "Limerick", waterford: "Waterford", kilkenny: "Kilkenny", sligo: "Sligo", athlone: "Westmeath", drogheda: "Louth", dundalk: "Louth", navan: "Meath", bray: "Wicklow", wexford: "Wexford", ennis: "Clare", tralee: "Kerry", letterkenny: "Donegal", carlow: "Carlow", naas: "Kildare", maynooth: "Kildare", mullingar: "Westmeath", portlaoise: "Laois", tullamore: "Offaly" };
    return IE[c] || "";
  }
  if (/united kingdom|^uk$|^gb$|england|scotland|wales|britain/.test(k)) {
    const UK: Record<string, string> = { london: "Greater London", manchester: "Greater Manchester", birmingham: "West Midlands", leeds: "West Yorkshire", sheffield: "South Yorkshire", liverpool: "Merseyside", bristol: "Bristol", newcastle: "Tyne and Wear", nottingham: "Nottinghamshire", cambridge: "Cambridgeshire", oxford: "Oxfordshire", reading: "Berkshire", edinburgh: "City of Edinburgh", glasgow: "Glasgow City", cardiff: "Cardiff", belfast: "Antrim" };
    return UK[c] || "";
  }
  return "";
}

/** [oh] Roles Workday can take: a start date, and an end date unless it is the current one.
 *  A role without them left the required "From" / "To" empty and the page was refused. */
export function rolesWithDates<T extends { start?: string; end?: string; current?: boolean }>(work: T[]): T[] {
  const ok = work.filter((w) => w.start && (w.current || w.end));
  return ok.length ? ok : work;
}

/* ---------------- My Experience ---------------- */

async function fillWork(ctx: Ctx, block: HTMLElement, w: WorkEntry) {
  await fill(ctx, "jobTitleF", w.title, block);
  await fill(ctx, "companyF", w.company, block);
  await fill(ctx, "locationF", w.location, block);
  const cur = field("currentlyF", block);
  if (cur) {
    handled.add(containerOf(cur));
    await setCheckbox(containerOf(cur), w.current);
    await waitStable(250, 3000);
  }
  const start = dateContainer(block, "start");
  if (start && w.start) {
    handled.add(start);
    if (!(await setDate(start, w.start))) ctx.flag(`${w.company} start date`, "Date didn't stick");
  }
  if (!w.current && w.end) {
    const end = dateContainer(block, "end");
    if (end) {
      handled.add(end);
      if (!(await setDate(end, w.end))) ctx.flag(`${w.company} end date`, "Date didn't stick");
    }
  }
  const bullets = ctx.docs?.tailored?.roles[w.id] ?? w.bullets;
  await fill(ctx, "descriptionF", bulletsText(bullets), block);
}

async function fillEducation(ctx: Ctx, block: HTMLElement, e: EducationEntry) {
  const school = field("schoolF", block);
  if (school) {
    const c = containerOf(school);
    handled.add(c);
    await pace(ctx);
    // The school as the employer's list may name it ("Imperial College London" / "Imperial College"),
    // and only your school: the search's Enter once added another one.
    const forms = [e.school, e.school.replace(/[,\s]+(?:london|dublin|paris|berlin|new york|cambridge|oxford|uk|ireland|usa)$/i, ""), e.school.replace(/^the\s+/i, "")].filter(
      (x, i, a) => x && x.length > 3 && a.indexOf(x) === i
    );
    const mine = (o: string) => forms.some((s) => similarity(s, o) >= 0.75 || o.toLowerCase().includes(s.toLowerCase()));
    const multi = kindOf(c) === "multiselect";
    if (multi) await keepOnly(c, mine);
    let ok = false;
    for (const s of forms) if ((ok = multi ? await multiselectPick(c, s, { accept: (_w, o) => mine(o) }) : await writeValue(c, s))) break;
    // [oh] Not in the tenant's list: its "Other" entry, in a dropdown as well as a multiselect
    // (a required School left empty held the page until the job was given up).
    if (!ok && (kindOf(c) === "multiselect" || kindOf(c) === "dropdown")) {
      for (const other of ["Other", "Andere", "Sonstige", "Autre", "Otro", "Outro", "Altro", "Overig", "Inne"]) {
        ok = kindOf(c) === "multiselect" ? await multiselectPick(c, other, { min: 0.8 }) : await selectDropdown(c, other, 0.8);
        if (ok) break;
      }
    }
    if (!ok) ctx.flag(`School: ${e.school}`, "Not in the tenant's school list");
  }
  let degree = e.degree;
  const degEl = field("degreeF", block);
  if (degEl && degree && kindOf(containerOf(degEl)) === "dropdown") {
    const pick = pickDegreeOption(await optionsOf(containerOf(degEl)).catch(() => [] as string[]), degree);
    if (pick === "") {
      handled.add(containerOf(degEl));
      if (isRequired(containerOf(degEl))) ctx.flag(`Degree: ${degree}`, "Not in this employer's list");
      else ctx.log(`Degree "${degree}" is not in this form's list — left for you`, "warn");
      degree = "";
    } else if (pick) degree = pick;
  }
  await fill(ctx, "degreeF", degree, block);
  const fos = field("fieldF", block);
  if (fos && e.field) {
    const c = containerOf(fos);
    handled.add(c);
    await pace(ctx);
    // "Artificial Intelligence and Machine Learning" is rarely listed; its parent, Computer Science, is.
    // Never a field that adds a subject you did not study ("… and Robotics").
    const forms = [e.field];
    if (/artificial intelligence|machine learning|data science|software engineering|computing|informatics|cyber ?security|computer science/i.test(e.field)) {
      const lang = (location.pathname.match(/^\/([a-z]{2})-[A-Z]{2}\//) || [])[1] || "en";
      const local = ({ de: "Informatik", fr: "Informatique", es: "Informática", pt: "Ciência da Computação", it: "Informatica", nl: "Informatica" } as Record<string, string>)[lang];
      forms.push(...(local ? [local] : []), "Computer Science", "Computer and Information Science", "Computer Science and Engineering");
    }
    const exact = (o: string) => forms.some((x) => norm(x) === norm(o) || skillFits(x, o));
    const kind = kindOf(c);
    if (kind === "multiselect") await keepOnly(c, exact);
    const listed = kind === "dropdown" ? await optionsOf(c) : [];
    let ok = false;
    for (const x of forms) {
      const hit = listed.find((o) => norm(o) === norm(x) || skillFits(x, o));
      if (kind === "dropdown" ? hit && (ok = await selectDropdown(c, hit, 0.95)) : (ok = kind === "multiselect" ? await multiselectPick(c, x, { accept: (_w, o) => exact(o), noRetry: x !== e.field }) : await writeValue(c, x))) break;
    }
    if (!ok) ctx.log(`Field of study "${e.field}" not in this form's list — left for you`, "warn");
  }
  await fill(ctx, "gpaF", e.gpa, block);
  const start = dateContainer(block, "start");
  if (start && e.start) {
    handled.add(start);
    await setDate(start, e.start);
  }
  const end = dateContainer(block, "end");
  if (end && e.end) {
    handled.add(end);
    await setDate(end, e.end);
  }
}

/** The form's own upload boxes: other extensions keep hidden file inputs on the page too. */
function uploadInputs(): HTMLInputElement[] {
  const own = qa<HTMLInputElement>(sel("fileInput"));
  const rest = qa<HTMLInputElement>('input[type="file"]').filter((i) => {
    if (own.includes(i)) return false;
    if (isVisible(i)) return true;
    const box = i.parentElement?.closest<HTMLElement>("[data-automation-id]");
    return !!box && isVisible(box) && /file|upload|attach|resume|document|drop|formField/i.test(box.getAttribute("data-automation-id") || "");
  });
  return [...own, ...rest];
}

/** This very file is in the list: the whole name, since a CV and its letter share their first words. */
function isUploaded(file: File, root: ParentNode = document): boolean {
  const n = file.name.toLowerCase();
  return uploadedFileNames(root).some((x) => x.toLowerCase().includes(n));
}

async function uploadDocuments(ctx: Ctx) {
  const inputs = uploadInputs();
  if (!inputs.length) return;
  const cv = pickCv(ctx);
  const cl = pickCoverLetter(ctx);
  const labelFor = (i: HTMLInputElement) => labelOf(containerOf(i)) || text(i.closest("section, fieldset")?.querySelector("h2,h3,h4,legend"));
  const clInput = inputs.find((i) => /cover|anschreiben|lettre de motivation|carta de presentaci/i.test(labelFor(i)));
  // [oh] The CV box: the one named for a CV, else the first box that isn't for another document
  // (transcripts, certificates, passport / visa, portfolio) or for a screening question's own file.
  const otherDoc = (i: HTMLInputElement) =>
    /transcript|certificat|diploma|passport|visa\b|work permit|portfolio|writing sample|reference letter|identity|id card/i.test(labelFor(i)) ||
    !!i.closest('[data-automation-id*="Questionnaire" i], [data-fkit-id*="Questionnaire" i], [id*="Questionnaire" i]');
  const cvInput =
    inputs.find((i) => i !== clInput && /r[eé]sum[eé]|\bcv\b|curriculum|lebenslauf/i.test(labelFor(i))) ??
    inputs.find((i) => i !== clInput && !otherDoc(i)) ??
    null;

  if (cv && cvInput) {
    const root = cvInput.closest("section, fieldset, [data-automation-id^='formField-']") ?? document;
    const names = uploadedFileNames(root);
    if ((hooks.keepExisting?.() || (hooks.advance && !hooks.advance())) && names.length) {
      handled.add(containerOf(cvInput)); // [oh] assist: a CV already attached (yours) is left as it is
    } else if (!isUploaded(cv, root)) {
      // Remove whatever the resume step / last application left behind.
      for (const del of qa(sel("fileDelete"), root).filter(isVisible)) {
        await humanClick(del);
        await sleep(300);
      }
      ctx.log(`Uploading CV: ${cv.name}`);
      // A delete redraws the drop zone: the box found before it is no longer on the page.
      const live = cvInput.isConnected
        ? cvInput
        : await waitFor(() => uploadInputs().find((i) => !otherDoc(i) && !/cover|anschreiben|lettre de motivation|carta de presentaci/i.test(labelFor(i))), 6000, 200).catch(() => cvInput);
      if (!(await uploadFile(live, cv))) ctx.flag("Resume/CV", "Upload didn't confirm");
      await waitStable(400, 10000);
    }
    handled.add(containerOf(cvInput));
  } else if (!cv && cvInput && !uploadedFileNames().length) {
    ctx.flag("Resume/CV", "No CV available — attach one in the side panel or set a master CV");
  }

  if (cl) {
    let target = clInput ?? (cvInput?.multiple ? cvInput : null);
    if (target && !target.isConnected) target = uploadInputs().find((i) => (clInput ? /cover|anschreiben|lettre de motivation|carta de presentaci/i.test(labelFor(i)) : i.multiple)) ?? null;
    if (target && !isUploaded(cl)) {
      ctx.log(`Uploading cover letter: ${cl.name}`);
      await uploadFile(target, cl);
      await waitStable(400, 10000);
    }
  }
}

/** "Add up to 8 hard and/or soft skills": 8. 0 when the page states no limit. */
export function skillLimit(t: string): number {
  const m = /\b(?:up to|maximum(?: of)?|max\.?|no more than|at most)\s+(\d{1,2})\b[^.]{0,40}\bskills?\b/i.exec(t);
  return m ? Number(m[1]) : 0;
}

/**
 * Your skills into Workday's Skills box, `max` at most and never more than the page says. Only an option
 * that is your skill counts, and a near miss an earlier fill put in ("FASTA" for FastAPI) comes out.
 * Each skill is tried once per page: re-running the list on every pass added skills without end.
 */
export async function addSkills(c: HTMLElement, skills: string[], max: number, wait: () => Promise<void> = async () => {}): Promise<number> {
  const cap = Math.min(max, skillLimit(text(c.closest('[role="group"], section, fieldset') ?? c)) || max);
  await keepOnly(c, (x) => skills.some((s) => skillFits(s, x)) || !skills.some((s) => similarity(s, x) >= 0.6));
  const list = skills.slice(0, Math.max(cap, 10));
  let added = 0;
  for (const s of list) {
    if (multiselectSelected(c).length >= cap) break;
    const key = location.pathname + "|" + s.toLowerCase();
    if (skillsTried.has(key)) continue;
    skillsTried.add(key);
    if (multiselectSelected(c).some((x) => skillFits(s, x))) continue;
    await wait();
    // multiselectPick also tries other names and shorter forms (AWS for "Amazon Web Services (AWS)").
    if (await multiselectPick(c, s, { min: 0.75, accept: (w, x) => skillFits(w, x) || skillFits(s, x) })) added++;
  }
  return added;
}

/** Entries Workday emptied again (a re-render after "Add Another"): filled once more, twice at most. */
async function verifyBlocks<T>(ctx: Ctx, sectionEl: HTMLElement, anchor: AidKey, items: T[], fillFn: (ctx: Ctx, block: HTMLElement, item: T) => Promise<void>) {
  for (let pass = 0; pass < 2; pass++) {
    await waitStable(150, 2000);
    const bs = await ensureBlockCount(ctx, sectionEl, anchor, items.length);
    let fixed = 0;
    for (let i = 0; i < Math.min(bs.length, items.length); i++) {
      const a = field(anchor, bs[i]);
      if (a && readValue(containerOf(a))) continue;
      await fillFn(ctx, bs[i], items[i]);
      fixed++;
    }
    if (!fixed) return;
    ctx.log(`Re-filled ${fixed} ${anchor === "jobTitleF" ? "work" : "education"} entr(ies) that came back empty`, "warn");
  }
}

export async function myExperience(ctx: Ctx): Promise<void> {
  await hooks.beforeExperience?.(); // [oh]
  const p = ctx.profile;

  const work = section("workSection", /work experience|(?:work|job|career|employment) history|professional experience|berufserfahrung|expérience professionnelle|experiencia (laboral|profesional)|experiência profissional|esperienza (lavorativa|professionale)|werkervaring|doświadczenie zawodowe|職歴|工作经历/iu);
  const roles = rolesWithDates(p.work); // [oh]
  if (roles.length < p.work.length) ctx.log(`Work experience: ${p.work.length - roles.length} role(s) without dates left out (Workday requires From / To)`);
  if (work && roles.length) {
    const bs = await ensureBlockCount(ctx, work, "jobTitleF", roles.length);
    for (let i = 0; i < Math.min(bs.length, roles.length); i++) await fillWork(ctx, bs[i], roles[i]);
    await verifyBlocks(ctx, work, "jobTitleF", roles, fillWork);
    ctx.log(`Work experience: ${roles.length} role(s) filled`);
    await markCurrentRole(ctx, work); // [oh]
  } else if (work) {
    await markCurrentRole(ctx, work); // [oh] before anything is judged incomplete
    if (hooks.autoSubmit?.()) await pruneIncomplete(ctx, work, "jobTitleF"); // [oh]
  }

  const edu = section("eduSection", /^(education|ausbildung|bildung|formation|educación|formación|educação|formação|istruzione|formazione|opleiding|wykształcenie|学歴|教育)/iu);
  if (edu && p.education.length) {
    const anchor: AidKey = q(sel("schoolF"), edu) ? "schoolF" : "degreeF";
    const bs = await ensureBlockCount(ctx, edu, anchor, p.education.length);
    for (let i = 0; i < Math.min(bs.length, p.education.length); i++) await fillEducation(ctx, bs[i], p.education[i]);
    await verifyBlocks(ctx, edu, anchor, p.education, fillEducation);
    ctx.log(`Education: ${p.education.length} entr(ies) filled`);
  } else if (edu && hooks.autoSubmit?.()) {
    await pruneIncomplete(ctx, edu, q(sel("schoolF"), edu) ? "schoolF" : "degreeF"); // [oh]
  }

  const certs = section("certSection", /certification|licen[cs]e|zertifizierung|zertifikat|certificaci|certificaç|certificazion|certificering|certyfikat|資格|证书/iu);
  if (certs && p.certifications.length && q(sel("certNameF"), certs)) {
    const bs = await ensureBlockCount(ctx, certs, "certNameF", p.certifications.length);
    for (let i = 0; i < Math.min(bs.length, p.certifications.length); i++) {
      const c = p.certifications[i];
      await fill(ctx, "certNameF", c.name, bs[i]);
      const dates = qa('[data-automation-id^="formField-"]', bs[i]).filter((x) => kindOf(x) === "date");
      if (dates[0] && c.issued) await setDate(dates[0], c.issued);
      if (dates[1] && c.expires) await setDate(dates[1], c.expires);
    }
  }

  const langs = section("langSection", /^(languages?|sprachen?|langues?|idiomas?|lingue|talen|języki|語学|语言)/iu);
  if (langs && p.languages.length && q(sel("langF"), langs)) {
    const bs = await ensureBlockCount(ctx, langs, "langF", p.languages.length);
    for (let i = 0; i < Math.min(bs.length, p.languages.length); i++) {
      const l = p.languages[i];
      await fill(ctx, "langF", l.language, bs[i]);
      const native = field("nativeF", bs[i]);
      if (native) await setCheckbox(containerOf(native), l.native);
      // Reading / writing / speaking proficiency dropdowns.
      for (const c of qa('[data-automation-id^="formField-"]', bs[i])) {
        if (handled.has(c) || kindOf(c) !== "dropdown" || !/proficien|reading|writing|speaking|comprehension|overall|kenntnis|niveau|nivel|nível|livello|lesen|schreiben|sprechen|lecture|écriture|oral|lectura|escritura|conversación|leitura|escrita|lettura|scrittura|lezen|schrijven|spreken|poziom/iu.test(labelOf(c))) continue;
        handled.add(c);
        await selectDropdown(c, l.native ? "Native" : l.proficiency, 0.5).then((ok) => ok || selectDropdown(c, "Fluent", 0.5)).then((ok) => ok || selectDropdown(c, "Advanced", 0.5));
      }
    }
  }

  const skillsEl = field("skills");
  if (skillsEl) {
    const c = containerOf(skillsEl);
    handled.add(c);
    const added = await addSkills(c, ctx.docs?.tailored?.skills ?? p.skills, Math.min(10, ctx.settings.maxSkills || 10), () => pace(ctx));
    ctx.log(`Skills: ${added} added`);
  }

  await uploadDocuments(ctx);

  // No LinkedIn box on this tenant: LinkedIn goes in Websites, first.
  const li = linkedinUrl(p.personal.linkedin);
  const sites = [field("linkedin") ? "" : li, p.personal.github, p.personal.website].filter(Boolean);
  const web = section("webSection", /^(websites?|webseiten?|sites? web|sitios web|sites|siti web|websites?|strony)/iu);
  if (web && sites.length) {
    const put = async () => {
      const bs = await ensureBlockCount(ctx, web, "urlF", sites.length);
      for (let i = 0; i < Math.min(bs.length, sites.length); i++) await fill(ctx, "urlF", sites[i], bs[i]);
    };
    await put();
    // "You can't add duplicate website URLs.": a draft from an earlier run keeps entries Workday still
    // counts. Every entry goes, then the addresses are added once more.
    await sleep(400);
    if ([text(web), ...qa(sel("errorBanner") + "," + sel("errorMessage")).filter(isVisible).map(text)].some((t) => /duplicate (?:website|url)/i.test(t))) {
      ctx.log("Workday counted a website twice — adding them again", "warn");
      await ensureBlockCount(ctx, web, "urlF", 0);
      await put();
    }
  }
  await fill(ctx, "linkedin", li);
}

/** [oh] A LinkedIn profile as Workday's URL check takes it: https://www.linkedin.com/in/name, no trailing slash. */
export function linkedinUrl(v: string | undefined): string {
  const t = (v ?? "").trim();
  const m = t.match(/linkedin\.com\/(?:in|pub|company)\/[^?#\s]+/i);
  return m ? "https://www." + m[0].replace(/\/+$/, "") : t;
}

/* ---------------- Resume upload (Autofill with Resume) ---------------- */

export async function resumeUpload(ctx: Ctx): Promise<void> {
  const input = byAid("fileInput") ?? q<HTMLInputElement>('input[type="file"]');
  const cv = pickCv(ctx);
  if (!input) return;
  if (!cv) throw new NeedsHuman("No CV to upload. Attach one for this job in the side panel (or set a master CV), then click Resume.");
  if (!uploadedFileNames().some((n) => n.includes(cv.name.slice(0, 12)))) {
    ctx.log(`Uploading CV for autofill: ${cv.name}`);
    if (!(await uploadFile(input, cv))) throw new NeedsHuman("CV upload didn't confirm. Upload it yourself, then click Resume.");
  }
  // Workday parses the file; give it time before Continue.
  await waitStable(1200, 30000);
}

/* ---------------- Voluntary Disclosures ---------------- */

/** The one option sharing the most words with your answer; "" on a tie or when nothing fits. */
export function closestOption(wanted: string, options: string[]): string {
  const STOP = /^(?:or|and|of|the|a|an|american|background|any|other|origin|descent|ireland|irish|uk|us|usa|not|no|non|i|am|do)$/;
  const words = (t: string) => t.toLowerCase().match(/\p{L}+/gu) ?? [];
  const want = words(wanted).filter((w) => !STOP.test(w));
  const scored = options
    .filter((o) => !DECLINE_RX.test(o))
    .map((o) => {
      const n = want.filter((w) => words(o).includes(w)).length;
      return { o, n: n && /\bother\b/i.test(o) ? n - 0.5 : n };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  return !scored[0] || scored[1]?.n === scored[0].n ? "" : scored[0].o;
}

async function eeo(ctx: Ctx, key: AidKey, pref: string, label: string) {
  const el = field(key);
  if (!el) return;
  const c = containerOf(el);
  handled.add(c);
  if (readValue(c)) return;
  const wanted = eeoWanted(pref);
  await pace(ctx);
  let ok: boolean;
  if (kindOf(c) === "multiselect") {
    ok = false;
    for (const qy of wanted === "decline" ? ["decline", "not wish", "prefer not", "do not want"] : [wanted]) {
      if ((ok = await multiselectPick(c, qy, { min: 0.5 }))) break;
    }
  } else {
    ok = await writeValue(c, wanted);
  }
  // Your answer is worded for a US form, the list is another country's ("African (Ireland)").
  if (!ok && wanted !== "decline") {
    const best = closestOption(wanted, await optionsOf(c));
    if (best) ok = await writeValue(c, best).catch(() => false);
  }
  if (!ok && isRequired(c)) ctx.flag(label, `Couldn't pick "${wanted === "decline" ? "decline to answer" : wanted}"`);
}

export async function voluntaryDisclosures(ctx: Ctx): Promise<void> {
  const e = ctx.profile.eeo;
  await eeo(ctx, "gender", e.gender, "Gender");
  await eeo(ctx, "hispanic", e.hispanicOrLatino, "Hispanic or Latino");
  await eeo(ctx, "ethnicity", e.ethnicity, "Ethnicity");
  await eeo(ctx, "veteran", e.veteran, "Veteran status");
  const terms = field("agreement");
  if (terms) {
    const c = containerOf(terms);
    handled.add(c);
    if (ctx.settings.consentDisclosureTerms) await setCheckbox(c, true);
    else if (readValue(c) !== "true") ctx.flag("Terms and conditions", "Your consent is required — tick it yourself or allow it once in settings");
  }
  // Other REQUIRED consent ticks on this page ("Yes, I have read and acknowledge … Candidate Privacy
  // Statement", "I have read and consent to the above terms"). Optional opt-ins stay unticked.
  for (const c of qa('[data-automation-id^="formField-"]').filter(isVisible)) {
    if (handled.has(c) || kindOf(c) !== "checkbox" || !isRequired(c) || readValue(c) === "true") continue;
    const label = labelOf(c) || text(c);
    if (!CONSENT_RX.test(label) || /marketing|newsletter|talent community|job alerts?|future (vacancies|opportunities)|text message|sms/i.test(label)) continue;
    handled.add(c);
    if (!ctx.settings.consentDisclosureTerms) {
      ctx.flag(label.slice(0, 80), "Your consent is required — tick it yourself or allow it once in settings");
      continue;
    }
    if (await setCheckbox(c, true)) ctx.log(`Ticked required consent: ${label.slice(0, 80)}`);
    else ctx.flag(label.slice(0, 80), "Couldn't tick the required consent box");
  }
}

const CONSENT_RX = /i have read|acknowledge|consent|i agree|i accept|privacy (statement|notice|policy)|terms and conditions|ich (habe|stimme|akzeptiere)|j'ai lu|j'accepte|he leído|acepto|li e (aceito|concordo)|ho letto|accetto|ik heb gelezen|ik ga akkoord|przeczytałem|akceptuję/iu;

/* ---------------- Self Identify (disability, CC-305) ---------------- */

export async function selfIdentify(ctx: Ctx): Promise<void> {
  const name = `${ctx.profile.personal.firstName} ${ctx.profile.personal.lastName}`.trim();
  await fill(ctx, "selfIdName", name);
  const dateEl = field("selfIdDate") ?? q('[id$="dateSignedOn-dateSectionMonth-input"], [id$="dateSignedOn-dateSectionYear-input"]');
  if (dateEl) {
    const c = containerOf(dateEl);
    handled.add(c);
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0"), yyyy = String(d.getFullYear());
    const iso = `${yyyy}-${mm}-${dd}`;
    // Today's date, checked segment by segment (a value Workday reverted counts as not set).
    const seg = (s: AidKey) => (q<HTMLInputElement>(sel(s), c)?.value || "").replace(/^0+/, "");
    const isToday = () => seg("dateMonth") === String(+mm) && (!q(sel("dateDay"), c) || seg("dateDay") === String(+dd)) && seg("dateYear") === yyyy;
    for (let i = 0; i < 2 && !isToday(); i++) await setDate(c, iso);
    if (!isToday()) ctx.flag("Self-identification date", `Couldn't set today's date (${mm}/${dd}/${yyyy})`);
  }
  const dis = field("disability");
  if (dis) {
    const c = containerOf(dis);
    handled.add(c);
    const pref = ctx.profile.eeo.disability;
    const wanted = pref === "yes" ? "Yes, I have a disability, or have had one in the past" : pref === "no" ? "No, I do not have a disability and have not had one in the past" : "decline";
    // Untick anything already ticked that isn't the saved choice (only one box may be checked).
    for (const b of qa('input[type="checkbox"], [role="checkbox"]', c)) {
      const on = (b as HTMLInputElement).checked || b.getAttribute("aria-checked") === "true";
      const l = optionLabel(b);
      const right = wanted === "decline" ? DECLINE_RX.test(l) : similarity(wanted, l) >= 0.85;
      if (on && !right) await setCheckbox(b, false);
    }
    const ok = (await checkInGroup(c, wanted)) || (await selectRadio(c, wanted));
    if (!ok) ctx.flag("Disability status", "Couldn't select your saved choice");
  }
}

/* ---------------- Generic filler (any page) ---------------- */

export async function genericFill(ctx: Ctx): Promise<void> {
  const containers = qa('[data-automation-id^="formField-"]').filter(isVisible);
  const optionsCache = new Map<HTMLElement, string[]>();
  // [oh] Let the host fetch answers for the whole page in one request first.
  if (hooks.prefetch) {
    const open: OpenQuestion[] = [];
    for (const c of containers) {
      if (handled.has(c) || containers.some((o) => o !== c && o.contains(c) && handled.has(o))) continue;
      const kind = kindOf(c);
      const label = labelOf(c);
      if (kind === "none" || kind === "file" || !label || readValue(c)) continue;
      const options = await optionsOf(c);
      optionsCache.set(c, options);
      open.push({ label, kind, options, required: isRequired(c) });
    }
    if (open.length) await hooks.prefetch(open).catch(() => {});
  }
  const written: { c: HTMLElement; label: string; required: boolean }[] = [];
  for (const c of containers) {
    if (handled.has(c)) continue;
    // Skip containers nested inside one we already handled.
    if (containers.some((o) => o !== c && o.contains(c) && handled.has(o))) continue;
    handled.add(c);
    const kind = kindOf(c);
    if (kind === "none" || kind === "file") continue;
    if (readValue(c)) continue;
    const label = labelOf(c);
    if (!label) continue;
    const required = isRequired(c);
    const options = optionsCache.get(c) ?? (await optionsOf(c));
    const ans = await resolveAnswer(label, kind, options, ctx, ctx.llm);
    if (!ans) {
      if (required) ctx.flag(label, "Needs your answer");
      continue;
    }
    await pace(ctx);
    const answer = numericBox(c) ? numberOnly(ans.answer) : ans.answer;
    const ok = await writeValue(c, answer).catch(() => false);
    if (ok) {
      if (ans.source === "llm") ctx.run.llmFilled.push({ label, answer });
      ctx.log(`${label} → ${answer.slice(0, 60)} (${ans.source})`);
      written.push({ c, label, required });
    } else if (required) {
      ctx.flag(label, `Couldn't set "${answer.slice(0, 40)}"`);
    }
  }
  await checkFieldAlerts(ctx, written);
}

/** [oh] A questionnaire's one-line box (id "…Questionnaire--<hex>"): Workday takes a number only
 *  there — free-text questions are text areas. */
function numericBox(c: HTMLElement): boolean {
  const i = q<HTMLInputElement>("input", c);
  if (!i || q("textarea", c)) return false;
  return i.type === "number" || i.inputMode === "numeric" || i.inputMode === "decimal" || /^[A-Za-z]+Questionnaire--[0-9a-f]+$/.test(i.id);
}
/** "€85,000 per year" → "85000"; "3.5 years" → "3.5"; text with no number stays as it is. */
export function numberOnly(v: string): string {
  const m = v.replace(/(\d)[,\s'](?=\d{3}\b)/g, "$1").match(/-?\d+(?:[.,]\d+)?/);
  return m ? m[0].replace(",", ".") : v;
}

/** [oh] After the page is written, Workday's own complaint under a field ("inputAlert") means the
 *  value didn't take: looked at once all fields are written (one wait, not one per field). */
async function checkFieldAlerts(ctx: Ctx, written: { c: HTMLElement; label: string; required: boolean }[]) {
  if (!written.length) return;
  const alertIn = (c: HTMLElement) => qa(sel("errorMessage"), c).filter(isVisible).map(text).find(Boolean) ?? "";
  await sleep(600);
  let bad = written.filter((w) => w.c.isConnected && alertIn(w.c));
  if (!bad.length) return;
  await sleep(500);
  bad = bad.filter((w) => w.c.isConnected && alertIn(w.c));
  for (const w of bad) {
    const msg = alertIn(w.c).slice(0, 120);
    if (w.required) ctx.flag(w.label, `Workday says: ${msg}`);
    else ctx.log(`"${w.label}": Workday says ${msg}`, "warn");
  }
}

/** [oh] Fields on screen not yet looked at — questions an answer just revealed ("If yes, …"). */
export function newFieldsShown(): boolean {
  const all = qa('[data-automation-id^="formField-"]').filter(isVisible);
  return all.some((c) => !handled.has(c) && !all.some((o) => o !== c && o.contains(c) && handled.has(o)));
}

/* ---------------- Review ---------------- */

export function reviewDiff(ctx: Ctx): string[] {
  const body = text(document.body).toLowerCase();
  const p = ctx.profile;
  const expect = [
    p.personal.firstName,
    p.personal.lastName,
    p.personal.email,
    ...p.work.map((w) => w.company),
    ...p.work.map((w) => w.title),
    ...p.education.map((e) => e.school),
  ].filter(Boolean);
  return expect.filter((v) => !body.includes(v.toLowerCase()));
}

export function highlightSubmit(btn: HTMLElement) {
  btn.style.outline = "3px solid #c79a6a";
  btn.style.outlineOffset = "3px";
  btn.scrollIntoView({ block: "center" });
}

/** Re-try an errored field from the error banner link. */
export async function fixFieldFromError(ctx: Ctx, link: HTMLElement): Promise<boolean> {
  await humanClick(link);
  await sleep(300);
  const active = document.activeElement as HTMLElement | null;
  const c = active?.closest<HTMLElement>('[data-automation-id^="formField-"]');
  if (!c) return false;
  handled.delete(c);
  const label = labelOf(c);
  const ans = await resolveAnswer(label, kindOf(c), await optionsOf(c), ctx, ctx.llm);
  if (!ans) {
    addFlag(ctx.run, { label, reason: "Workday reported an error here", page: ctx.page });
    return false;
  }
  return writeValue(c, ans.answer).catch(() => false);
}

/** Forget handled containers (new page, or resuming after the user edited fields). */
export function resetHandled() {
  handled = new WeakSet<HTMLElement>();
}
