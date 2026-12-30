/**
 * A cover letter that arrives as plain text — OptimHire writes one per job and uploads
 * it as "cover-letter.txt" (the file is named after its link) — as a PDF with a quiet
 * header: your name, one grey contact line, a hairline and the date, then the letter as
 * written. A header the text already carries is replaced by that one, never printed twice.
 */
import { drawText, newPdf, paragraph, renderPdf, rule, space, textWidth } from "../workday/pdf.js";
import { bytesToBase64 } from "../workday/store.js";
import type { StoredDoc } from "../workday/types.js";
import type { Person } from "./tailorcv.js";

const GREY = 0.4;
const DATE_RX = /^(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b[\s\d,]*$|^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$|^\[?date\]?$/i;
const SIGN_OFF_RX = /^(?:kind |best |warm |many )?(?:regards|wishes)|^(?:yours )?(?:sincerely|faithfully|truly)|^thank you,$/i;

function safeName(s: string): string {
  return s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

export function coverLetterPdf(text: string, me: Person, title = ""): StoredDoc | null {
  let letter = String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (letter.length < 40) return null;
  const name = [me.first_name, me.last_name].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
  const doc = newPdf();
  doc.margin = 64;
  doc.y = doc.pageHeight - doc.margin;
  if (name) {
    letter = letter.replace(/\[(?:your|full|my) (?:full )?name\]/gi, name);
    const code = String(me.mobile_code || "").replace(/\D/g, "");
    const num = String(me.mobile_num || "").trim();
    const phone = num ? (code ? "+" + code + " " : "") + num : String(me.phone || "").trim();
    const linkedin = String(me.linkedin_profile_url || "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");

    // The text's own header: your name, contact details and the date go; anything else (who it is to) stays.
    const lines = letter.split("\n");
    const dear = lines.findIndex((l) => /^\s*(?:dear|hello|hi|to whom)\b/i.test(l));
    let to = "";
    if (dear > 0 && dear <= 14) {
      const mine = (l: string) => l.toLowerCase() === name.toLowerCase() || DATE_RX.test(l) || /@|linkedin|github|https?:|www\./i.test(l) ||
        /^[^a-z]*\+?\d[\d\s().-]{6,}$/i.test(l) || (!!me.city && l.toLowerCase().startsWith(String(me.city).toLowerCase())) || l.includes(" | ");
      to = lines.slice(0, dear).map((l) => l.trim()).filter((l) => l && !mine(l)).join("\n");
      letter = lines.slice(dear).join("\n").trim();
    }
    // A sign-off with nobody under it.
    const lastLine = letter.split("\n").pop()!.trim();
    if (SIGN_OFF_RX.test(lastLine) && lastLine.length < 30) letter += "\n" + name;

    paragraph(doc, name, { size: 20, bold: true, after: 3 });
    // One line; what does not fit goes on a second.
    const gap = "  ·  ";
    const rows: string[] = [];
    for (const item of [phone, String(me.email || "").trim(), linkedin].filter(Boolean)) {
      const with_ = rows.length ? rows[rows.length - 1] + gap + item : item;
      if (rows.length && textWidth(with_, 9.5) <= doc.pageWidth - 2 * doc.margin) rows[rows.length - 1] = with_;
      else rows.push(item);
    }
    for (const r of rows) { space(doc, 13); drawText(doc, r, doc.margin, 9.5, false, GREY); }
    space(doc, 9);
    rule(doc, 0.8);
    space(doc, 14);
    paragraph(doc, new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }), { size: 11, after: 14 });
    if (to) paragraph(doc, to, { size: 11, after: 12 });
  }
  for (const para of letter.split(/\n{2,}/)) paragraph(doc, para.trim(), { size: 11, after: 10 });
  const role = safeName(String(title || ""));
  const bytes = renderPdf(doc, { title: (name || "Cover Letter") + " – Cover Letter" + (title ? " – " + title : ""), author: name });
  return { fileName: (safeName(name) || "Candidate") + "-" + (role ? role + "-" : "") + "Cover-Letter.pdf", mime: "application/pdf", base64: bytesToBase64(bytes) };
}
