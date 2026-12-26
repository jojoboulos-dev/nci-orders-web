'use strict';
/* ══════════════════════════════════════════════════════════════════
 * THE CHEMOTHERAPY CYCLES, AND WHAT EACH DAY OF ONE GIVES
 *
 * Dr Boulos, 6 November 2026: "let's link chemotherapy orders to daily
 * doctor's orders. And when a patient is admitted … you have to pick a
 * cycle of the already predetermined chemotherapy cycles. Add two options.
 * Admission … And ICU … And add the option to add a second title … If a
 * cycle is 5 days and today is day 4 of the cycle, retrieve what day 4 has
 * on that cycle … schedule asparas day 2, 4, 6 of the day I started the
 * total 15, but make it modifiable … Make every agent modifiable … from
 * the doctor's orders sheet."
 * His answers: the daily sheet prints the SHORT instruction (تعطى …
 * اليوم); EVERY protocol line is scheduled; a line whose days the protocol
 * does not state is LEFT EMPTY until the doctor fills it; and a typed
 * "Other" cycle is allowed (it has no schedule).
 *
 * A CYCLE is the protocol forms that share a disease and a title — Total XV
 * Induction is three forms (Days 1–15, Block 1, Block 2) with one day
 * count. Its LINES are every order line of those forms, and its ITH row.
 * The days of a line are read ONLY where the protocol writes them ("Days
 * 2, 4, 6, 9, 11, 13", "Day 2 and Day 9 only", "D1–D28", and the ITH row's
 * «اليوم الأول، الرابع، …»). Nothing is inferred: a line that does not say
 * has no days, and is shown for the doctor to set.
 * ══════════════════════════════════════════════════════════════════ */
(function () {

const txt = (v) => (v == null ? '' : String(v)).trim();
const SPECIAL = { ADMISSION: 'Admission', ICU: 'ICU' };

/* the cycles, one per disease + title, in the order of the forms */
const SALVAGE = /^Salvage - |\bsalvage\b|\bICE\b|\bFLAG\b|\bR-DHAP\b|Gemcitabine-Vinorelbine/i;
const NOT_CYCLE = /guideline|management/i;
const LEGACY_TITLE = { 'ICE 3 days': 'ICE — Days 1 to 3', 'ICE 5 days': 'ICE — Days 1 to 5' };
const HAS_N = /(^|[^A-Za-z])n(?=$|[^A-Za-z])/;
function catalogue(forms) {
  const out = [];
  const by = {};
  (forms || []).forEach((f) => {
    if (!f || !f.title) return;
    const title0 = txt(f.title).replace(/\s*\{n\}\s*/g, ' n ').replace(/\s+/g, ' ').trim();
    /* 29 November 2026, Dr Boulos: "In chemotherapy cycles, salvage lines such as ice and flag can have 3 or 5 cycles.
       Add an option to add the cycle number." — a salvage regimen without a number in its title takes one ("ICE — Days
       1 to 3 — Cycle n", the number typed beside the list); its key stays the title's, so a child already on it keeps it */
    /* 29 November 2026, Dr Boulos: "rename ice 5 days or ice 3 days, not ice days 1 to 5" — the old titles kept as
       the keys, so a child already on ICE keeps it */
    const key = `${txt(f.disease)} :: ${LEGACY_TITLE[title0] || title0}`;
    const title = SALVAGE.test(`${txt(f.file)} ${title0}`) && !NOT_CYCLE.test(txt(f.file)) && !HAS_N.test(title0) ? `${title0} — Cycle n` : title0;
    if (!by[key]) {
      by[key] = { key, label: title, title, disease: txt(f.disease), files: [] };
      out.push(by[key]);
    }
    by[key].files.push(f.file);
  });
  /* the name printed on the sheets is the protocol's own title — short, as
     the ward writes it — with the disease added only where two diseases
     share a title */
  const n = {};
  out.forEach((c) => { n[c.title] = (n[c.title] || 0) + 1; });
  out.forEach((c) => { if (n[c.title] > 1) c.label = `${c.disease} — ${c.title}`; });
  return out;
}

/* ── days, as the protocol writes them ── */
const SEG = /\b(?:Days?|D)\s*\d+(?:\s*(?:[-–]|to)\s*(?:Days?|D)?\s*\d+)?(?:\s*(?:,|and|&|\+)\s*(?:Days?\s*|D)?\d+(?:\s*(?:[-–]|to)\s*(?:Days?|D)?\s*\d+)?)*/gi;
function daysIn(english) {
  const out = new Set();
  (txt(english).match(SEG) || []).forEach((seg) => {
    const re = /(\d+)(?:\s*(?:[-–]|to)\s*(?:Days?|D)?\s*(\d+))?/gi;
    let m;
    while ((m = re.exec(seg.replace(/^(?:Days?|D)\s*/i, '')))) {
      const a = +m[1];
      const b = m[2] ? +m[2] : a;
      if (b < a || b - a > 60) continue;
      for (let n = a; n <= b; n++) if (n >= 1 && n <= 400) out.add(n);
    }
  });
  return [...out].sort((x, y) => x - y);
}
/* the ITH row's Arabic ordinals: «اليوم الأول، الرابع، الثامن، الحادي عشر» */
const ORD = [['الحادي عشر', 11], ['الثاني عشر', 12], ['الثالث عشر', 13], ['الرابع عشر', 14], ['الخامس عشر', 15],
  ['السادس عشر', 16], ['السابع عشر', 17], ['الثامن عشر', 18], ['التاسع عشر', 19], ['العشرين', 20], ['العشرون', 20],
  ['الثاني والعشرين', 22], ['الثاني والعشرون', 22], ['التاسع والعشرين', 29], ['الأول', 1], ['الاول', 1], ['الثاني', 2],
  ['الثالث', 3], ['الرابع', 4], ['الخامس', 5], ['السادس', 6], ['السابع', 7], ['الثامن', 8], ['التاسع', 9], ['العاشر', 10]];
function arabicDays(label) {
  const t = txt(label);
  const m = /اليوم\s+([^()—\-]+)/.exec(t);
  if (!m) return daysIn(t);
  let rest = m[1];
  const out = [];
  ORD.forEach(([w, n]) => { if (rest.indexOf(w) >= 0) { out.push(n); rest = rest.split(w).join(' '); } });
  return out.sort((a, b) => a - b);
}

/* the drug's Arabic name, from the start of its line: «– اونكوفين (فينكريستين) …» */
function arName(line) {
  const first = txt(((line.tokens || []).find((t) => t.t === 's') || {}).v || line.raw || '');
  return first.replace(/^[–\-•\s]+/, '').replace(/^أو\s+/, '').split(/[(:]/)[0].replace(/\.+$/, '').trim();
}
/* the short instruction the daily sheet prints — the ward's own wording for
   the four it already used, the drug's Arabic name for the rest */
const WORDING = [
  [/asparagin|pegaspar|oncaspar|erwinase/i, 'تعطى الاسبارا اليوم'],
  [/vincristine|oncovin/i, 'تعطى الاونكوفين اليوم'],
  [/doxorubicin|adriamycin/i, 'تعطى الادرياميسين اليوم'],
];
function instruction(line) {
  /* 7 November 2026: by the DRUG'S NAME only — the words before the first
     colon. Matched against the whole English line, a cyclophosphamide line
     ending "… prior to the start of the doxorubicin" (Burkitt COPAD,
     COPADM3, M1, M3) and the granisetron "with the doxorubicin" (NHL
     lymphoblastic induction) were named «تعطى الادرياميسين», and their days
     joined the adriamycin's. */
  const en = txt(line.english).split(':')[0];
  const hit = WORDING.find(([re]) => re.test(en));
  if (hit) return hit[1];
  const n = arName(line);
  return n ? `تعطى ${n} اليوم` : '';
}

/* every line of a cycle: { text, en, days, stated, file } — one per
   instruction, the days of all its forms together */
/* 12 November 2026, Dr Boulos: "add the arabic line from the chemo
   protocol to the doctor orders … i was not talking about just the aspara,
   retrieve the whole arabic line for every chemotheraputic agent
   scheduled". A protocol line as the form writes it, ready to print on its
   day: the leading dash gone, the day list after "—" gone (the sheet is
   that day), the closing full stop gone. A line that is not an order of
   the drug (a cumulative-dose note, an "if not available" alternative) is
   not taken. */
function protocolLine(raw) {
  let t = txt(raw).replace(/\s+/g, ' ');
  if (!/^[–-]\s/.test(t)) return '';
  t = t.replace(/^[–-]\s+/, '');
  if (/التراكمية|فى حالة عدم توفر|في حالة عدم توفر|^أو\s/.test(t)) return '';
  if (!/\.{6,}/.test(t)) return '';
  t = t.replace(/\s+—\s+.*$/, '').replace(/[.\s]+$/, '');
  /* the protocol's own day list at the end ("من اليوم الأول إلى اليوم
     الثامن و العشرين", "اليوم الأول و الثانى فقط", "، من اليوم …") */
  t = t.replace(/[،,]?\s+(من\s+)?اليوم\s+(ال|[٠-٩0-9])[^()]*$/, '').replace(/[.،,\s]+$/, '');
  return t;
}
function linesOf(cycle, forms) {
  const files = new Set((cycle && cycle.files) || []);
  const by = {};
  const out = [];
  (forms || []).filter((f) => files.has(f.file)).forEach((f) => {
    (f.lines || []).forEach((l) => {
      let text = '';
      let days = [];
      let en = '';
      if (l.type === 'order') { text = instruction(l); en = txt(l.english); days = daysIn(en); }
      else if (l.type === 'ith_row') { text = 'تعطى حقنة الظهر اليوم'; en = 'Intrathecal (ITH)'; days = arabicDays(l.label); }
      else return;
      if (!text) return;
      /* 7 November 2026: "add doses to asparaginase, components to ITH,
         and vcr/doxo scheduled, it can be calculated from BSA the same way
         we write chemo" — the line's dosing as the chemotherapy sheet holds
         it (a rule, weight bands or age bands; the ITH's age table) */
      const spec = l.type === 'ith_row'
        ? (l.patientDose ? { ith: l.patientDose } : null)
        : (l.rule || (l.wbands && l.wbands.length) || (l.bands && l.bands.length)
          ? JSON.parse(JSON.stringify({ rule: l.rule || undefined, wbands: l.wbands || undefined, bands: l.bands || undefined })) : null);
      if (!by[text]) {
        /* "Calcium Leucovorin … after every ITH" follows the intrathecals by
           itself (schedule.js), and is not scheduled as a line of its own */
        const followsIth = /leucovorin|folinic/i.test(en) && /after (every|each|the) ?ITH|after every intrathecal/i.test(en);
        by[text] = { text, en, days: [], stated: false, files: [], followsIth, specs: [], ar: '' };
        out.push(by[text]);
      }
      const e = by[text];
      if (!e.ar && l.type === 'order') e.ar = protocolLine(l.raw);
      /* 8 November 2026: "doses still absent from scheduled instructions" —
         a form that does not state its days (the maintenance and
         reinduction weeks) still doses the line */
      if (spec) {
        const k = JSON.stringify(spec);
        if (e.specs.indexOf(k) < 0) e.specs.push(k);
      }
      if (days.length) { e.days = Array.from(new Set(e.days.concat(days))).sort((a, b) => a - b); e.stated = true; }
      if (e.files.indexOf(f.file) < 0) e.files.push(f.file);
    });
  });
  /* one dosing for the line, or none: forms of one cycle that dose the same
     line differently are left to the chemotherapy sheet */
  out.forEach((e) => { e.dose = e.specs.length === 1 ? JSON.parse(e.specs[0]) : null; delete e.specs; });
  return out;
}

/* ── a child's titles: "Day 3 Total XV — Induction · Day 2 ICU" ── */
function second(p, forDate, daysBetween) {
  const c = p && p.cycle2;
  if (!c || !txt(c.name)) return '';
  const off = c.startDate && forDate ? daysBetween(c.startDate, forDate) : 0;
  return `Day ${(Number(c.day) || 1) + (off > 0 ? off : 0)} ${txt(c.name)}`;
}

const Cycles = { protocolLine, catalogue, daysIn, arabicDays, arName, instruction, linesOf, second, SPECIAL };
if (typeof window !== 'undefined') window.Cycles = Cycles;
if (typeof module !== 'undefined') module.exports = Cycles;

})();
