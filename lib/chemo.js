'use strict';
/* ═══════════════════════════════════════════════════════════════
   chemo.js — dose computation for the NCI protocol forms and
   the printable chemotherapy sheet.

   A template is a list of lines. An `order` line carries Arabic
   tokens with numbered gaps, an optional English rule sub-line,
   and either a single dose `rule` or a set of age `bands`.
   ═══════════════════════════════════════════════════════════════ */

/* ── age parsing: "9Y", "8 M", "3 yrs", "18 months" → months ──── */
function ageInMonths(ageText) {
  if (!ageText) return null;
  const t = String(ageText).trim().toLowerCase();
  /* Every number-and-unit pair is read and SUMMED, so "4Y 3M" is 51 months
     and not 48. That matters now that the age is worked out from the date
     of birth and arrives in that shape: a band cut at 36 months would put
     a child of 3Y 11M on the wrong side of it if only the first pair
     counted. */
  let total = null;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*([a-z؀-ۿ]*)/g)) {
    const n = parseFloat(m[1]);
    if (!isFinite(n)) continue;
    const u = m[2] || '';
    if (/^(m|mo|mos|month|months|ش|شهر)/.test(u)) total = (total || 0) + n;
    else if (/^(d|day|days)/.test(u)) total = (total || 0) + n / 30.4;
    else total = (total || 0) + n * 12;   // bare number or y/yr/yrs/year
  }
  return total;
}

/* The age of a patient record: worked out from the date of birth, falling
   back to whatever `age` text an older record still carries. */
function ageOf(patient) {
  if (!patient) return '';
  const derived = (typeof Sheet !== 'undefined' && Sheet && Sheet.ageText)
    ? Sheet.ageText(patient) : '';
  return derived || patient.age || '';
}

/* ── which band does this patient fall in? ───────────────────────
   Band labels come verbatim from the footnotes: "infants < 1 yr",
   "children 1 yr to 2.99 yrs", "children >= 3 yrs". We read the
   numbers back out and test them. Returns an index, or null when
   the label cannot be understood — in which case the app asks. */
function bandIndex(bands, ageText) {
  const months = ageInMonths(ageText);
  if (months == null || !bands) return null;
  for (let i = 0; i < bands.length; i++) {
    const L = bands[i].label.toLowerCase();
    const unitMul = /mo|month/.test(L) ? 1 : 12;
    const range = L.match(/(\d+(?:\.\d+)?)\s*(?:yrs?|years?|mos?|months?)?\s*to\s*(\d+(?:\.\d+)?)/);
    if (range) {
      if (months >= +range[1] * unitMul && months <= +range[2] * unitMul) return i;
      continue;
    }
    const cmp = L.match(/(<=|>=|<|>|≥|≤)\s*(\d+(?:\.\d+)?)/);
    if (cmp) {
      const v = +cmp[2] * unitMul;
      const op = cmp[1];
      if ((op === '<' && months < v) || (op === '>' && months > v) ||
          (op === '>=' || op === '≥') && months >= v ||
          (op === '<=' || op === '≤') && months <= v) return i;
    }
  }
  return null;
}

/* ── the dose for one rule ───────────────────────────────────────
   reductionPct is a whole number: 25 means "give 75% of the dose". */
function doseFor(rule, patient, reductionPct) {
  if (!rule) return null;
  const b = Sheet.bsa(patient.weight, patient.height);
  /* `flat` is a dose the protocol states as a whole number of milligrams
     rather than working it out from the child's size — the dexamethasone on
     the TEMIRI sheets, say, which is 4 mg or 8 mg depending only on which
     BSA band the child falls in. The band itself still has to be decided
     from a real measurement, so nothing is guessed. */
  const base = rule.basis === 'bsa' ? b : rule.basis === 'flat' ? 1 : patient.weight;
  if (!base) return null;
  let v = rule.per * base;
  let vHi = rule.range ? rule.per_hi * base : null;
  if (rule.max != null) {
    if (v > rule.max) v = rule.max;
    if (vHi != null && vHi > rule.max) vHi = rule.max;
  }
  const f = 1 - (Number(reductionPct) || 0) / 100;
  v *= f;
  if (vHi != null) vHi *= f;
  return {
    value: Sheet.round1(v),
    text: vHi != null
      ? `${Sheet.fmtDose(v)}-${Sheet.fmtDose(vHi)}`
      : Sheet.fmtDose(v),
    unit: rule.unit,
    capped: rule.max != null && rule.per * base > rule.max
  };
}

/* How much THIS line is reduced by.
   `opts.reduce` is {lineId: percent} — set by the dose-reduction checklist,
   so each drug can be cut by its own amount. When it is absent the older
   whole-sheet `reductionPct` still applies to every line. */
function reductionFor(line, opts) {
  if (opts && opts.reduce && typeof opts.reduce === 'object') {
    return Number(opts.reduce[line.id]) || 0;
  }
  return Number(opts && opts.reductionPct) || 0;
}

/* ── weight bands ────────────────────────────────────────────────
 * Several protocols — the neuroblastoma ones especially — dose by BODY
 * WEIGHT rather than age: a column for children over 12 kg, usually per
 * m2, and one for children at or under 12 kg, per kg. `bands` cannot carry
 * that, because bandIndex reads AGES out of its labels.
 *
 * `wbands` is a list ordered small to large, each entry {maxKg, rule}; the
 * first whose maxKg the child does not exceed wins, and an entry with no
 * maxKg is the catch-all for everyone above. Nothing is guessed: with no
 * weight recorded the line prints its blank, exactly as an unanswered age
 * band does.
 *
 * A band may be cut on BODY SURFACE AREA instead, with `maxBsa` in place of
 * `maxKg` — the TEMIRI dexamethasone is 4 mg up to 0.6 m2 and 8 mg above it.
 * Each entry uses exactly one of them.
 *
 * `underKg` is `maxKg`'s strict twin, for the Wilms protocols, which cut at
 * "infants under 5 kg" and then "children weighing 5 to 12 kg" — a child of
 * exactly 5 kg belongs to the SECOND band, which `maxKg: 5` would get wrong.
 * `underBsa` is the same strict twin for surface area: the Ependymoma roadmap
 * cuts every one of its four drugs at "BSA < 0.45 m2", so a child of exactly
 * 0.45 m2 takes the per-m2 dose, which `maxBsa: 0.45` would get wrong.
 *
 * A band whose rule is null is a drug the protocol OMITS at that size
 * (dactinomycin and etoposide under 5 kg). The line then prints its blank and
 * the English sub-line says so, rather than the app inventing a dose.
 */
function weightRule(line, patient) {
  const w = Number(patient && patient.weight);
  if (!w || !isFinite(w)) return null;
  const area = Sheet.bsa(w, patient && patient.height);
  for (const b of line.wbands) {
    if (b.maxBsa != null) {
      if (area == null) return null;   // no height recorded: leave the blank
      if (area <= b.maxBsa) return b.rule;
      continue;
    }
    if (b.underBsa != null) {
      if (area == null) return null;   // no height recorded: leave the blank
      if (area < b.underBsa) return b.rule;
      continue;
    }
    if (b.underKg != null) {
      if (w < b.underKg) return b.rule;
      continue;
    }
    if (b.maxKg == null || w <= b.maxKg) return b.rule;
  }
  return null;
}

/* The rule actually in force for a line, given the chosen band. */
/* 21 November 2026, Dr Boulos: "any drugs in chemo that have a range, the user should input the dosage per m2, not
   the final dose for the patient". A range line (8-12 mg/m2, say) takes the figure per m2 (or per kg) the physician
   chose — `st.per` — and the app works out the child's dose from it, cap and reduction included. Until one is
   chosen the line shows the whole range. */
function perChoice(rule, st) {
  if (!rule || !rule.range) return null;
  const v = parseFloat(String((st && st.per) == null ? '' : st.per).replace(',', '.'));
  return isFinite(v) && v > 0 ? v : null;
}
function withChosenPer(rule, st) {
  const v = perChoice(rule, st);
  if (v == null) return rule;
  const out = Object.assign({}, rule, { per: v, range: false, chosenPer: true, rangeLo: rule.per, rangeHi: rule.per_hi });
  delete out.per_hi;
  return out;
}
function ruleForLine(line, patient, chosenBand) {
  if (line.rule) return line.rule;
  if (line.wbands && line.wbands.length) return weightRule(line, patient);
  if (line.bands && line.bands.length) {
    const i = chosenBand != null ? chosenBand : bandIndex(line.bands, ageOf(patient));
    if (i != null && line.bands[i]) {
      const r = line.bands[i].rule;
      // a band's dose may itself depend on the child's size — the Wilms UH-3
      // carboplatin is a table of GFR down the side and BSA across the top,
      // so the GFR band the physician picks carries its own `wbands`
      if (r && r.wbands) return weightRule(r, patient);
      return r;
    }
  }
  return null;
}

/* A number the physician fills in by hand prints as exactly 10 dots,
   everywhere on every form. U+2026 is three dots each, so three of those
   plus a full stop. */
const HAND_FILL = '……….';

/* ── assemble one Arabic order line with its gaps filled ──────── */
/*
 * Most lines carry a single `rule`, auto-filling gap 1 only. A few lines
 * (e.g. "hydration + bicarbonate" merged into one continuous sentence)
 * need a SECOND, independent dose in a later gap — `line.gapRules`, an
 * object keyed by gap index ("2", "3", ...), each holding its own rule,
 * covers that without disturbing the single-rule case above.
 */
/* ── the brand chooser ────────────────────────────────────────────
 * Dr Boulos, 9 October 2026: "its not a switch, have the user choose the
 * aspara he wants, compulsory or the program doesnt proceed" — and then
 * which two: "peg aspara and aspara (spectrila)".
 *
 * A line marked `brandSet` names a set in data/brands.json. The set has no
 * default and no fallback to its first option, which is what separates it
 * from the per-form `chooser` above: a required chooser picks the commoner
 * case when nobody answers, because both its answers are the same drug. The
 * two asparaginases are NOT the same drug, so an unanswered brand set has
 * no answer at all and the sheet cannot be queued or printed.
 *
 * Chosen, the brand's own Arabic replaces the generic word in the line. An
 * option marked `doseKnown: false` — the PEG one — also blanks the drug's
 * own dose gap, because every asparaginase figure in this book was written
 * for the native enzyme and printing one of them under the PEG name would
 * be the worst thing this app could do.
 *
 * `brandLine` fills that blank, and it replaces the WHOLE LINE rather than
 * the figure in it. That is deliberate. PEG-asparaginase is not the native
 * enzyme at a different number: St Jude Total XVI gives one PEG dose on day
 * 3 of induction where this book's native line gives six, on days 2, 4, 6,
 * 9, 11 and 13. Dropping 2,500 into that line would order six PEG doses.
 * So a brand that has its own dose has its own line — its days, its rate,
 * its English — and a brand that has not got one prints no dose at all.
 */
let BRANDS = (typeof window !== 'undefined' && window.BRANDS) || null;
if (!BRANDS && typeof require !== 'undefined') {
  try { BRANDS = require('../data/brands.json'); } catch (e) { BRANDS = null; }
}
function setBrands(b) { BRANDS = b; }

function brandSet(name) {
  return (BRANDS && BRANDS.sets && BRANDS.sets[name]) || null;
}

/* every brand set a template asks about, in the order its lines appear */
function brandSetsOf(tpl) {
  const out = [];
  ((tpl && tpl.lines) || []).forEach((l) => {
    if (l.brandSet && out.indexOf(l.brandSet) < 0 && brandSet(l.brandSet)) {
      out.push(l.brandSet);
    }
  });
  return out;
}

/* The line as the chosen brand writes it: its own days, dose and English
   where the book holds them, the protocol's own line where it does not.
   Everything that reads a line for printing goes through this, so the
   Arabic and the English gloss can never describe two different brands. */
function effectiveLine(line, opts) {
  if (!line || !line.brandSet || !line.brandLine) return line;
  const b = brandChoice(line.brandSet, opts);
  const alt = b && line.brandLine[b.key];
  return alt ? Object.assign({}, line, alt, { id: line.id }) : line;
}

/* the chosen option, or null — NEVER a default */
function brandChoice(name, opts) {
  const set = brandSet(name);
  if (!set) return null;
  const key = ((opts && opts.brands) || {})[name];
  if (!key) return null;
  return set.options.find((o) => o.key === key) || null;
}

/* The lines of this sheet that will print NO dose under the brand chosen —
   because the figure on the page belongs to another brand and this one has
   no line of its own here. The screen says so before anything is printed. */
function brandBlanks(tpl, opts) {
  return ((tpl && tpl.lines) || []).filter((l) => {
    if (!l.brandSet) return false;
    const b = brandChoice(l.brandSet, opts);
    if (!b || b.native) return false;
    const alt = l.brandLine && l.brandLine[b.key];
    return !alt || alt.omit === true ? !alt : false;
  });
}

/* 15 November 2026: a sheet that serves two cycles ("COPAD Cycle I/II")
   has `chooser.mustChoose`; until its cycle is chosen it is not printed,
   saved or queued — even when the two cycles are the same */
function cycleUnchosen(tpl, value) {
  return !!(tpl && tpl.chooser && tpl.chooser.mustChoose && !String(value == null ? '' : value).trim());
}
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const romanOf = (v) => (/^\s*\d+\s*$/.test(String(v)) && +v > 0 && +v <= 10 ? ROMAN[+v] : '');
/* what is still unanswered. An empty list is the only state in which a
   sheet with a brand set may be queued or printed. */
function brandsMissing(tpl, opts) {
  return brandSetsOf(tpl).filter((n) => !brandChoice(n, opts));
}

function chemoLine(line, patient, state, opts) {
  const st = (state && state[line.id]) || {};
  const rule = withChosenPer(ruleForLine(line, patient, st.band), st);
  const cut = reductionFor(line, opts);
  const brand = line.brandSet ? brandChoice(line.brandSet, opts) : null;
  const set = line.brandSet ? brandSet(line.brandSet) : null;
  /* the chosen brand's own line, where the book holds one: its own days,
     its own dose, its own wording */
  const alt = (brand && line.brandLine && line.brandLine[brand.key]) || null;
  const eff = effectiveLine(line, opts);
  /* The figures on these pages were written for ONE of the brands. Any
     other brand prints a dose only from its own line — never the figure on
     the page under a different name. That is per LINE, not per brand: PEG
     has a dose on thirty-three of the thirty-eight asparaginase lines and
     none on the five whose native schedule it has no day list for. */
  const blankDose = !!(brand && !brand.native && !alt);
  const effRule = alt ? withChosenPer(ruleForLine(eff, patient, st.band), st) : rule;
  const auto = (effRule && !blankDose) ? doseFor(effRule, patient, cut) : null;
  const gapAutos = {};
  if (eff.gapRules) {
    Object.keys(eff.gapRules).forEach((k) => {
      let r = eff.gapRules[k];
      // a gap may itself be weight-banded, e.g. a diluent volume that is a
      // multiple of a dose which is per-m2 above 12 kg and per-kg below
      if (r && r.wbands) r = weightRule(r, patient);
      const a = r ? doseFor(r, patient, cut) : null;
      if (a) gapAutos[k] = a;
    });
  }
  return eff.tokens.map((tk) => {
    if (tk.t === 's') {
      /* an unanswered set leaves the generic word alone: the sheet cannot be
         printed in that state anyway, and the preview has to read as what it
         is rather than as one of the two answers */
      if (brand && set && set.generic_ar) return tk.v.split(set.generic_ar).join(brand.ar);
      return tk.v;
    }
    // blank mode: every gap prints empty, for a form filled in by hand
    if (opts.blank) return tk.kind === 'free' ? '(          )' : HAND_FILL;
    const manual = st.gaps && st.gaps[tk.i];
    // gap 1 of a dose line takes the calculated value unless overridden
    if (manual !== undefined && manual !== '') return Sheet.toArabicNumerals(manual);
    if (gapAutos[tk.i]) return Sheet.toArabicNumerals(gapAutos[tk.i].text);
    if (tk.i === 1 && tk.kind === 'dose' && auto) return Sheet.toArabicNumerals(auto.text);
    return tk.kind === 'free' ? '(          )' : HAND_FILL;
  }).join('');
}

/* ── 6-MP (Mercaptopurine) tablet-split calculator ───────────────
 * Purinethol here comes only as a 50 mg tablet — there is no syrup.
 * The daily mg dose is turned into a WEEKLY dose, rounded to the nearest
 * 25 mg (12.5 mg when BSA < 0.5 m2), and then split into a tablet
 * schedule by `solve6MP` below — a direct port of the department's own
 * 6-MP calculator so the app and that sheet can never disagree.
 */
const TABLET_WORDS = {
  0.25: 'ربع قرص',   0.5: 'نصف قرص',   0.75: 'ثلاثة أرباع قرص',
  1: 'قرص',          1.25: 'قرص وربع',  1.5: 'قرص ونصف',   1.75: 'قرص وثلاثة أرباع',
  2: 'قرصين',        2.5: 'قرصين ونصف',
};
function tabletCountLabel(n) {
  if (TABLET_WORDS[n] !== undefined) return TABLET_WORDS[n];
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 100) / 100;
  const w = Sheet.toArabicNumerals(whole);
  const noun = whole >= 3 ? 'أقراص' : 'قرص';
  if (!frac) return `${w} ${noun}`;
  if (frac === 0.5) return `${w} ${noun} ونصف`;
  if (frac === 0.25) return `${w} ${noun} وربع`;
  if (frac === 0.75) return `${w} ${noun} وثلاثة أرباع`;
  return `${Sheet.toArabicNumerals(n)} قرص`;
}
function tabletDayLabel(n) {
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  return `${Sheet.toArabicNumerals(n)} أيام`;
}

/*
 * Given a weekly dose already rounded to the nearest step, find the
 * tablet schedule whose weekly total lands within 1 mg of it, preferring
 * — in this order — the closest total, then the smallest gap between the
 * two tablet tiers, then the fewest days off.
 */
function rv6(n) { return Math.round(n * 100) / 100; }
const MP_HALVES = [0.5, 1, 1.5, 2, 2.5, 3];
const MP_QUARTERS = [0.25, 0.75, 1.25, 1.75];

function solve6MP(weeklyDose, tabletMg, allowQuarters) {
  let best = null, bestScore = Infinity;
  const consider = (cand, score) => {
    if (score < bestScore) { bestScore = score; best = cand; }
  };

  // pass 1 — every day dosed, two tablet tiers (lo on some days, hi on others)
  for (let i = 0; i < MP_HALVES.length; i++) {
    for (let j = i; j < MP_HALVES.length; j++) {
      const lo = MP_HALVES[i], hi = MP_HALVES[j];
      for (let dHi = 0; dHi <= 7; dHi++) {
        const dLo = 7 - dHi;
        const total = rv6(dHi * hi * tabletMg + dLo * lo * tabletMg);
        const diff = Math.abs(total - weeklyDose);
        if (diff < 1) consider({ lo, hi, dLo, dHi, dOff: 0, total },
          diff * 100 + (hi - lo) * tabletMg * 4);
      }
    }
  }

  // pass 2 — small weekly doses may leave days off rather than split finer
  if (weeklyDose <= 150) {
    for (let i = 0; i < MP_HALVES.length; i++) {
      for (let j = i; j < MP_HALVES.length; j++) {
        const lo = MP_HALVES[i], hi = MP_HALVES[j];
        for (let dosed = 1; dosed <= 6; dosed++) {
          for (let dHi = 0; dHi <= dosed; dHi++) {
            const dLo = dosed - dHi, dOff = 7 - dosed;
            const total = rv6(dHi * hi * tabletMg + dLo * lo * tabletMg);
            const diff = Math.abs(total - weeklyDose);
            if (diff < 1) consider({ lo, hi, dLo, dHi, dOff, total },
              diff * 100 + (hi - lo) * tabletMg * 4 + dOff * 10);
          }
        }
      }
    }
  }

  // pass 3 — quarter tablets, only for the very smallest patients
  if (allowQuarters) {
    for (let i = 0; i < MP_QUARTERS.length; i++) {
      const d = MP_QUARTERS[i], total = rv6(7 * d * tabletMg);
      const diff = Math.abs(total - weeklyDose);
      if (diff < 1) consider({ lo: d, hi: d, dLo: 0, dHi: 7, dOff: 0, total }, diff * 100 + 5);
    }
    if (weeklyDose <= 150) {
      for (let i = 0; i < MP_QUARTERS.length; i++) {
        const d = MP_QUARTERS[i], total = rv6(6 * d * tabletMg);
        const diff = Math.abs(total - weeklyDose);
        if (diff < 1) consider({ lo: d, hi: d, dLo: 0, dHi: 6, dOff: 1, total }, diff * 100 + 15);
      }
    }
  }
  return best;
}

function mpSplitLine(mpSplit, dailyDoseMg, patient) {
  if (dailyDoseMg == null || !(dailyDoseMg > 0)) return null;
  const tabletMg = mpSplit.tablet_mg || 50;
  const bsa = patient ? Sheet.bsa(patient.weight, patient.height) : null;
  const smallBsa = bsa != null && bsa < 0.5;
  const step = smallBsa ? 12.5 : 25;
  const weekly = Math.round((dailyDoseMg * 7) / step) * step;
  const best = solve6MP(weekly, tabletMg, smallBsa);
  if (!best) {
    return `= الجرعة الأسبوعية ${Sheet.toArabicNumerals(Sheet.fmtDose(weekly))} مجم — تقسم يدوياً`;
  }

  const parts = [];
  if (best.lo === best.hi) {
    const label = tabletCountLabel(best.hi);
    parts.push(best.dOff === 0 ? `${label} يومياً`
                               : `${label} ${tabletDayLabel(best.dHi + best.dLo)} أسبوعياً`);
  } else {
    if (best.dLo > 0) parts.push(`${tabletCountLabel(best.lo)} ${tabletDayLabel(best.dLo)}`);
    if (best.dHi > 0) parts.push(`${tabletCountLabel(best.hi)} ${tabletDayLabel(best.dHi)}`);
  }
  if (best.dOff > 0) parts.push(`${tabletDayLabel(best.dOff)} راحة`);

  const course = mpSplit.days && mpSplit.days !== 7
    ? ` لمدة ${Sheet.toArabicNumerals(mpSplit.days)} يوم` : '';
  return `= ${parts.join('، و')}${course}` +
         ` (الجرعة الأسبوعية ${Sheet.toArabicNumerals(Sheet.fmtDose(best.total))} مجم)`;
}

/* ── Sutrim (TMP/SMZ) syrup-volume / tablet-count calculator ─────
 * Syrup is 40 mg/5 ml (= 8 mg/ml); tablets are 80 mg. */
function sutrimCalcLine(cfg, doseMg) {
  if (doseMg == null) return null;
  const conc = (cfg.syrup_mg_per_5ml || 40) / 5;
  const ml = Sheet.fmtDose(doseMg / conc);
  const tabsRaw = doseMg / (cfg.tablet_mg || 80);
  const tabs = Math.round(tabsRaw * 2) / 2;
  const syrup = `= ${Sheet.toArabicNumerals(ml)} سم شراب (${
    Sheet.toArabicNumerals(cfg.syrup_mg_per_5ml || 40)} مجم/٥سم)`;
  // An infant's dose is smaller than the smallest piece of tablet anyone can
  // break, and "or 0 tablets" is not an alternative — it is a zero on a drug
  // chart. Below half a tablet the syrup is the only way to give it.
  if (tabs < 0.5) return syrup;
  return `${syrup}   أو   ${tabletCountLabel(tabs)} (${
    Sheet.toArabicNumerals(cfg.tablet_mg || 80)} مجم)`;
}

/* ── the printable chemotherapy sheet ────────────────────────── */
/*
 * Every sheet must land on exactly one printed page. Most forms fit at the
 * default (tier 0) sizing below; forms with more order lines / tables /
 * footnote text than tier 0 can hold are given a `printScale` (1-3) in
 * chemo-forms.json (see tools/measure_print_scale.js), which adds a
 * `t1`/`t2`/`t3` class to .csheet selecting a more compact tier. Only
 * vertical metrics (font-size, line-height, padding/margin) shrink between
 * tiers — sheet width stays 210mm at every tier so forms keep filling the
 * page edge-to-edge.
 */
function chemoCss(font) {
  return Sheet.sheetCss(font) + `
  /* --fs drives every size in the body. The fit script lowers it until the
     sheet lands on one page, so shrinking is a real re-layout rather than a
     zoom (which the PDF pipeline does not honour). */
  .csheet { --fs:16pt; width:${Sheet.PAGE_W_MM}mm; padding:6mm 12mm 4mm; background:#fff;
            page-break-after:always; display:flex; flex-direction:column; }
  .csheet:last-child { page-break-after:auto; }

  /* Patient ticket: name, then MRN, then diagnosis. Sized to its content,
     centred on the page, no dotted rules. The logo sits at the right and
     is stretched to exactly the ticket's height. Type is 15% up on the
     old ticket (10pt -> 11.5pt, 9.2pt -> 10.6pt). */
  .chead { direction:ltr; position:relative; display:flex; justify-content:center;
           align-items:stretch; }
  .chead .ids { flex:0 1 auto; max-width:135mm; border:0.3mm solid #000; padding:1.4mm 5mm; }
  /* label hard right, the value centred in what is left */
  .chead .ids .r { direction:rtl; display:grid; grid-template-columns:auto 1fr;
                   align-items:baseline; column-gap:2mm;
                   font-size:11.5pt; margin-bottom:0.5mm; }
  .chead .ids .r .k { text-align:right; font-weight:700; white-space:nowrap; }
  .chead .ids .r .v { text-align:center; }
  .chead .ids .r .v { font-weight:700; }
  /* the hospital number keeps Latin digits, isolated from the RTL run */
  .chead .ids .r .v.mrn { direction:ltr; unicode-bidi:isolate; }
  .chead .ids .bio { direction:ltr; display:flex; gap:5mm; font-size:10.6pt; font-weight:700;
                     border-top:0.25mm solid #000; padding-top:0.8mm; margin-top:0.6mm; }
  .chead .logo { position:absolute; right:0; top:0; bottom:0; width:34mm;
                 display:flex; flex-direction:column; align-items:center;
                 justify-content:center; gap:0.5mm; }
  .chead .logo img { flex:0 1 auto; min-height:0; max-height:100%; max-width:100%;
                     object-fit:contain; }
  .chead .logo .dept { direction:rtl; font-size:8.5pt; font-weight:700; line-height:1.25;
                       white-space:nowrap; }

  .ctitle { direction:ltr; position:relative; margin-top:2.5mm; text-align:center; }
  .ctitle .date { position:absolute; left:0; top:0.8mm; font-family:'Segoe UI',Tahoma,sans-serif;
                  font-size:10pt; font-weight:700; white-space:nowrap; }
  .ctitle .mid { padding:0 34mm; }
  .ctitle .mid .t { font-size:13.5pt; font-weight:700; font-style:italic;
                    font-family:'Times New Roman',serif; line-height:1.15; }
  .ctitle .mid .s { font-size:10pt; font-weight:700; font-style:italic;
                    text-decoration:underline; margin-top:0.6mm; }

  /* Body type runs 80% larger than the original sheet — the English
     prerequisites footnote block was dropped, which freed the space. */
  .cbody { direction:rtl; margin-top:1.8mm; flex:1; font-size:var(--fs); line-height:1.28; }
  .cbody .ord { margin-bottom:0.5mm; }
  .cbody .en { direction:ltr; text-align:left; font-family:'Segoe UI',Tahoma,sans-serif;
               font-size:calc(var(--fs)*0.693); color:#000; margin:0 0 0.6mm 4mm; }
  /* a cut dose says so under its own line, not only in the banner */
  .cbody .en.red { font-weight:700; }
  .cbody .ord.calc { direction:rtl; font-size:calc(var(--fs)*0.820); font-weight:600; margin:0 4mm 0.6mm 0; }
  .cbody .txt2 { font-size:calc(var(--fs)*1.048); font-weight:700; }
  .cbody .txt2.ltr { direction:ltr; text-align:left; margin-right:0; margin-left:4mm; }
  .cbody .extra { border:0.3mm dashed #000; padding:1mm 2mm; margin:1.3mm 0; }
  .cbody .extra .lbl { direction:ltr; font-size:7.5pt; font-family:'Segoe UI',sans-serif; }

  .ctab { direction:ltr; margin:1.2mm auto; border-collapse:collapse; font-size:calc(var(--fs)*0.667);
          font-family:'Segoe UI',Tahoma,sans-serif; }
  .ctab td,.ctab th { border:0.25mm solid #000; padding:0.5mm 1.8mm; text-align:center; }
  /* a run of tables sits on one line instead of stacking */
  /* a hand-filled blank: enough room to write, with a rule to write on */
  .wblank { display:inline-block; border-bottom:0.25mm dotted #7a8691;
            margin:0 0.6mm; vertical-align:baseline; height:1em; }
  /* the cycle or week number in a TITLE, when it has not been entered:
     room to write it in by hand, and no rule under it. A title is a name,
     and a dotted rule through the middle of a name reads as damage. */
  .wblank.plain { border-bottom:none; }
  .capline { font-size:calc(var(--fs) * 0.62); font-weight:400; opacity:0.8;
             direction:ltr; text-align:left; margin:0.4mm 0 0.8mm; }
  .ctabrow { --tf:0.667; direction:ltr; display:flex; flex-wrap:wrap; justify-content:center;
             align-items:flex-start; gap:3mm; margin:1.2mm 0; }
  .ctabrow .ctab { margin:0; font-size:calc(var(--fs) * var(--tf)); }
  .ctab tr:first-child td { font-weight:700; background:#f0f0f0; }

  /* a label printed beside (not above/below) its reference table(s) —
     the side tables are pure look-up aids, so they're shrunk hard
     (roughly a quarter the footprint of a normal .ctab) to keep the
     label + tables on one compact line instead of stacked. */
  .ith-row { direction:rtl; display:flex; align-items:center; flex-wrap:wrap;
             gap:2mm; margin-bottom:0.5mm; }
  .ith-row .ith-label { margin-bottom:0; white-space:nowrap; }
  .ith-row .ctab-side { direction:ltr; margin:0; font-size:calc(var(--fs)*0.381); }
  .ith-row .ctab-side td,.ith-row .ctab-side th { padding:0.15mm 0.6mm; border-width:0.15mm; }

  /* THE PATIENT'S OWN DOSES, and the table they were looked up in, are two
     different things and must not look alike. The box on the left is what
     the ward draws up and injects into this child's spine; the age table
     beside it is the reference that produced it and nobody acts on it
     directly. So the dose box prints large and bold and the age table
     prints small. (Dr Boulos, 20 September 2026: "make the table with the
     actual doses the bigger one, and the guide table the small one.") */
  .ctab.ctab-dose { font-family:'Times New Roman',serif;
                    font-size:calc(var(--fs)*0.905); font-weight:700; }
  .ctab.ctab-dose td { padding:1mm 2.4mm; border-width:0.35mm; }
  .ctab.ctab-dose tr:first-child td { background:transparent; }
  .ith-row .ctab-dose { margin:0; }
  .ctabrow .ctab.ctab-dose { font-size:calc(var(--fs) * var(--tf) * 1.357); }
  .ctabrow .ctab.ctab-guide { font-size:calc(var(--fs) * var(--tf) * 0.63); }
  .ctabrow .ctab.ctab-guide td { padding:0.3mm 1.1mm; border-width:0.18mm; }


  .csigs { direction:ltr; display:flex; justify-content:space-around; margin-top:1.8mm;
           font-family:'Segoe UI',Tahoma,sans-serif; font-size:9pt; font-weight:700; }
  .csigs div { text-align:center; }
  .csigs .ln { border-bottom:0.25mm dotted #000; width:52mm; margin-top:2.5mm; }

  /* "Important data" — the box that used to sit top-left in the header,
     now a full-width box in the space the footnote block gave up, filled
     from the free-text field on the prescribing screen. It is at least 30%
     of the page (83mm of 277mm) so there is real room to write in it by
     hand, and the fit script grows it further into whatever page space is
     left over once the body has been sized. */
  .cimp { direction:rtl; border:0.3mm solid #000; padding:0.9mm 2.5mm; margin-top:1.2mm;
          page-break-inside:avoid; break-inside:avoid;
          min-height:var(--impmin, ${(Sheet.PAGE_H_MM * 0.3).toFixed(1)}mm); }
  .cimp .lbl { direction:ltr; text-align:left; font-weight:700; text-decoration:underline;
               font-family:'Segoe UI',Tahoma,sans-serif; font-size:9pt; margin-bottom:0.5mm; }
  /* the doctor may type Arabic or English here, so each line takes its
     direction from its own first strong character. Typed text is set at the
     main body size, not shrunk. */
  .cimp .val { font-size:var(--fs); font-weight:600; white-space:pre-wrap;
               unicode-bidi:plaintext; text-align:start; line-height:1.2; }
  /* 25 November 2026: the latest key labs, under the important data */
  .cimp .labs { direction:ltr; text-align:left; font-family:'Segoe UI',Tahoma,sans-serif; font-size:9pt; font-weight:700;
                margin-top:1mm; border-top:0.2mm dotted #000; padding-top:0.6mm; }
  .redbanner.ar { direction:rtl; font-family:inherit; }
  .redbanner { direction:ltr; text-align:center; font-family:'Segoe UI',sans-serif;
               font-size:9.5pt; font-weight:700; border:0.4mm solid #000;
               padding:1mm; margin:1.3mm 0; }

  `;
}

/**
 * One <div class="csheet">…</div> block for one patient + one protocol form.
 * Shared by the single-sheet builder and the multi-sheet queue builder below.
 * @param {Object} tpl      one entry from chemo-forms.json
 * @param {Object} patient
 * @param {Object} opts     {logos, font, date, reductionPct, state, extras}
 */
function chemoSheetHtml(tpl, patient, opts) {
  const o = Object.assign({ logos: {}, font: '', reductionPct: 0, state: {},
                            extras: [], importantData: '', blank: false }, opts);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const b = Sheet.bsa(patient.weight, patient.height);
  /* A run of spaces is how every template writes a blank the physician
     fills by hand — "(        /        /        )" for a date, the three
     slots after Sutrim for the days of the week. HTML collapses those runs
     to a single space, so the sheets have been printing "( / / )" with
     nowhere to write. Each run becomes a fixed-width rule instead, sized
     from the run so a date field stays a date field, and never narrower
     than a pen needs. */
  /* EIGHT spaces, not two.
   *
   * Two was the source of most of the "irritating dotted lines in spaces
   * that do not exist" Dr Boulos reported on 20 September 2026. Every
   * writing box in these templates is eight spaces wide — `(        )`
   * for a tick, `(        /        /        )` for a date — but plain
   * SPACING is written two, four or six: "كل ٨ ساعات    أو    إيزوميبرازول",
   * "(        )  —  التاريخ". At a threshold of two, every one of those
   * became a dotted rule in the middle of a sentence, which is a blank
   * nobody can write in because there is nothing to write there.
   *
   * Measured across all 223 sheets: every run of 8 or more is a real box,
   * and every run of 2, 4 or 6 is spacing. So eight it is. */
  const BLANK_RUN = 8;
  const blanks = (h) => String(h).replace(/ {2,}/g, (run, at) =>
    // the leading "–   " indent every order line starts with is layout, not
    // a blank to write in; only runs further in are fill-in fields
    ((at <= 3 || run.length < BLANK_RUN) ? run : `<span class="wblank" style="width:${
      Math.min(30, Math.max(8, run.length * 1.3)).toFixed(1)}mm"></span>`));
  /* arabicBody first, so an Arabic order line reads in Arabic-Indic digits
     however the template was typed. An English title, caption or note
     contains no Arabic script and is left exactly as written. */
  const escB = (s) => blanks(esc(Sheet.arabicBody(s)));


  /*
   * Two ways a line can be dropped before the sheet is drawn.
   *
   * `ithOptional` on the form drops its ITH-tagged lines when the physician
   * says no intrathecal is being given this visit.
   *
   * `omitForChooser` on a LINE names the chooser answers the protocol does
   * not give that drug on — the Ependymoma roadmap gives vincristine on day
   * 0 of cycles 1 to 3 and omits it after course 3, so the vincristine line
   * carries `omitForChooser: ["4"]` and disappears the moment Cycle 4 is
   * chosen. With no cycle chosen the line stays, and says in its own Arabic
   * that it is dropped in the fourth cycle.
   */
  /* A REQUIRED chooser has no unanswered state. The second COPADM8 prints
     its methotrexate over 4 hours or over 24 depending on the CSF, and one
     sheet showing both would be two contradictory orders for the same drug
     on the same day. So an unanswered required chooser falls back to its
     first option — the commoner case, and the one the physician changes. */
  let answer = o.chooserValue == null ? '' : String(o.chooserValue).trim();
  if (!answer && tpl.chooser && tpl.chooser.required
      && tpl.chooser.options && tpl.chooser.options.length) {
    answer = String(tpl.chooser.options[0]);
  }
  /* A third way, and the only one that leaves something behind. A brand may
     have no dose in a given week — PEG-asparaginase covers 14 days, so the
     week after a dose carries none — and on the sheets where one line
     serves several weeks that is decided by the chooser. The line is
     dropped and the brand's own sentence is put in its place: a line that
     is silently not there cannot be told from a line somebody forgot, and
     these sheets are handed between nurses. */
  const lines = [];
  tpl.lines.forEach((l) => {
    if (tpl.ithOptional && o.ith === false && l.ith) return;
    const eff = effectiveLine(l, o);
    const dropped = eff.omit === true || (eff.omitForChooser && answer
      && eff.omitForChooser.map(String).indexOf(answer) !== -1);
    if (dropped) {
      if (eff !== l) {
        const b = brandChoice(l.brandSet, o);
        if (b && b.omitNote) lines.push({ type: 'text', text: b.omitNote });
      }
      return;
    }
    lines.push(l);
  });

  // Consecutive tables (the ITH volume + age-band pair, for instance) are
  // printed side by side rather than stacked — they are narrow look-up
  // aids, and stacking them wastes most of a page width.
  const grouped = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type === 'table') {
      const run = [];
      while (i < lines.length && lines[i].type === 'table') run.push(lines[i++]);
      i--;
      grouped.push(run.length > 1 ? { type: '_tables', rows: run } : run[0]);
    } else {
      grouped.push(lines[i]);
    }
  }

  /* Which of two tables beside each other is THIS child's dose, and which
     is the age table it came out of? The dose box is the one written in
     Arabic drug names — filled or still dotted, it is the box the ward
     acts on. The reference table is in English ("AGE (month)", "MTX (mg)"). */
  const isDoseBox = (rows) => (rows || []).some(
    (r) => (r || []).some((c) => /ميثوتركسات|سيتوسار|هيدروكورتيزون/.test(String(c))));

  const oneTable = (l, cls) => `<table class="${cls}">${l.rows.map(
    (r) => `<tr>${r.map((c) => `<td>${escB(c).replace(/\n/g, '<br>')}</td>`).join('')}</tr>`
  ).join('')}</table>`;

  /* ── the intrathecal "patient dose" box ──────────────────────────
   * Every sheet that gives an intrathecal prints a small box —
   *     ميثوتركسات ............ مجم
   *     سيتوسار   ............ مجم
   *     هيدروكورتيزون ............ مجم
   * — beside the age table those three doses come from. The numbers were
   * on the page and the box was a row of dots, so the physician read
   * across the table by eye and copied them in. The app knows the child's
   * age; `patientDose` on the line carries the bands that were read off
   * that same table offline, and the box is filled here.
   *
   * Nothing is guessed. With no age on the record, or an age outside every
   * band the table prints, the dots stay exactly as they were — a blank is
   * the right answer when the table does not cover the child.
   * (Dr Boulos, 20 September 2026.) */
  const doseBoxRows = (spec, patient, blank) => {
    if (!spec || blank) return null;
    const months = Sheet.ageMonths(patient);
    if (months == null) return null;
    const band = (spec.bands || []).find((b) => months >= b.from && months <= b.to);
    return band || null;
  };

  const fillPatientDose = (l, patient, blank) => {
    const band = doseBoxRows(l.patientDose, patient, blank);
    if (!band) return l;
    const spec = l.patientDose;
    const num = (v) => (v == null ? null : String(v));
    const doseText = (spec.rows || []).map((r) => {
      const v = num(band[r.key]);
      return v == null ? null : `${r.label} ${v} ${r.unit}`;
    });
    if (doseText.some((x) => x == null)) return l;   // a column the table lacks
    const filledDose = doseText.join('\n');
    const filledVol = spec.volume && band.vol != null
      ? `${band.vol} ${spec.volume}` : null;

    const swap = (rows) => rows.map((r) => r.map((c) => {
      if (typeof c !== 'string') return c;
      if (/\.{3,}/.test(c) && /ميثوتركسات|سيتوسار|هيدروكورتيزون/.test(c)) return filledDose;
      if (/\.{3,}/.test(c) && filledVol) return filledVol;
      return c;
    }));
    const out = Object.assign({}, l);
    if (l.type === 'ith_row') out.tables = (l.tables || []).map(swap);
    else out.rows = swap(l.rows);
    return out;
  };

  const body = grouped.map((raw) => {
    const l = raw.patientDose ? fillPatientDose(raw, patient, o.blank) : raw;
    if (l.type === '_tables') {
      /* A run of tables is grouped BEFORE the patient's doses are worked
         out, so the dose box has to be filled here, member by member —
         six sheets put it next to its age table and it used to sail
         through this branch unfilled. The dose box is then the big one
         and everything beside it the small reference. */
      const members = l.rows.map(
        (t) => (t.patientDose ? fillPatientDose(t, patient, o.blank) : t));
      const dosed = members.some((t) => isDoseBox(t.rows));
      return `<div class="ctabrow">${members.map((t) => oneTable(t,
        'ctab ' + (isDoseBox(t.rows) ? 'ctab-dose' : (dosed ? 'ctab-guide' : ''))
      )).join('')}</div>`;
    }
    if (l.type === 'table') {
      return oneTable(l, isDoseBox(l.rows) ? 'ctab ctab-dose' : 'ctab');
    }
    if (l.type === 'ith_row') {
      // A label (e.g. the ITH prescription line) printed beside its
      // reference table(s) instead of stacked above/below them — used
      // where a table is purely a look-up aid, to save vertical space.
      const tabs = (l.tables || []).map((rows) => `<table class="ctab ${
        isDoseBox(rows) ? 'ctab-dose' : 'ctab-side'}">${rows.map(
        (r) => `<tr>${r.map((c) => `<td>${escB(c).replace(/\n/g, '<br>')}</td>`).join('')}</tr>`
      ).join('')}</table>`).join('');
      return `<div class="ith-row"><div class="ith-label ord txt2">${escB(l.label)}</div>${tabs}</div>`;
    }
    if (l.type === 'text') {
      // `align: "left"` puts an English group/eligibility caption flush left
      // (LTR) instead of inheriting the sheet's right-aligned Arabic flow.
      // A line with no Arabic in it at all is a caption, not a day heading,
      // so it prints quietly rather than at full order-line size.
      const caption = !/[\u0600-\u06FF]/.test(l.text || '');
      const cls = (l.align === 'left' ? 'ord txt2 ltr' : 'ord txt2')
        + (caption ? ' capline' : '');
      return `<div class="${cls}">${escB(l.text)}</div>`;
    }
    if (l.type === 'note_en') return `<div class="en">${esc(l.text)}</div>`;
    const txt = chemoLine(l, patient, o.state, o);
    /* the English gloss follows the brand too: an Arabic line that says PEG
       with an English line underneath that describes the native enzyme is
       two orders on one line */
    const effL = effectiveLine(l, o);
    const en = effL.english ? `<div class="en">(${esc(effL.english)})</div>` : '';
    /* A reduced dose must say so where the dose is, not only in the banner
       at the top of the sheet: the nurse reading the third line down needs
       to know that 11 mg is a cut dose and not the protocol's own figure.
       In English, under the Arabic line, in the same place the English
       gloss sits. (Dr Boulos, 20 September 2026.) */
    const cutPct = reductionFor(l, o);
    const red = cutPct > 0 && !o.blank
      ? `<div class="en red">(${cutPct}% reduction)</div>` : '';
    let calc = '';
    if ((l.mp_split || l.sutrim_calc) && !o.blank) {
      const st = (o.state && o.state[l.id]) || {};
      const rule = withChosenPer(ruleForLine(l, patient, st.band), st);
      const auto = rule ? doseFor(rule, patient, reductionFor(l, o)) : null;
      const manual = st.gaps && st.gaps[1];
      const doseMg = manual !== undefined && manual !== '' ? parseFloat(manual)
        : (auto ? auto.value : null);
      const text = l.mp_split ? mpSplitLine(l.mp_split, doseMg, patient)
                              : sutrimCalcLine(l.sutrim_calc, doseMg);
      if (text) calc = `<div class="ord calc">${esc(text)}</div>`;
    }
    return `<div class="ord">${escB(txt)}</div>${red}${en}${calc}`;
  }).join('');

  const extras = o.extras.filter((x) => x && x.trim()).length
    ? `<div class="extra"><div class="lbl">Added by the physician</div>${
        o.extras.filter((x) => x && x.trim())
          .map((x) => `<div>${esc(x.trim())}</div>`).join('')}</div>`
    : '';

  // Name the drugs that were cut. Written entirely in Arabic so there is no
  // mixed-script bidi to scramble the drug name against its percentage.
  let banner = '';
  if (o.reduce && typeof o.reduce === 'object') {
    const cuts = lines.filter((l) => l.type === 'order' && Number(o.reduce[l.id]) > 0)
      .map((l) => {
        const name = (l.raw || '').replace(/^[\u2013\u2022\s]+/, '').split(/\s*\.{4,}/)[0].trim();
        return `${name} ${Sheet.toArabicNumerals(Number(o.reduce[l.id]))}\u066a`;
      });
    if (cuts.length) {
      banner = `<div class="redbanner ar">\u062a\u062e\u0641\u064a\u0636 \u0627\u0644\u062c\u0631\u0639\u0629 :  ${esc(cuts.join('   \u00b7   '))}</div>`;
    }
  } else if (o.reductionPct) {
    banner = `<div class="redbanner">DOSE REDUCED TO ${100 - o.reductionPct}% &nbsp;\u00b7&nbsp; ${o.reductionPct}% REDUCTION APPLIED</div>`;
  }

  // the chooser answer (which HD-MTX course / which interim) rides on the
  // subtitle line, so it is printed on the sheet the doctor signs
  // `answer` already carries a required chooser's fallback, so the title
  // never says "CSF ____" on a sheet that has in fact chosen one
  const pick = o.chooserValue == null || o.chooserValue === '' ? answer : String(o.chooserValue);
  const chLabel = (tpl.chooser && tpl.chooser.sheetLabel) || '';
  // A title may carry {n}, in which case the answer belongs IN the title —
  // "HDMTX III/IV" reads better than a title plus a "HD-MTX course ( 3rd )"
  // subtitle saying the same thing. Only titles without {n} get the subtitle.
  /* A chooser answer is romanised only when it names ONE number — "3", or
     the ordinal "3rd" the HD-MTX courses are listed by. The maintenance
     sheets are chosen by a block of weeks — "24-26", "5-6" — where parseInt
     would read "5-6" as 5 and print "Weeks V". */
  const roman = (v) => {
    const n = /^\s*\d+\s*(st|nd|rd|th)?\s*$/i.test(String(v)) ? parseInt(v, 10) : 0;
    if (!n || n > 20) return String(v || '');
    return ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
            'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'][n];
  };
  const rawTitle = tpl.title || tpl.file;
  const inTitle = /\{n\}/.test(rawTitle);
  // `chooser.roman: false` puts the answer in the title as it was written.
  // An HD-MTX course reads better as "HDMTX III/IV"; a maintenance week does
  // not — "Week XIII" is not how anyone says week 13.
  const asWritten = tpl.chooser && tpl.chooser.roman === false;
  const title = inTitle
    ? rawTitle.replace(/\{n\}/g, pick ? (asWritten ? String(pick) : roman(pick)) : '    ')
    : rawTitle;
  /* An unanswered {n} is a space to write the number in, not a dotted
     rule: \u0001 survives esc() untouched and becomes the plain blank. */
  const titleHtml = (inTitle && !pick)
    ? escB(rawTitle.replace(/\{n\}/g, '\u0001'))
      .replace(/\u0001/g, '<span class="wblank plain" style="width:13mm"></span>')
    : escB(title);
  const sub = [tpl.subtitle, (!inTitle && pick) ? `${chLabel} ( ${pick} )` : '']
    .filter(Boolean).join('  \u2014  ');

  // The compact tiers are gone: fitScript() lowers --fs until the sheet fits.
  const scaleCls = '';
  return `
<div class="csheet${scaleCls}">
  <div class="chead">
    <div class="ids">
      <div class="r"><span class="k">الاسم :</span><span class="v">${o.blank ? '' : esc(patient.name)}</span></div>
      <div class="r"><span class="k">رقم المستشفى :</span><span class="v mrn">${o.blank ? '' : esc(patient.mrn)}</span></div>
      <div class="r"><span class="k">التشخيــص :</span><span class="v">${o.blank ? '' : esc(patient.diagnosis || '')}</span></div>
      <div class="bio">
        <span>Wt: ${o.blank ? '' : (patient.weight ?? '—')} kg</span>
        <span>Ht: ${o.blank ? '' : (patient.height ?? '—')} cm</span>
        <span>BSA: ${o.blank ? ''
    : (b ? b.toFixed(2) + (Sheet.bsaCapped(patient.weight, patient.height) ? ' max' : '') : '—')}</span>
        <span>Age: ${o.blank ? '' : esc(ageOf(patient) || '—')}</span>
        <span>Sex: ${o.blank ? '' : esc(Sheet.sexText(patient) || '—')}</span>
      </div>
    </div>
    <div class="logo">
      ${o.logos.nci ? `<img src="${o.logos.nci}" alt="">` : ''}
      <div class="dept">قسم أورام الأطفال<br>و أمراض الدم السرطانية</div>
    </div>
  </div>

  <div class="ctitle">
    <div class="date">Date: ${o.blank ? '      /      /' : esc(Sheet.formatDMY(o.date))}</div>
    <div class="mid">
      <div class="t">${titleHtml}</div>
      ${sub ? `<div class="s">${esc(sub)}</div>` : ''}
    </div>
  </div>

  ${banner}
  <div class="cbody">${body}${extras}</div>

  <div class="cimp"><div class="lbl">Important data:</div>
    <div class="val">${esc(Sheet.arabicBody(o.importantData || ''))}</div>
    ${o.labsLine && !o.blank ? `<div class="labs">${esc(o.labsLine)}</div>` : ''}</div>

  <div class="csigs">
    <div>Pharmacist signature<div class="ln"></div></div>
    <div>Physician signature<div class="ln"></div></div>
  </div>
</div>`;
}

/* Shrink each sheet to one A4 page — but only so far, and never grow it past
 * the ceiling. Below MIN the text stops being readable across a bed, so the
 * sheet is left at that floor and allowed to run onto a second page instead;
 * above MAX the type looks like a poster, so a short form is left with white
 * space (which the important-data box then absorbs) rather than inflated. */
/* ── keep every sheet on one page ─────────────────────────────────
 * Written as an ordinary function rather than a string because it has to
 * run in TWO places, and they must agree exactly:
 *
 *   the printed page   as an inline <script>, in the clean window main.js
 *                      opens to print or to write the PDF
 *   the preview        called from the app itself on the frame's document.
 *                      The renderer's Content Security Policy is
 *                      `script-src 'self'` and refuses an inline script
 *                      inside a srcdoc frame, so the preview was showing a
 *                      full-size sheet while the paper came out shrunk —
 *                      the one thing a preview exists to show.
 *
 * `page` is the page box in px; the caller passes Sheet.PAGE_H_PX so this
 * function has no dependency of its own to carry across the frame.
 */
function fitChemoPages(doc, page) {
  var MAX = 16, MIN = 13.23, PAGE = page;   /* pt ceiling and floor */
  var IMPMIN = PAGE * 0.3;              /* 30% of the page, in px */
  var IMPFLOOR = 30.2;                  /* 8mm — what a dense form falls back to */
  var EMERGENCY = 11.5;                 /* below the comfortable floor, used only
                                           to save a form from splitting in two */
  function h(el) { return el.getBoundingClientRect().height; }

  /* Once the body is sized, hand the leftover page height to the
     important-data box so the sheet ends at the page edge instead of
     leaving a band of white below the signatures. */
  function growImportant(el) {
    var box = el.querySelector('.cimp');
    if (!box) return;
    el.style.setProperty('--impmin', IMPMIN + 'px');
    var slack = PAGE - h(el);
    if (slack > 1) el.style.setProperty('--impmin', (IMPMIN + slack - 1) + 'px');
  }

  /* A run of tables should sit on ONE line — that is the point of grouping
     them. If they wrap, step their type down until they don't. */
  function unwrapTables(root) {
    var rows = root.querySelectorAll('.ctabrow');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i], t = row.querySelectorAll('.ctab');
      if (t.length < 2) continue;
      for (var f = 0.667; f >= 0.34; f -= 0.02) {
        row.style.setProperty('--tf', f);
        if (t[0].offsetTop === t[t.length - 1].offsetTop) break;
      }
    }
  }

  var sheets = doc.querySelectorAll('.csheet');
  for (var i = 0; i < sheets.length; i++) {
    var el = sheets[i];
    el.style.setProperty('--impmin', IMPMIN + 'px');
    el.style.setProperty('--fs', MAX + 'pt');
    unwrapTables(el);
    if (h(el) <= PAGE) { growImportant(el); continue; }
    el.style.setProperty('--fs', MIN + 'pt');
    if (h(el) <= PAGE) {
      var lo = MIN, hi = MAX;             /* largest size that still fits */
      for (var k = 0; k < 14; k++) {
        var mid = (lo + hi) / 2;
        el.style.setProperty('--fs', mid + 'pt');
        if (h(el) <= PAGE) lo = mid; else hi = mid;
      }
      el.style.setProperty('--fs', lo + 'pt');
      growImportant(el);
      continue;
    }
    /* A dense form: even at the smallest readable body size it overflows
       while the important-data box holds its full 30%. The orders win —
       the body stays at the floor and the box gives back exactly the
       height that is over, down to a last-resort 8mm, rather than the
       whole form spilling onto a second sheet. Its min-height is the only
       thing setting that height, so the arithmetic is exact. */
    var need = h(el) - PAGE + 1;
    el.style.setProperty('--impmin', Math.max(IMPFLOOR, IMPMIN - need) + 'px');
    if (h(el) <= PAGE) continue;

    /* Still over, with the box already collapsed. Rather than let the
       form run onto a second sheet, go BELOW the comfortable floor — but
       only as far as it actually needs, and never past EMERGENCY. Type at
       12pt is tighter than we would choose; a form split across two pages
       is worse, and on a Letter-configured machine that split is exactly
       the fault this is here to prevent. */
    el.style.setProperty('--fs', EMERGENCY + 'pt');
    if (h(el) > PAGE) continue;          /* genuinely needs two pages */
    var elo = EMERGENCY, ehi = MIN;
    for (var e = 0; e < 14; e++) {
      var em = (elo + ehi) / 2;
      el.style.setProperty('--fs', em + 'pt');
      if (h(el) <= PAGE) elo = em; else ehi = em;
    }
    el.style.setProperty('--fs', elo + 'pt');
  }
}

function fitScript() {
  return '<scr' + `ipt>(function(){
  var fit=function(){ (${fitChemoPages.toString()})(document, ${Sheet.PAGE_H_PX}); };
  if(document.readyState==='complete') fit();
  else window.addEventListener('load',fit);
  if(document.fonts&&document.fonts.ready) document.fonts.ready.then(fit);
})();</scr` + 'ipt>';
}

/**
 * One patient + one protocol form, as a complete standalone HTML page
 * (used by the single "Print…" / "Save PDF…" buttons on the chemo screen).
 * @param {Object} tpl      one entry from chemo-forms.json
 * @param {Object} patient
 * @param {Object} opts     {logos, font, date, reductionPct, state, extras}
 */
function buildChemoHtml(tpl, patient, opts) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  // opts.inlineFit === false leaves the fit to the caller — the app's own
  // preview frame, where the Content Security Policy refuses inline scripts
  const fit = (opts || {}).inlineFit === false ? '' : fitScript();
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(tpl.file)}</title>
<style>${chemoCss((opts || {}).font)}</style></head><body>${chemoSheetHtml(tpl, patient, opts)}${fit}</body></html>`;
}

/**
 * Several patient+form sheets combined into ONE multi-page PDF/print job —
 * the chemo screen's "queue". Each item can be a different patient and a
 * different protocol.
 * @param {Array} items  [{tpl, patient, opts:{date, reductionPct, state, extras}}]
 * @param {Object} sharedOpts  {logos, font}
 */
function buildChemoBatchHtml(items, sharedOpts) {
  const so = Object.assign({ logos: {}, font: '' }, sharedOpts || {});
  const body = items
    .map((it) => chemoSheetHtml(it.tpl, it.patient, Object.assign({}, so, it.opts || {})))
    .join('\n');
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>NCI Chemotherapy Orders</title>
<style>${chemoCss(so.font)}</style></head><body>${body}${
  so.inlineFit === false ? '' : fitScript()}</body></html>`;
}

const Chemo = {
  ageInMonths, ageOf, bandIndex, doseFor, ruleForLine, withChosenPer, perChoice, weightRule, chemoLine, fitChemoPages,
  mpSplitLine, sutrimCalcLine, solve6MP, tabletCountLabel,
  cycleUnchosen, romanOf, brandSet, brandSetsOf, brandChoice, brandsMissing, brandBlanks, setBrands,
  effectiveLine,
  get brands() { return BRANDS; },
  buildChemoHtml, buildChemoBatchHtml
};
if (typeof window !== 'undefined') window.Chemo = Chemo;
if (typeof module !== 'undefined') module.exports = Chemo;
