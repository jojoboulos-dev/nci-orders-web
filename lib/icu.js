'use strict';
/* ══════════════════════════════════════════════════════════════════
 * ICU Daily Progress Sheet, and the cover of the ICU booklet it lives in.
 *
 * A faithful rebuild of the paper the unit already uses. Three kinds of
 * field sit on it:
 *
 *   FILLED BY THE APP   sedation, inotropes, IV fluids and the antibiotic
 *                       courses with their day numbers, all read off the
 *                       order already written for this patient today.
 *                       Nothing here decides a dose.
 *   TYPED BEFORE PRINT  every system line — CNS, CVS, CHEST, GIT — the
 *                       tubes, the cultures, the treatment and the to-do
 *                       list. The handover window offers each of these as
 *                       a field; the systems as text, the tubes as
 *                       checkboxes.
 *   LEFT FOR THE PEN    fluid balance, labs and the ABG trend. Those are
 *                       read off the monitor at the bedside, so they print
 *                       as empty grids whatever else is on the sheet.
 *
 * A field nobody typed into prints exactly as it is — an empty rule, the
 * width it always had — so a sheet with nothing typed is the blank paper
 * form, and a sheet with everything typed is the same form filled in.
 *
 * The whole page is fitted to ONE sheet of paper by shrinking the type
 * until it fits, never by dropping a line.
 * ══════════════════════════════════════════════════════════════════ */

/* Everything below lives inside this function on purpose. The renderer
   loads sheet.js, chemo.js, icu.js and app.js as plain <script> tags, so
   they all share ONE global scope: a top-level `const esc` here collides
   with the `const esc` in app.js, and the second declaration is a
   SyntaxError that stops app.js parsing — the whole window goes dead, not
   just this sheet. Only `window.Icu` is published. */
(function () {

/* Sheet is a global in the app (renderer scripts are plain <script> tags)
   and a module under node, where the tools require it first. */
const S = (typeof Sheet !== 'undefined') ? Sheet
  : (typeof require !== 'undefined' ? require('./sheet.js') : null);

/* 4 December 2026: ** … ** typed with Ctrl+B prints bold (ward.js boldMarks) */
const richI = (s) => esc(s).replace(/\*\*([^*\n](?:[^*\n]|\*(?!\*))*?)\*\*/g, '<b>$1</b>');
const esc = (s) => String(s == null ? '' : s)
  .replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/* ── how a drug is named on this sheet ────────────────────────────
   The ward says the brand: "Meronam", not "Meropenem (high dose)".
   `short_en` carries it; a drug the ward added itself falls back to its
   English name with the dose parenthetical taken off. */
function shortName(d) {
  if (d.short_en) return d.short_en;
  return String(d.name_en || '')
    .replace(/\s*\((?:MD|LD|standard dose|high dose|[^)]*dose)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

/* RD (renal dose) and HD (high dose) are part of how the antibiotic is
   said, and are read BEFORE the name. MD and LD are the ordinary case and
   are never printed — Dr. Boulos was explicit about that. */
function doseMark(d) {
  const s = `${d.name_en || ''} ${d.suffix_ar || ''}`;
  if (/\bHD\b/.test(s) || /high dose/i.test(s)) return 'HD';
  if (/\bRD\b/.test(s) || /standard dose/i.test(s)) return 'RD';
  return '';
}

/* Which line of the sheet an infusion belongs on. `icu` is set on the
   shipped drugs; the name test is the fallback for a drug the ward added. */
function icuRole(d) {
  /* An infusion ordered by VOLUME is a fluid running on a pump — hypertonic
     saline at 0.1 to 0.5 ml/kg/hr. It is neither sedation nor an inotrope,
     so it goes on the IV fluids line where the ward looks. (An infusion
     with no role at all is offered as an everyday supportive — see
     icuCandidates.) */
  if (d.mode === 'infusion' && d.dose_unit === 'ml') return 'fluid';
  if (d.icu === 'sedation' || d.icu === 'inotrope') return d.icu;
  const n = `${d.name_en || ''} ${d.short_en || ''}`;
  if (/midazolam|dormicum|fentanyl|morphine|propofol|dexmedetomidine|precedex|ketamine/i.test(n)) return 'sedation';
  if (/adrenaline|epinephrine|milrinone|primacor|furosemide|lasix|dobutamine|dopamine|tridil|nitroglycer/i.test(n)) return 'inotrope';
  return '';
}

/* Co-trimoxazole is on almost every oncology patient as PCP prophylaxis,
   three days a week — it is not part of the treatment story and would
   crowd out the antibiotic that matters. It appears only at treatment
   dose. The threshold is the prophylactic dose the app already ships
   (2.5 mg/kg per 12 hours); anything the physician has raised above it is
   a treatment course. No dose is set here. */
function isProphylacticCotrimoxazole(d) {
  const n = `${d.name_en || ''} ${d.short_en || ''} ${d.ar_name || ''}`;
  const isCotri = /trimethoprim|sulfamethoxazole|cotrimoxazole|septrin|sutrim|ستريم/i.test(n);
  if (!isCotri) return false;
  if (/high dose|\bHD\b/i.test(`${d.name_en || ''} ${d.suffix_ar || ''}`)) return false;
  return !(Number(d.md_per_kg) > 2.5);
}

/* "Noradrenaline 0.1 mic/kg/min — 1 ml/hr" */
function infusionText(d, patient, sel) {
  const plan = S.infusionPlan(d, patient, sel);
  if (!plan) return shortName(d);
  const unit = S.DOSE_UNIT_EN[d.dose_unit] || 'mg';
  const per = d.dose_basis === 'm2' ? 'm²' : 'kg';
  const time = d.dose_time === 'min' ? 'min' : 'hr';
  return `${shortName(d)} ${S.fmtCalc(plan.dose)} ${unit}/${per}/${time}`
    + ` — ${S.fmtDose(plan.mlPerHour)} ml/hr`;
}

const REGIMEN_EN = {
  maint: 'maintenance',
  maint_deficit: 'maintenance + deficit',
  hyper: 'hyperhydration',
  insensible: 'insensible losses',
};

/* "50% hyperhydration — 66 ml/hr" */
function fluidText(sel, patient) {
  const plan = S.fluidPlan(sel, patient);
  if (!plan) return '';
  const f = (sel && sel.fluid) || {};
  const pct = plan.share === 1 ? '' : `${S.round1(plan.share * 100)}% `;
  const name = REGIMEN_EN[f.regimen || 'maint'] || 'maintenance';
  const restr = plan.restricted ? ', fluid restriction' : '';
  return `${pct}${name}${restr} — ${S.fmtDose(plan.mlPerHour)} ml/hr`;
}

/* The day of the chemotherapy cycle, in English — the Arabic "يوم ٣" that
   the daily sheet prints would read backwards on a Latin form. */
function cycleDayEn(patient, forDate) {
  if (!patient.cycleName && patient.cycleDay == null) return '';
  /* 5 December 2026: "Admission" and "ICU" are not a chemotherapy — the admission day is written on its own (dxLine) */
  if (/^(admission|icu)$/i.test(String(patient.cycleName || '').trim())) return '';
  /* 20 December 2026: each date with the cycle that was running on it (Sheet.cycleOn) — a cycle started on day 15
     no longer relabels days 1 to 14 */
  const c = S.cycleOn(patient, forDate);
  if (!c || /^(admission|icu)$/i.test(c.name)) return '';
  return `Day ${c.day}${c.name ? ' ' + c.name : ''}`;
}

/* 5 December 2026, Dr Boulos: "The ICU daily progress sheet, the handover, does not retrieve both the titles of
   diagnoses. If a patient is day 3 admission and day 12 ICE, it just mentions the day 2 admission." — the diagnosis,
   the day of the chemotherapy, and the day of the admission (counted from the admission date, the admission day being
   day 1, as the ward's handover counts it) */
function admissionDayEn(patient, forDate) {
  const a = Date.parse(`${String(patient.admissionDate || '')}T00:00:00Z`);
  const b = Date.parse(`${String(forDate || '')}T00:00:00Z`);
  if (!isFinite(a) || !isFinite(b) || b < a) return '';
  return `Day ${Math.floor((b - a) / 86400000) + 1} admission`;
}
function dxLine(patient, date) {
  return [patient.diagnosis || '', cycleDayEn(patient, date), admissionDayEn(patient, date)].filter(Boolean).join('  —  ');
}

/* ── every drug on today's order that has a place on this sheet ───
 *
 * Dr Boulos, 8 October 2026: "add check boxes next to drugs to choose
 * whether to add them to the handover".
 *
 * The handover used to take whatever the day's order held, which is right
 * most of the time and wrong exactly when it matters: a child on five
 * antibiotics, two of them finishing, fills the treatment rule so the one
 * that is actually being escalated cannot be read; the saline running to
 * keep a line open is not part of the story. Before this the only way to
 * leave one out was to type the whole rule by hand, which then stopped
 * following the order for everything else on it.
 *
 * So the candidates are listed first and the sheet is built from the ones
 * that are ticked. `field` is the rule each one would go on; `label` is
 * how it is named in the tick list; `text` is what it puts on the paper.
 * Nothing here decides a dose.
 */
function icuCandidates(patient, order, drugs, forDate) {
  const sel = (order && order.sel) || {};
  const out = [];

  (drugs || []).forEach((d) => {
    const s = sel[d.id];
    if (!s || !s.on) return;

    /* the maintenance bag. Written as its own kind because only ONE of
       them reaches the rule — the last one ordered — with anything on a
       pump listed after it. */
    if (d.mode === 'fluid') {
      const text = fluidText(s, patient);
      if (text) out.push({ id: d.id, field: 'fluids', bag: true,
        label: shortName(d) || 'IV fluids', text });
      return;
    }

    if (d.mode === 'infusion') {
      const role = icuRole(d);
      /* 7 November 2026: "losec infusion doesnt have a handover check, i
         want it to display in wards". An infusion that is neither sedation,
         an inotrope nor a pumped fluid — omeprazole (Losec) running
         continuously, say — used to be dropped here, so it had no tick and
         never reached a handover. It is offered like any everyday
         supportive now: a tick on the order, OFF until ticked, and with its
         rate on the ward handover and in the ICU sheet's treatment box. */
      if (!role) {
        out.push({ id: d.id, field: 'meds', optIn: true,
          label: shortName(d) || d.name_en || '', text: infusionText(d, patient, s) });
        return;
      }
      out.push({ id: d.id,
        field: role === 'sedation' ? 'sedation'
          : role === 'inotrope' ? 'inotropes' : 'fluids',
        label: shortName(d), text: infusionText(d, patient, s) });
      return;
    }

    if ((d.group || '') === 'antimicrobial') {
      if (isProphylacticCotrimoxazole(d)) return;
      const day = S.antibioticDay(patient, d, forDate) || 1;
      const name = [doseMark(d), shortName(d)].filter(Boolean).join(' ');
      /* Dr Boulos, 14 October 2026: "all antibiotics must be handed over".
         No tick, no way to leave one off: the next shift has to know what
         the child is on and which day of it they are. */
      out.push({ id: d.id, field: 'antibiotics', label: name, text: `D${day} ${name}`,
        always: true });
      return;
    }

    /* ── the everyday supportives ──
       "I was talking about everyday supportive medications like anti lysis
       and canula care, the user should have the option to add them to
       medications box in handover or not."

       Every other ticked drug on the order — the allopurinol, the
       phosphate binder, the mouthwash, the cannula care — can go into the
       handover's treatment box, and starts OFF. These are the ones the
       handover does not need by default and sometimes does, which is the
       opposite default from everything above. */
    /* Everything else that prints something is offered, including the
       lines classed as "not a drug": cannula care is one of them and is
       one of the two he named. The default is OFF, so offering a line
       nobody wants costs a tick box nobody ticks, while filtering by
       class would have silently withheld the thing he asked for. */
    const text = S.orderLine(d, s, patient);
    if (text && text.trim()) {
      out.push({ id: d.id, field: 'meds', optIn: true,
        label: shortName(d) || d.name_en || '', text: text.trim() });
    }
  });

  return out;
}

/* ── what reaches the handover, and who decides ───────────────────
 * Dr Boulos, 14 October 2026: "The tick box to select handover drugs
 * should be in the doctor orders sheet not the handover".
 *
 * So the decision now lives on the ORDER, beside the drug, where it is
 * made — not on the handover screen, which is written hours later by
 * somebody who has to work out what was meant. `sel.handover` holds it.
 *
 * Three kinds, three defaults:
 *   always   every antibiotic. No tick at all; it goes.
 *   opt-in   the everyday supportives. OFF unless ticked.
 *   opt-out  sedation, inotropes, pumped fluids and the bag. ON unless
 *            unticked — which is how it has always been, and only the
 *            exclusions are stored, so a drug added to the order later is
 *            on the handover without anybody going to tick it.
 */
function icuPicked(order, cand) {
  /* the old signature took (state, id) and read the handover's own record.
     A call that still passes an id gets the opt-out answer, which is what
     that call always meant. */
  if (cand == null || typeof cand !== 'object') {
    const st = order, id = cand;
    return !(st && st.drugs && st.drugs[id] === false);
  }
  if (cand.always) return true;
  const sel = ((order && order.sel) || {})[cand.id] || {};
  return cand.optIn ? sel.handover === true : sel.handover !== false;
}

/* ── what the sheet knows about this patient today ─────────────── */
function icuFacts(patient, order, drugs, forDate, state) {
  const sedation = [], inotropes = [], antibiotics = [], pumpedFluids = [], meds = [];
  let fluids = '';

  icuCandidates(patient, order, drugs, forDate)
    .filter((c) => icuPicked(order, c))
    .forEach((c) => {
      if (c.bag) { fluids = c.text || fluids; return; }
      if (c.field === 'sedation') sedation.push(c.text);
      else if (c.field === 'inotropes') inotropes.push(c.text);
      else if (c.field === 'fluids') pumpedFluids.push(c.text);
      /* Dr Boulos, 16 October 2026: "If medications are chosen to be in the
         handover, just mention the name in English, and no need to mention
         the dose." The handover's treatment box is a list of what the child
         is ON, read by the next shift in a hurry; the dose is on the order
         sheet beside it and repeating it here is a second place to get it
         wrong. The antibiotics above keep their day count, which is the
         one thing that is NOT on the order sheet. */
      else if (c.field === 'meds') meds.push(c.label || c.text);
      else antibiotics.push(c.text);
    });

  // left in drug-list order, which is the order the ward reads them in:
  // the carbapenem, then colistin, then the gram-positive cover
  return {
    sedation: sedation.join('  ·  '),
    inotropes: inotropes.join('  ·  '),
    // the maintenance bag first, then anything running on a pump beside it
    fluids: [fluids, ...pumpedFluids].filter(Boolean).join('  ·  '),
    antibiotics: antibiotics.join('  ·  '),
    /* the everyday supportives the order ticked across: one per line and
       by their English names alone, because the treatment box is a list of
       what the child is on and not a second prescription */
    meds: meds.join('\n'),
  };
}

/* ══════════════════════════════════════════════════════════════════
 * The fields, in one place
 *
 * The handover window and the printed sheet are generated from the SAME
 * list, so a field can never appear in one and not the other. `auto` names
 * the icuFacts value that pre-fills the field: the physician can still
 * type over it, and clearing it back to empty prints an empty rule, but
 * nothing has to be retyped.
 * ══════════════════════════════════════════════════════════════════ */
const FIELDS = [
  { sec: 'CNS', key: 'temp', label: 'Temp', unit: '°C' },
  { sec: 'CNS', key: 'gcs', label: 'GCS', unit: '/15' },
  { sec: 'CNS', key: 'sedation', label: 'Sedation', auto: 'sedation' },
  { sec: 'CNS', key: 'convulsions', label: 'Convulsions' },

  { sec: 'CVS', key: 'abp', label: 'ABP', unit: 'mmHg' },
  { sec: 'CVS', key: 'hr', label: 'HR', unit: 'bpm' },
  { sec: 'CVS', key: 'pp', label: 'PP' },
  { sec: 'CVS', key: 'perfusion', label: 'Perfusion' },
  { sec: 'CVS', key: 'inotropes', label: 'Inotropes', auto: 'inotropes' },
  { sec: 'CVS', key: 'echo', label: 'Last echo' },

  { sec: 'CHEST', key: 'airEntry', label: 'Air entry' },
  { sec: 'CHEST', key: 'spo2', label: 'SpO2', unit: '%' },
  { sec: 'CHEST', key: 'rr', label: 'RR', unit: '/min' },
  { sec: 'CHEST', key: 'imaging', label: 'Last imaging' },

  { sec: 'GIT', key: 'dv', label: 'D / V' },
  { sec: 'GIT', key: 'abdomen', label: 'Abdomen' },
  { sec: 'GIT', key: 'fluids', label: 'IV fluids', auto: 'fluids' },
  { sec: 'GIT', key: 'rbs', label: 'RBS' },
  { sec: 'GIT', key: 'diet', label: 'Diet' },

  { sec: 'CULTURES', key: 'swabs', label: 'Rectal / Nasal' },
  { sec: 'CULTURES', key: 'blood', label: 'Blood culture' },
  /* two spare rules on the paper form, unlabelled there; the handover
     window has to call them something to put a box beside */
  { sec: 'CULTURES', key: 'culture3', label: '', editLabel: 'Other culture' },
  { sec: 'CULTURES', key: 'culture4', label: '', editLabel: 'Other culture' },
];

/* The tubes. Each row is a label, some boxes to tick, and some short
   blanks to write in. A ticked box prints ticked; an untouched one prints
   as the empty square it has always been, so the sheet can still be
   ticked by hand at the bedside. */
const TUBES = [
  /* the box beside the label is what says the tube is in; the row carries
     three blanks as it is, and spelling that out again wrapped the line */
  { key: 'ett', label: 'ETT',
    checks: [{ key: 'ettIn', label: '' }],
    blanks: [{ key: 'ettSize', label: 'Size' }, { key: 'ettLength', label: 'Len' },
             { key: 'ettDate', label: 'Date' }] },
  { key: 'ryle', label: 'Ryle',
    checks: [{ key: 'ryleOpen', label: 'Open' }, { key: 'ryleClosed', label: 'Closed' }],
    blanks: [{ key: 'ryleNote', label: '' }] },
  { key: 'urinary', label: 'Urinary',
    checks: [{ key: 'foley', label: 'Foley' }, { key: 'silicon', label: 'Silicon' }],
    blanks: [{ key: 'urSize', label: 'Size' }, { key: 'urDate', label: 'Date' }] },
  { key: 'ivaccess', label: 'IV access',
    checks: [{ key: 'cannula', label: 'Cannula' }, { key: 'cvl', label: 'CVL' }],
    blanks: [{ key: 'ivNote', label: '' }] },
];

/* The two boxes that are a block of writing rather than a list of rules.
   `firstKey` is a single field that owns the FIRST rule — the antibiotic
   courses, which is where the receiving team looks first — and `key` is
   the free block underneath it, one typed line per rule. */
const BLOCKS = [
  { sec: 'TREATMENT', key: 'treatment', lines: 6,
    firstKey: 'antibiotics', firstLabel: 'Antibiotics', auto: 'antibiotics',
    /* and the supportives ticked over from the order fill the box under
       it — the physician types over them like any other auto field */
    bodyAuto: 'meds' },
  { sec: 'TO-DO', key: 'todo', lines: 9 },
];

/* One extra blank in the identity strip. DOA comes from the patient
   record; COA is the ward's own note and is typed. */
const ID_FIELDS = [{ key: 'coa', label: 'COA' }];

/* An empty state, so callers never have to construct one. */
function emptyState() {
  const st = { fields: {}, tubes: {}, checks: {}, touched: {}, drugs: {} };
  FIELDS.forEach((f) => { st.fields[f.key] = ''; });
  ID_FIELDS.forEach((f) => { st.fields[f.key] = ''; });
  BLOCKS.forEach((b) => {
    st.fields[b.key] = '';
    if (b.firstKey) st.fields[b.firstKey] = '';
  });
  TUBES.forEach((t) => {
    t.checks.forEach((c) => { st.checks[c.key] = false; });
    t.blanks.forEach((b) => { st.tubes[b.key] = ''; });
  });
  return st;
}

/* What a field prints: what the physician typed, else what the app worked
   out from today's order, else nothing at all.
 *
 * `touched` is what separates "never opened this field" from "deliberately
 * emptied it". Without it, clearing the inotrope rule would simply refill
 * itself from the order on the next keystroke and there would be no way to
 * print an empty rule for a drug that has been stopped. An untouched auto
 * field keeps following the order, which is the point of filling it in.
 *
 * `state` may be missing or partial — an old saved sheet, or a patient
 * opened for the first time — and every lookup tolerates it. */
function valueFor(f, state, facts) {
  const key = f.key;
  if (state && state.touched && state.touched[key]) {
    const v = state.fields ? state.fields[key] : '';
    return v == null ? '' : String(v);
  }
  const typed = state && state.fields ? state.fields[key] : undefined;
  if (typed !== undefined && typed !== null && String(typed) !== '') return String(typed);
  if (f.auto && facts && facts[f.auto]) return facts[f.auto];
  return '';
}

/* ── the writing block of a block box ─────────────────────────────
 * The drugs the order handed over, and then what the physician typed
 * UNDER them — never instead of them.
 *
 * Dr Boulos, 17 October 2026: "if i type in medication boxes, it replaces
 * the retrieved drugs". It did, and badly: one character typed into the
 * treatment box and every drug ticked across on the order sheet vanished
 * from the preview and from the paper — that day and, the sheet being
 * carried over to the next day, every day after it. The box read as a
 * single field that either followed the order or held typed text, the way
 * the one-line rules above it do, and typing was a one-way door.
 *
 * It is the same fault as the report an hour earlier: "the drugs i chose
 * for handover are available on the UI of the program but not in the
 * preview or the printed paper". The ticks were stored, the candidate list
 * carried them, the box simply refused to print them.
 *
 * So the two are added. The drugs come first, in the order the ward reads
 * them, and the typed lines follow. Taking a drug off the box is still one
 * tick — on the order sheet, beside the drug, where that decision lives.
 *
 * A typed line that repeats a carried drug is printed once, not twice:
 * typing the names in by hand was the only way to get them on the box
 * until now, and those lines are still in every saved sheet.
 *
 * Interior blank lines are kept — a blank rule between two groups is
 * deliberate — and trailing ones dropped, those being the cursor sitting
 * on the next rule rather than a rule anybody wanted.
 */
function blockLines(b, state, facts) {
  const st = state || {};
  const auto = (b.bodyAuto && facts && facts[b.bodyAuto])
    ? String(facts[b.bodyAuto]).split('\n').filter((s) => s.trim()) : [];
  const own = String((st.fields && st.fields[b.key]) || '').split('\n');
  const seen = Object.create(null);
  const out = [];
  const push = (s) => {
    const k = String(s).trim().toLowerCase();
    if (k && seen[k]) return;
    if (k) seen[k] = 1;
    out.push(String(s));
  };
  auto.forEach(push);
  own.forEach(push);
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

/* ── the page ─────────────────────────────────────────────────── */

/* One labelled writing rule inside a box. `val` is what goes on the rule;
   `unit` prints small and grey at the end. */
const row = (label, val, unit) =>
  `<div class="r"><span class="lb">${esc(label)}</span>` +
  `<span class="ln"><span class="v${String(val || '').length > 58 ? ' long' : ''}">` +
  `${esc(val || '')}</span></span>` +
  (unit ? `<span class="un">${esc(unit)}</span>` : '') + '</div>';

/* A box with its rotated section tab down the left edge. */
const box = (tab, inner, cls) =>
  `<div class="box${cls ? ' ' + cls : ''}"><div class="tab">${esc(tab)}</div>` +
  `<div class="in">${inner}</div></div>`;

const gridTable = (head, rows, cols) => {
  const th = `<tr>${head.map((h, i) => `<th${i === 0 ? ' class="k"' : ''}>${esc(h)}</th>`).join('')}` +
    Array.from({ length: Math.max(0, cols - head.length) }, () => '<th></th>').join('') + '</tr>';
  const tr = rows.map((r) => `<tr><td class="k">${esc(r)}</td>` +
    Array.from({ length: cols - 1 }, () => '<td></td>').join('') + '</tr>').join('');
  return `<table class="grid">${th}${tr}</table>`;
};

function icuCss() {
  return `
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  /* A browser drops background colours when it PRINTS unless it is told
     not to, so every grey and every tinted table head in here was coming
     out of the printer white — the CNS and CVS tabs above all, which the
     paper template prints grey. This is the line that makes the print
     match the screen. (Dr Boulos, 20 September 2026.) */
  html, body { margin: 0; padding: 0; background: #fff; color: #000;
               -webkit-print-color-adjust: exact; print-color-adjust: exact;
               font-family: 'Segoe UI', Tahoma, Arial, sans-serif; }
  /* --fs is the body type and --rh the height of one writing rule; the fit
     script lowers both together until the sheet is one page. */
  .icu { width: ${S.PAGE_W_MM}mm; height: ${S.PAGE_H_MM}mm; padding: 6mm 7mm 5mm;
         display: flex; flex-direction: column; --fs: 10pt; --rh: 4.6mm; }

  /* ── masthead ── */
  .top { display: flex; align-items: center; gap: 4mm; }
  .top .logo { height: 13mm; width: auto; }
  .top h1 { flex: 1; margin: 0; font-size: 19pt; font-weight: 600; letter-spacing: .2px; }
  .top .dt { font-size: 9.5pt; letter-spacing: .8px; color: #333; white-space: nowrap; }
  .top .dt b { font-weight: 600; display: inline-block; min-width: 9mm;
               border-bottom: 0.4mm solid #000; text-align: center; padding: 0 1mm;
               color: #000; letter-spacing: 0; }
  .rule { border-top: 0.9mm solid #000; margin: 1.6mm 0 2.2mm; }

  /* ── identity block ── */
  .idbox { border: 0.3mm solid #000; border-radius: 1.6mm; padding: 2mm 3mm 2.4mm; }
  .idbox .line1 { display: flex; gap: 3mm; align-items: flex-end; }
  /* min-width:0 lets a flex field SHRINK. Without it a long value — a COA
     of more than a few words — grows its field instead of being clipped at
     the rule, and pushes itself past the border of the box. */
  .idbox .f { display: flex; flex-direction: column; min-width: 0; }
  .idbox .f.name { flex: 2.4; }
  .idbox .f.mrn  { flex: 1.5; }
  .idbox .f.age { flex: .7; }
  .idbox .f.sex { flex: .45; }
  .idbox .f.wt { flex: .95; }
  .idbox .f.doa { flex: 1.25; }
  .idbox .f.coa { flex: 2.2; }
  .idbox .f.dx  { flex: 1; margin-top: 1.6mm; }
  /* the identity strip scales with the rest of the sheet, so a long COA
     that wraps onto a second line is shrunk to fit like everything else
     instead of pushing the two columns off the bottom of the paper */
  .idbox label { font-size: calc(var(--fs) * 0.72); letter-spacing: .6px; color: #555;
                 white-space: nowrap; overflow: hidden; }
  /* A typed value WRAPS rather than being cut off. The COA the ward writes
     is often a phrase, not a word, and a clipped one reads as a different
     diagnosis — "Febrile neut" — which is worse than a taller strip. */
  .idbox .val { border-bottom: 0.3mm solid #000; min-height: calc(var(--rh) * 1.13);
                padding: 0 1mm; font-size: calc(var(--fs) * 1.1); font-weight: 600;
                display: flex; align-items: flex-end;
                white-space: normal; overflow-wrap: anywhere; line-height: 1.2; }
  /* the short, fixed-shape values never wrap — a date broken across two
     lines reads as two dates */
  .idbox .f.mrn .val, .idbox .f.age .val, .idbox .f.sex .val,
  .idbox .f.wt .val, .idbox .f.doa .val { white-space: nowrap; }
  /* the patient's name is the only Arabic on this form — same Times New
     Roman as the order sheets, not the Latin UI face */
  .idbox .val.ar { direction: rtl;
    font-family: 'Times New Roman','Traditional Arabic','Arabic Typesetting',Tahoma,serif; }

  /* ── the two columns of boxes ── */
  .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr;
          gap: 2.4mm; margin-top: 2.4mm; }

  /* ── the two doctors, at the foot of the sheet ──────────────────
     A handover is a transfer of responsibility, and until now nothing on
     the paper recorded who gave it and who took it. The row is a fixed
     height and sits below the columns, so the space it needs comes out of
     the boxes that were already absorbing the leftover page height — the
     to-do, the treatment block and the fluid balance — and nothing else on
     the sheet changes size. (Dr Boulos, 20 September 2026.) */
  .sigrow { flex: none; display: flex; gap: 6mm; margin-top: 2.2mm; }
  .sigrow .sg { flex: 1; display: flex; align-items: flex-end; gap: 2mm; min-width: 0; }
  .sigrow .lb { flex: 0 0 auto; font-size: calc(var(--fs) * 0.82); font-weight: 600;
                letter-spacing: .6px; white-space: nowrap; padding-bottom: 0.3mm; }
  .sigrow .ln { flex: 1; min-width: 0; border-bottom: 0.25mm solid #000;
                min-height: var(--rh); }
  /* A column is a grid item, and a grid item's automatic minimum size is
     its CONTENT — so a long handover made the column grow straight past
     the bottom of the grid and print over the two signature rules, while
     the grid box itself stayed where it was. A zero min-height lets the
     column be the height of its grid area, and hiding its overflow turns
     what does not fit into real overflow, which is what the fit script
     measures. Together they mean a long sheet shrinks its type instead of
     writing over the signatures. (Dr Boulos, 24 September 2026:
     "sometimes the ICU handover overlaps the lowermost tables with the
     signatures".) */
  .col { display: flex; flex-direction: column; gap: 2.4mm; min-width: 0;
         min-height: 0; overflow: hidden; }
  /* the writing boxes absorb whatever page height is left over, so the
     sheet ends at the paper's edge instead of trailing off into white */
  .box.grow { flex: 1; }
  .box.grow .in, .box.grow table.grid { height: 100%; }

  .box { display: flex; border: 0.3mm solid #000; border-radius: 1.6mm;
         overflow: hidden; min-width: 0; }
  .box .tab { flex: 0 0 6.4mm; background: #e6e6e6; border-right: 0.3mm solid #000;
              writing-mode: vertical-rl; transform: rotate(180deg);
              display: flex; align-items: center; justify-content: center;
              font-size: calc(var(--fs) * 0.8); letter-spacing: 1.4px; font-weight: 500; }
  .box .in { flex: 1; min-width: 0; padding: 1.4mm 2.4mm 1.8mm; }
  .box.flush .in { padding: 0; }

  /* a labelled writing rule */
  .r { display: flex; align-items: flex-end; gap: 2mm; margin-top: 1.5mm; min-width: 0; }
  /* a tube row that has had to wrap keeps its label beside the FIRST line,
     not floating against the middle of a two-line row */
  .r.w { align-items: flex-start; }
  .r.w .lb { padding-top: 0.6mm; }
  .r:first-child { margin-top: 0.6mm; }
  .r .lb { flex: 0 0 22mm; font-size: var(--fs); padding-bottom: 0.3mm; white-space: nowrap; }
  .r.w .lb { flex: 0 0 16mm; }
  .r .ln { flex: 1; min-width: 0; border-bottom: 0.25mm solid #000; min-height: var(--rh);
           display: flex; align-items: flex-end; padding: 0 1mm; }
  /* a filled value WRAPS rather than being clipped — an inotrope list is
     never worth truncating, and the rule simply grows to hold it */
  .r .ln .v { font-size: calc(var(--fs) * 0.9); font-weight: 600; line-height: 1.25;
              white-space: normal; overflow-wrap: anywhere; }
  /* three inotropes on one rule: smaller, so it costs one line not three */
  .r .ln .v.long { font-size: calc(var(--fs) * 0.74); line-height: 1.2; }
  .r .un { flex: 0 0 auto; font-size: calc(var(--fs) * 0.8); color: #444; padding-bottom: 0.3mm; }

  /* free rules, for the boxes that are all writing space */
  /* the box asks for room for its own number of rules — the floor lives
     here rather than on each rule, for the reason below */
  .free { display: flex; flex-direction: column; height: 100%;
          min-height: calc(var(--rh) * 1.09 * var(--n, 6)); }
  /* EVERY RULE THE SAME HEIGHT, written on or not.
     Dr Boulos, 17 October 2026: "if another line is going to be used, the
     space between lines increases". It did, by exactly one line of type per
     written rule. The rules grew from their own content (flex: 1 0 auto),
     so a rule's share of the box was added to the height of the words in
     it: an empty rule came out 25 px tall and a written one 40, and the
     gap under each drug grew as more drugs were carried across. Sizing
     them from zero (flex: 1 0 0) shares the box out equally instead, so
     the rules are evenly spaced however many are written on.
     The automatic minimum size is left alone — no min-height here — so a
     long line that takes two rows of type still gets the height for both
     rather than printing on top of the rule below; the extra shows up as
     overflow, which the fit script answers by dropping the type. */
  .free > div { flex: 1 0 0; border-bottom: 0.25mm solid #000;
                display: flex; align-items: flex-end; padding: 0 1mm 0.3mm; }
  .free > div:last-child { border-bottom: 0; }
  .free > div .v { font-size: calc(var(--fs) * 0.9); font-weight: 600; line-height: 1.25;
                   white-space: normal; overflow-wrap: anywhere; }

  /* inline blanks inside a row (ETT size / length / date …) */
  /* A tube row WRAPS rather than clipping. The ETT row carries three
     labels and three blanks, and a written date at the end of it was being
     cut in half by the edge of the box — "11/9" printing as "11/". The row
     is allowed a second line instead, and the fit script pays for it. */
  .sub { display: flex; align-items: flex-end; gap: 1.2mm 1.6mm; flex-wrap: wrap;
         font-size: calc(var(--fs) * 0.95); flex: 1; min-width: 0; }
  .sub .t { white-space: nowrap; flex: 0 0 auto; }
  /* a blank that has been written in keeps the width of what it holds;
     the empty ones share out whatever is left */
  .sub .b { flex: 1 1 auto; border-bottom: 0.25mm solid #000;
            min-height: calc(var(--rh) * 0.96); min-width: 6mm;
            display: flex; align-items: flex-end; padding: 0 0.6mm;
            font-weight: 600; white-space: nowrap; }
  .cb { display: inline-block; width: 3.2mm; height: 3.2mm; border: 0.3mm solid #000;
        margin-right: 0.6mm; vertical-align: -0.4mm; position: relative; }
  /* a box the physician ticked in the handover window prints ticked; an
     untouched one stays an empty square to tick at the bedside */
  .cb.on::after { content: ''; position: absolute; left: 0.85mm; top: 0.1mm;
                  width: 1mm; height: 2.1mm; border: solid #000;
                  border-width: 0 0.45mm 0.45mm 0; transform: rotate(42deg); }

  /* ── the two data tables ── */
  table.grid { width: 100%; border-collapse: collapse; font-size: calc(var(--fs) * 0.9); }
  table.grid th, table.grid td { border: 0.25mm solid #000; height: calc(var(--rh) * 1.17);
                                 padding: 0 1.4mm; text-align: left; font-weight: 400; }
  table.grid th { background: #e6e6e6; font-weight: 500; }
  table.grid th:first-child, table.grid td.k { width: 33%; }
  table.grid.abg th:first-child, table.grid.abg td.k { width: 24%; }
  table.grid tr:first-child th { border-top: 0; }
  table.grid tr td:first-child, table.grid tr th:first-child { border-left: 0; }
  table.grid tr td:last-child, table.grid tr th:last-child { border-right: 0; }
  table.grid tr:last-child td { border-bottom: 0; }

  /* the labs block sets three columns of short values */
  .labs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1.4mm 3mm; }
  .labs .r { margin-top: 0; }
  .labs .r .lb { flex: 0 0 auto; min-width: 12mm; font-size: calc(var(--fs) * 0.95); }
  .labs .r .ln { min-width: 10mm; }
  .cbc { display: flex; align-items: flex-end; gap: 1.4mm; font-size: var(--fs); }
  .cbc .b { flex: 1; border-bottom: 0.25mm solid #000; min-height: var(--rh); text-align: center;
            font-weight: 700; }
  table.abg td:not(.k), table.abg th:not(.k) { text-align: center; font-weight: 700; }
  td.fbv { text-align: center; font-weight: 800; }
  .labs .r .ln { font-weight: 700; padding-left: .6mm; white-space: nowrap;
                 font-size: calc(var(--fs) * 0.92); letter-spacing: -.1px; }
  .rf { font-weight: 900; background: #b3b3b3; color: #000; padding: 0 .6mm;
        -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  `;
}

/* ── keep it on one page ──────────────────────────────────────────
 * The page is a fixed A4 box and the two columns are flex, so anything
 * that does not fit silently overflows the bottom edge instead of making
 * a second page — which on a handover is the same as losing it. The fit
 * drops --fs and --rh together until neither column overflows. It never
 * removes a line: the worst case is small type, which is what the unit
 * asked for.
 *
 * It is written as an ordinary function rather than a string because it
 * has to run in TWO places, and they must agree exactly:
 *
 *   the printed page   as an inline <script>, in the clean window that
 *                      main.js opens to print or to write the PDF
 *   the preview        called from the app itself on the iframe's
 *                      document. The renderer's Content Security Policy is
 *                      `script-src 'self'` and refuses an inline script
 *                      inside a srcdoc frame, so the preview is built with
 *                      `inlineFit: false` — otherwise it would show a
 *                      full-size page while the paper came out shrunk, and
 *                      log a CSP refusal on every keystroke.
 */
function fitIcuPages(doc) {
  var MAX = 10, MIN = 6.2, EMERGENCY = 2.8;   /* body type, in points */
  function over(el) {
    /* Every box that can be squeezed, not just the two columns: a column
       that is clipped to its grid area passes the drug on to the boxes
       inside it, and a box hides its own overflow, so a squeezed sheet can
       look as though it fits while a line of it is cut off inside a box. */
    var c = el.querySelectorAll('.col, .box .in'), i;
    for (i = 0; i < c.length; i++) {
      if (c[i].scrollHeight > c[i].clientHeight + 0.5) return true;
    }
    /* and the thing the ward actually sees: a column reaching the two
       signatures at the foot. Measured, not inferred — a grid item can
       spill past its own grid box without either box reporting it. */
    var sig = el.querySelector('.sigrow');
    if (sig) {
      var top = sig.getBoundingClientRect().top;
      for (i = 0; i < c.length; i++) {
        if (c[i].getBoundingClientRect().bottom > top + 0.5) return true;
      }
    }
    return el.scrollHeight > el.clientHeight + 0.5;
  }
  function put(el, fs) {
    el.style.setProperty('--fs', fs + 'pt');
    /* the rules keep their proportion to the type, so a shrunken sheet
       still looks like the paper form rather than a squashed one */
    el.style.setProperty('--rh', (4.6 * fs / MAX).toFixed(3) + 'mm');
  }
  /* the largest size in [lo,hi] that still fits */
  function search(el, lo, hi) {
    var k, mid;
    for (k = 0; k < 14; k++) {
      mid = (lo + hi) / 2; put(el, mid);
      if (over(el)) hi = mid; else lo = mid;
    }
    put(el, lo);
  }
  var s = doc.querySelectorAll('.icu'), i;
  for (i = 0; i < s.length; i++) {
    var el = s[i];
    put(el, MAX);
    if (!over(el)) continue;
    put(el, MIN);
    if (!over(el)) { search(el, MIN, MAX); continue; }
    /* Below the comfortable floor. A handover this long is not a sheet
       anyone would write, but type too small to read beats a line of it
       falling off the bottom edge where nobody sees it go. The floor went
       from 3.8pt to 2.8pt on 24 September 2026, when the written rules
       started growing to hold a wrapped line instead of letting the next
       line print on top of it: the tallest test sheet needs 3.6pt now. */
    put(el, EMERGENCY);
    if (over(el)) continue;                   /* nothing more to give */
    search(el, EMERGENCY, MIN);
  }
}

function icuFitScript() {
  return '<scr' + `ipt>(function(){
  var fit=function(){ (${fitIcuPages.toString()})(document); };
  if(document.readyState==='complete') fit();
  else window.addEventListener('load', fit);
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
})();</scr` + 'ipt>';
}

/**
 * The whole page, as a standalone HTML document.
 * @param {Object} patient
 * @param {Object} order     the patient's saved order ({sel, extra})
 * @param {Array}  drugs     the drug list the order refers to
 * @param {Object} opts      {logos:{nci}, date:'YYYY-MM-DD', state:{…},
 *                             inlineFit:false to leave the fit to the caller}
 */
function buildIcuHtml(patient, order, drugs, opts) {
  const o = Object.assign({ logos: {}, date: '', state: null, inlineFit: true }, opts);
  const date = o.date || new Date().toISOString().slice(0, 10);
  const st = o.state || {};
  /* the state is passed through: it carries which of today's drugs were
     ticked for this sheet */
  const f = icuFacts(patient, order, drugs || [], date, st);
  const [Y, M, D] = date.split('-');

  const dx = dxLine(patient, date);

  const idField = (cls, label, val, ar) =>
    `<div class="f ${cls}"><label>${esc(label)}</label>` +
    `<div class="val${ar ? ' ar' : ''}">${richI(val || '')}</div></div>`;

  /* every rule of a section, in the order the schema lists them */
  const rowsOf = (sec) => FIELDS.filter((x) => x.sec === sec)
    .map((x) => row(x.label, valueFor(x, st, f), x.unit)).join('');

  /* A block box. When the block has a `firstKey` that field owns the first
     rule on its own — the antibiotics — and the free text fills the rules
     under it, one typed line per rule. Lines past the last rule are not
     dropped: they are appended to the last one, so nothing typed can go
     missing off the bottom of the box. */
  const blockOf = (b) => {
    /* the drugs the order handed over, then what the physician typed under
       them — added, never swapped. See blockLines. */
    const typed = blockLines(b, st, f);
    const out = [];
    const free = b.firstKey ? b.lines - 1 : b.lines;
    if (b.firstKey) {
      const v = valueFor({ key: b.firstKey, auto: b.auto }, st, f);
      out.push(`<div>${v ? `<span class="v">${richI(v)}</span>` : ''}</div>`);
    }
    for (let i = 0; i < free; i++) {
      let v = typed[i] || '';
      if (i === free - 1 && typed.length > free) v = typed.slice(free - 1).join('  ·  ');
      out.push(`<div>${v ? `<span class="v">${richI(v)}</span>` : ''}</div>`);
    }
    /* --n is the rule count: the box asks for room for that many writing
       rules and no more. It is what keeps the rules evenly spaced when
       some of them are written on — see the .free rules in the stylesheet. */
    return `<div class="free" style="--n:${b.lines}">${out.join('')}</div>`;
  };

  /* a tube row: its boxes, ticked or not, then its short blanks */
  const tubeRow = (t) => {
    const checks = t.checks.map((c) =>
      `<span class="t"><i class="cb${(st.checks && st.checks[c.key]) ? ' on' : ''}"></i>` +
      `${esc(c.label)}</span>`).join('');
    const blanks = t.blanks.map((b) =>
      (b.label ? `<span class="t">${esc(b.label)}</span>` : '') +
      `<span class="b">${esc((st.tubes && st.tubes[b.key]) || '')}</span>`).join('');
    return `<div class="r w"><span class="lb">${esc(t.label)}</span>` +
      `<div class="sub">${checks}${blanks}</div></div>`;
  };

  /* ── left column ── */
  const cns = box('CNS', rowsOf('CNS'));
  const cvs = box('CVS', rowsOf('CVS'));
  const chest = box('CHEST', rowsOf('CHEST'));
  const git = box('GIT', rowsOf('GIT'));
  const tubes = box('TUBES', TUBES.map(tubeRow).join(''));

  /* fluid balance is read off the chart at the bedside, so it is always
     an empty grid — nothing is typed into it before printing */
  /* 6 November 2026: the HIS's 24-hour balance, 06:00 yesterday to 06:00
     today, in the Last 24 h row — only on the day it was read for */
  const FB = st.fluid && st.fluidDate === date ? st.fluid : null;
  /* 6 November 2026: "balance as a number, urine output as an absolute
     number, and uop per kg per hour, since its always 24 hours, its uop
     divided by weight divided by 24" */
  const kg = parseFloat(patient.weight);
  const uop = FB ? parseFloat(FB.output) : NaN;
  const perKg = FB && isFinite(uop) && kg > 0 ? (Math.round((uop / kg / 24) * 10) / 10).toFixed(1) : '';
  const balance = box('FLUID BALANCE',
    gridTable(['TIME', 'UOP', 'ml/Kg/Hr', 'BALANCE'],
      ['Last 24 h', '6 AM–10 AM', '10 AM–2 PM', '2 PM–6 PM',
        '6 PM–10 PM', '10 PM–2 AM', '2 AM–6 AM'], 4)
      .replace('<td class="k">Last 24 h</td><td></td><td></td><td></td>', FB
        ? `<td class="k">Last 24 h</td><td class="fbv">${esc(FB.output)}</td><td class="fbv">${esc(perKg)}</td>`
          + `<td class="fbv">${esc(FB.balance)}</td>` : '<td class="k">Last 24 h</td><td></td><td></td><td></td>'),
    'flush grow');

  /* ── right column ── */
  /* the ABG trend is the pen's, always blank. The lab box is too, unless
     Labs from HIS filled it for THIS day (5 November 2026: "retrieve all
     ICU labs from HIS … if a lab is not done today, leave blank") — a sheet
     carried over to the next day does not carry yesterday's labs with it */
  const L = st.labs && st.labsDate === date ? st.labs : {};
  const lv = (k) => esc(L[k] == null ? '' : String(L[k]));
  /* Hb under 8, platelets under 20: bold on grey, as on the ward sheet */
  const flag = (k, lim) => {
    const n = parseFloat(L[k]);
    return isFinite(n) && n < lim ? ` <b class="rf">${lv(k)}</b>` : lv(k);
  };
  const lab = ([k, label]) => `<div class="r"><span class="lb">${esc(label)}</span>` +
    `<span class="ln">${lv(k)}</span></div>`;
  const labs = box('LABS',
    `<div class="cbc"><span>CBC (</span><span class="b">${lv('wbc')}</span><span>/</span>` +
    `<span class="b">${lv('anc')}</span><span>/</span><span class="b">${flag('hb', 8)}</span><span>/</span>` +
    `<span class="b">${flag('plt', 20)}</span><span>)</span><span style="padding-left:4mm">CRP</span>` +
    `<span class="b">${lv('crp')}</span></div>
     <div class="labs" style="margin-top:1.6mm">
       ${[['urea', 'Urea'], ['creat', 'Creat'], ['inr', 'INR'], ['bili', 'Bili'], ['ast', 'AST'],
    ['alt', 'ALT'], ['ca', 'Ca'], ['mg', 'Mg'], ['ua', 'UA'], ['po4', 'PO4'], ['albumin', 'Albumin']]
    .map(lab).join('')}
     </div>`);

  /* 5 November 2026: the ABGs since 06:00, read off the HIS for THIS day,
     a column each under its time; empty columns stay for the pen */
  const G = st.abg && st.abgDate === date ? st.abg.slice(0, 4) : [];
  const gcell = (i, k) => esc(G[i] && G[i][k] != null ? String(G[i][k]) : '');
  const abg = box('ABG TREND',
    `<table class="grid abg"><tr><th class="k">TIME</th>${[0, 1, 2, 3].map((i) =>
      `<th>${gcell(i, 'time')}</th>`).join('')}</tr>` +
    [['ph', 'pH'], ['pco2', 'pCO2'], ['hco3', 'HCO3'], ['be', 'BE'], ['lactate', 'Lactate'],
      ['rbs', 'RBS'], ['na', 'Na'], ['k', 'K']].map(([k, r]) =>
      `<tr><td class="k">${r}</td>${[0, 1, 2, 3].map((i) => `<td>${gcell(i, k)}</td>`).join('')}</tr>`).join('') +
    '</table>', 'flush');

  const cultures = box('CULTURES', rowsOf('CULTURES'));
  const todo = box('TO-DO', blockOf(BLOCKS[1]), 'grow');
  /* the antibiotics go on the FIRST rule of the treatment box, which is
     where the receiving team looks first */
  const treat = box('TREATMENT', blockOf(BLOCKS[0]), 'grow');

  const coa = (st.fields && st.fields.coa) || '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>ICU handover — ${esc(patient.name || '')}</title>
<style>${icuCss()}</style></head><body>
<div class="icu">
  <div class="top">
    ${o.logos.nci ? `<img class="logo" src="${o.logos.nci}" alt="">` : ''}
    <h1>ICU Daily Progress Sheet</h1>
    <div class="dt">DATE <b>${esc(+D)}</b> / <b>${esc(+M)}</b> / <b>${esc(Y)}</b></div>
  </div>
  <div class="rule"></div>

  <div class="idbox">
    <div class="line1">
      ${idField('name', 'NAME', patient.name, true)}
      ${idField('mrn', 'MRN', patient.mrn)}
      ${idField('age', 'AGE', Sheet.ageText(patient, o.date) || patient.age || '')}
      ${idField('sex', 'SEX', Sheet.sexText(patient))}
      ${idField('wt', 'WT (KG)', patient.weight != null ? patient.weight : '')}
      ${idField('doa', 'DOA', patient.admissionDate ? fmtDate(patient.admissionDate) : '')}
      ${idField('coa', 'COA', coa)}
    </div>
    <div class="line1">${idField('dx', 'DIAGNOSIS', dx)}</div>
  </div>

  <div class="cols">
    <div class="col">${cns}${cvs}${chest}${git}${tubes}${balance}</div>
    <div class="col">${labs}${abg}${cultures}${todo}${treat}</div>
  </div>

  <div class="sigrow">
    <div class="sg"><span class="lb">HANDED OVER BY</span><span class="ln"></span></div>
    <div class="sg"><span class="lb">RECEIVED BY</span><span class="ln"></span></div>
  </div>
</div>
${o.inlineFit ? icuFitScript() : ''}
</body></html>`;
}

/* ══════════════════════════════════════════════════════════════════
 * The cover of the ICU booklet
 *
 * One page at the front of the folder the daily progress sheets are filed
 * in. It carries the patient's identity, taken from the same record the
 * daily sheet's top strip uses, and the span of the admission — both dates
 * blank, because the second one is not known until the child leaves.
 * ══════════════════════════════════════════════════════════════════ */
function icuCoverCss() {
  return `
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  /* A browser drops background colours when it PRINTS unless it is told
     not to, so every grey and every tinted table head in here was coming
     out of the printer white — the CNS and CVS tabs above all, which the
     paper template prints grey. This is the line that makes the print
     match the screen. (Dr Boulos, 20 September 2026.) */
  html, body { margin: 0; padding: 0; background: #fff; color: #000;
               -webkit-print-color-adjust: exact; print-color-adjust: exact;
               font-family: 'Segoe UI', Tahoma, Arial, sans-serif; }
  .cover { width: ${S.PAGE_W_MM}mm; height: ${S.PAGE_H_MM}mm; padding: 22mm 24mm 18mm;
           display: flex; flex-direction: column; }

  /* The department line sits on the LEFT and the Institute's mark on the
     RIGHT; they were the other way round until Dr Boulos swapped them,
     20 September 2026. The Arabic keeps its right-to-left flow inside its
     own block — only the block moved, so the text now starts at the left
     margin instead of running up against the logo. */
  .chead { display: flex; align-items: center; gap: 6mm; }
  .chead .logo { height: 22mm; width: auto; }
  .chead .dept { flex: 1; text-align: left; direction: rtl;
    font-family: 'Times New Roman','Traditional Arabic',Tahoma,serif;
    font-size: 15pt; line-height: 1.5; font-weight: 700; }
  .chead .dept small { display: block; font-size: 11pt; font-weight: 400; color: #333; }

  .band { margin-top: 16mm; text-align: center; }
  .band .kicker { font-size: 11pt; letter-spacing: 5px; color: #555; }
  .band h1 { margin: 3mm 0 0; font-size: 40pt; font-weight: 700; letter-spacing: 2px; }
  .band .sub { margin-top: 2.5mm; font-size: 12.5pt; color: #333; letter-spacing: .6px; }
  .band .hr { border-top: 1.1mm solid #000; width: 62mm; margin: 7mm auto 0; }

  /* the identity card */
  .card { margin-top: 16mm; border: 0.5mm solid #000; border-radius: 3mm;
          padding: 8mm 9mm 9mm; }
  .card .f { display: flex; align-items: flex-end; gap: 4mm; margin-top: 6.5mm; }
  .card .f:first-child { margin-top: 0; }
  .card label { flex: 0 0 34mm; font-size: 10.5pt; letter-spacing: 1.4px; color: #555;
                text-transform: uppercase; padding-bottom: 1mm; }
  .card .val { flex: 1; min-width: 0; border-bottom: 0.4mm solid #000; min-height: 9mm;
               padding: 0 2mm; font-size: 15pt; font-weight: 600;
               display: flex; align-items: flex-end;
               white-space: nowrap; overflow: hidden; }
  /* the name and the diagnosis are the two that can be long, and neither
     may be cut — they wrap and the card grows instead */
  .card .f.wrap .val { white-space: normal; overflow-wrap: anywhere; line-height: 1.25; }
  .card .val.ar { direction: rtl;
    font-family: 'Times New Roman','Traditional Arabic','Arabic Typesetting',Tahoma,serif; }
  .card .two { display: flex; gap: 7mm; }
  /* five fields share this row now that sex is on it — the age is the one
     that can be two parts ("4Y 6M") and must not be clipped */
  /* Two rows of two rather than one row of four. The age can be three
     parts for an infant ("8M 12D") and a height is three figures, and on
     one row the last value was clipped at the edge of the card. */
  .card .two .f { flex: 1; min-width: 0; margin-top: 6.5mm; }
  .card .two label { flex: 0 0 auto; }

  /* the admission span — the "from" is the date the app knows, the "to" is
     written by hand on the day the child leaves */
  .span { margin-top: 14mm; border: 0.5mm solid #000; border-radius: 3mm;
          padding: 7mm 9mm; display: flex; align-items: flex-end;
          justify-content: center; gap: 3mm 4mm; flex-wrap: wrap; font-size: 14pt; }
  .span .t { white-space: nowrap; letter-spacing: .4px; padding-bottom: 1mm; }
  .span .b { flex: 1 1 40mm; min-width: 30mm; max-width: 56mm;
             border-bottom: 0.4mm solid #000; min-height: 9mm; }
  /* the admission date the app already knows, printed on the rule rather
     than left for the pen; the "to" stays empty until the child leaves */
  .span .b.filled { text-align: center; padding-bottom: 1mm; letter-spacing: .4px; }

  .foot { margin-top: auto; text-align: center; font-size: 10pt; color: #555;
          letter-spacing: 1.2px; }
  `;
}

/**
 * The booklet cover, as a standalone HTML document.
 * @param {Object} patient
 * @param {Object} opts  {logos:{nci}}
 */
function buildIcuCoverHtml(patient, opts) {
  const o = Object.assign({ logos: {} }, opts);
  const p = patient || {};
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>ICU booklet — ${esc(p.name || '')}</title>
<style>${icuCoverCss()}</style></head><body>${coverBody(p, o)}</body></html>`;
}

/* The cover as a fragment, so the booklet can put it in front of the two
   forms in one document rather than printing it on its own. */
function coverBody(p, o) {
  const field = (label, val, ar, wrap, cls) =>
    `<div class="f${wrap ? ' wrap' : ''}${cls ? ' ' + cls : ''}"><label>${esc(label)}</label>` +
    `<div class="val${ar ? ' ar' : ''}">${richI(val == null ? '' : val)}</div></div>`;
  return `
<div class="cover">
  <div class="chead">
    <div class="dept">قسم أورام الأطفال<small>و أمراض الدم السرطانية</small></div>
    ${o.logos.nci ? `<img class="logo" src="${o.logos.nci}" alt="">` : ''}
  </div>

  <div class="band">
    <div class="kicker">INTENSIVE CARE UNIT</div>
    <h1>ICU BOOKLET</h1>
    <div class="sub">Daily progress sheets — one for every day of this admission</div>
    <div class="hr"></div>
  </div>

  <div class="card">
    ${field('Name', p.name, true, true)}
    ${field('MRN', p.mrn)}
    ${field('Diagnosis', p.diagnosis, false, true)}
    <div class="two">
      ${field('Age', Sheet.ageText(p) || p.age || '', false, false, 'age')}
      ${field('Sex', Sheet.sexText(p))}
    </div>
    <div class="two">
      ${field('Weight', p.weight != null && p.weight !== '' ? p.weight + ' kg' : '')}
      ${field('Height', p.height != null && p.height !== '' ? p.height + ' cm' : '')}
    </div>
  </div>

  <div class="span">
    <span class="t">ICU admission from</span>
    <span class="b${o.admissionDate || p.admissionDate ? ' filled' : ''}">${
      esc(fmtDate(o.admissionDate || p.admissionDate || ''))}</span>
    <span class="t">to</span><span class="b"></span>
  </div>

  <div class="foot">NATIONAL CANCER INSTITUTE · CAIRO UNIVERSITY</div>
</div>`;
}

/* '2026-08-27' → '27 / 8 / 2026', in Latin digits — this form is English */
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${+d} / ${+m} / ${y}`;
}

/* ══════════════════════════════════════════════════════════════════
 * THE BOOKLET: cover, summary, admission form — and the discharge form
 * on its own, printed the day the child leaves
 *
 * The two forms are the hospital's own, transcribed from the Quality
 * Assurance Unit's PDFs — ICU Admission Form NCI-ANA-P005/F01 and ICU
 * Discharge Form NCI-ANA-P005/F02, both V 1.0 / August 2026, two pages
 * each. Nothing on them is the app's invention: every heading, every
 * criterion and every box is theirs, in their order.
 *
 * What the app does is fill the four things it already knows — name, MRN,
 * diagnosis and admission date — and leave everything else as an empty
 * rule for the pen, which is how the ward fills them at the bedside.
 *
 * The booklet is one document so that it comes out of the printer in
 * order and stapled the right way round: cover, Patient Summary, then the
 * admission form's two pages. The discharge form is a document of its own
 * behind its own button, because it is filled in on a different day from
 * the rest and printing it with the booklet only wasted paper.
 * ══════════════════════════════════════════════════════════════════ */
function qaCss() {
  return `
  .qa { width: ${S.PAGE_W_MM}mm; height: ${S.PAGE_H_MM}mm; padding: 10mm 9mm 8mm;
        display: flex; flex-direction: column; font-size: 9.2pt; line-height: 1.32; }
  .qa .grow { flex: 1; min-height: 0; }
  .qa table { border-collapse: collapse; width: 100%; }
  .qa td, .qa th { border: 0.28mm solid #000; padding: 1mm 1.6mm; vertical-align: top;
                   font-size: 9pt; }
  .qa th { background: #dce6f1; font-weight: 700; text-align: left; }

  /* the three-cell masthead every QA form carries, measured off the forms
     themselves (24 December 2026): the Quality Assurance Unit's seal in a
     39.8 mm cell on the left, drawn 27.76 x 19.81 mm, 2.4 mm in from the
     rule; the NCI logo in a 42.6 mm cell on the right, 30.82 x 19.81 mm,
     7.7 mm in; between them three cells, 6.18, 6.18 and 12.36 mm, the last
     holding the form's name and code with no rule between, 24.7 mm in all. */
  .qahead { display: flex; border: 0.35mm solid #000; }
  .qahead .seal { flex: 0 0 39.8mm; display: flex; align-items: center;
                  justify-content: flex-start; padding: 0 0 0 2.4mm;
                  border-right: 0.35mm solid #000; box-sizing: border-box; }
  .qahead .seal.nci { flex-basis: 42.6mm; padding-left: 7.7mm;
                      border-right: 0; border-left: 0.35mm solid #000; }
  .qahead .seal img { display: block; height: 19.81mm; width: 27.76mm; }
  .qahead .seal.nci img { width: 30.82mm; }
  .qahead .mid { flex: 1; }
  .qahead .mid div { border-bottom: 0.28mm solid #000; text-align: center;
                     font-weight: 700; font-size: 10.5pt; height: 6.18mm;
                     box-sizing: border-box; padding: 0 1mm;
                     display: flex; align-items: center; justify-content: center; }
  .qahead .mid div:last-child { border-bottom: 0; }
  /* the form's name and code share the third cell, with no rule between */
  .qahead .mid div.two { height: 12.36mm; flex-direction: column; justify-content: space-around; }

  .qatitle { text-align: center; font-weight: 700; font-size: 13.5pt;
             letter-spacing: .3px; margin: 3.5mm 0 2.5mm; }
  .qah { color: #1f5fa9; font-weight: 700; font-size: 10.5pt; margin: 3mm 0 1.3mm; }
  .qah .plain { color: #000; font-weight: 400; font-size: 9.5pt; }

  /* the identity block at the head of both forms */
  .qaid td { height: 6.6mm; }
  .qaid td.k { background: #fff; font-weight: 700; width: 34mm; white-space: nowrap; }
  .qaid td.v { font-weight: 600; }
  .qaid td.v.ar { direction: rtl; text-align: right;
    font-family: 'Times New Roman','Traditional Arabic','Arabic Typesetting',Tahoma,serif;
    font-size: 11pt; }

  /* the criteria columns: a circle bullet, exactly as the form prints */
  .qacrit { display: flex; gap: 0; border: 0.28mm solid #000; }
  .qacrit .col { flex: 1; min-width: 0; }
  .qacrit .col + .col { border-left: 0.28mm solid #000; }
  .qacrit h4 { margin: 0; background: #dce6f1; border-bottom: 0.28mm solid #000;
               padding: 1.1mm 1.6mm; font-size: 9.2pt; }
  .qacrit ul { margin: 1.2mm 0 1.6mm; padding: 0 2mm 0 7mm; list-style: none; }
  .qacrit li { position: relative; margin: 0 0 1.1mm; }
  .qacrit li::before { content: '\\25CB'; position: absolute; left: -4.6mm; top: -0.2mm;
                       font-size: 7.6pt; }
  .qalist { margin: 1mm 0 0; padding: 0 0 0 9mm; list-style: none; }
  .qalist li { position: relative; margin: 0 0 1.5mm; }
  .qalist li::before { content: '\\25CB'; position: absolute; left: -4.8mm; }

  .qabox { border: 0.28mm solid #000; }
  .qaopts { display: flex; gap: 6mm; flex-wrap: wrap; font-weight: 700;
            font-size: 9.5pt; margin: 2mm 0 0; padding-left: 6mm; }
  .qasign { display: flex; gap: 10mm; margin-top: 3mm; }
  .qasign > div { flex: 1; color: #1f5fa9; font-weight: 700; font-size: 10.5pt; }
  .qafoot { display: flex; justify-content: space-between; margin-top: auto;
            padding-top: 2mm; font-weight: 700; font-size: 9pt; }
  .qawrite { flex: 1; min-height: 14mm; }

  /* the summary page: a title, whatever was typed, and ruled lines for the
     rest. The typed text is set at the same rhythm as the rules so the two
     read as one page rather than a paragraph with a ruled box under it. */
  .qa.sum { padding: 18mm 18mm 14mm; }
  .qa.sum h1 { margin: 0 0 9mm; font-size: 20pt; font-weight: 700; letter-spacing: .5px; }
  .qa.sum .sumtext { font-size: 12pt; line-height: 11mm; white-space: pre-wrap;
                     word-wrap: break-word; margin: 0 0 1mm; }
  .qa.sum .sumtext:lang(ar) { direction: rtl; }
  .qa.sum .lines { flex: 1; display: flex; flex-direction: column;
                   justify-content: space-between; }
  .qa.sum .lines i { display: block; border-bottom: 0.3mm solid #000; height: 0; }
  `;
}

const QA_VERSION = 'V 1.0/ August  2026';

/* The seal on the left is the Quality Assurance Unit's own (LOGOS.icuSeal,
   taken from the forms), not the order sheets' scanned quality mark
   (LOGOS.qa), which is a different mark. */
function qaHead(o, formName, code) {
  return `<div class="qahead">
    <div class="seal">${o.logos.icuSeal ? `<img src="${o.logos.icuSeal}" alt="">` : ''}</div>
    <div class="mid">
      <div>National Cancer Institute Hospitals</div>
      <div>Quality Assurance Unit</div>
      <div class="two"><span>${esc(formName)}</span><span>${esc(code)}</span></div>
    </div>
    <div class="seal nci">${o.logos.nci ? `<img src="${o.logos.nci}" alt="">` : ''}</div>
  </div>`;
}

/* NAME / MRN / DIAGNOSIS / ADMISSION DATE come from the record; ALLERGY
   and PAST MEDICAL HO are the ward's to write. */
function qaIdTable(p) {
  return `<table class="qaid">
    <tr><td class="k">NAME</td><td class="v ar">${esc(p.name || '')}</td>
        <td class="k" style="width:24mm">MRN</td><td class="v">${esc(p.mrn || '')}</td></tr>
    <tr><td class="k">PATIENT DIAGNOSIS</td><td class="v" colspan="3">${esc(p.diagnosis || '')}</td></tr>
    <tr><td class="k">ADMISSION DATE</td><td class="v">${esc(p.admissionDate ? fmtDate(p.admissionDate) : '')}</td>
        <td class="k">ALLERGY</td><td></td></tr>
    <tr><td class="k">PAST MEDICAL HO</td><td colspan="3"></td></tr>
  </table>`;
}

function qaFoot(n) {
  return `<div class="qafoot"><span>${QA_VERSION}</span><span>Page ${n} of 2</span></div>`;
}

const CONNECTION_ROWS = `
  <table>
    <tr><th rowspan="2" style="width:15mm">TYPE</th><th colspan="2">IV CANNULA</th>
        <th rowspan="2">PORTA CATH</th><th rowspan="2">MAHU KAR</th>
        <th colspan="2">CVL</th><th rowspan="2">RYLE</th>
        <th rowspan="2">URINARY CATH</th><th rowspan="2">DRAIN NUMBER</th>
        <th rowspan="2">NGT</th><th rowspan="2">CHEST TUBE</th>
        <th rowspan="2" style="font-size:7.4pt">GASTROSTOMY/ JEJUNOSTOMY</th></tr>
    <tr><th style="width:9mm">RT</th><th style="width:9mm">LT</th>
        <th style="width:9mm">RT</th><th style="width:9mm">LT</th></tr>
    <tr><td style="font-weight:700">INSERTION DATE</td>
        ${'<td style="height:13mm"></td>'.repeat(12)}</tr>
  </table>`;

/* ── the ICU admission form, two pages ─────────────────────────── */
const ADMIT_CLINICAL = [
  'Pulse &lt;50 or &gt; 130 beats/minute',
  'Systolic arterial pressure &lt;90 mm Hg.',
  'Mean arterial pressure &lt; 65 mm Hg',
  'Diastolic arterial pressure &gt; 110 mm Hg',
  'Respiratory rate &gt; 35 breaths/minute',
  'Respiratory rate &lt; 10 breaths/minute',
  'SPO2&lt; 88% while on supplemental oxygen',
];
const ADMIT_LAB = [
  'Serum sodium &lt; 115 mEq/L or &gt; 160 mEq/L',
  'Serum potassium &lt; 2.5mEq/L or &gt; 6.5 mEq/L',
  'PaO2 &lt; 60 mm Hg',
  'pH &lt; 7.2 or &gt; 7.6<br><span style="font-size:8.4pt">(in case of COPD Ph&lt;7.35,Pco2 &gt;60,Po2&lt;60)</span>',
  'Serum glucose &gt;500 mg/dl or &lt;70 mg/dl',
  'Serum calcium &gt; 13 mg/dl',
];
const ADMIT_IMAGING = [
  'Acute Cerebral vascular hemorrhage, contusion or subarachnoid hemorrhage',
  'Ruptured viscera, bladder, liver, oesophageal varices or uterus',
  'Dissecting aortic aneurysm',
];
const ADMIT_SURGICAL = [
  'Major Cancer Surgery for monitoring and supportive care.',
  'Postsurgical patients requiring vasoactive medications, multiple units of blood '
  + 'products and/or continuous ventilator support',
  'Pre-operative optimization in pheochromocytoma',
  'Perioperative heart failure for monitoring and management',
];
const ADMIT_DIAGNOSIS = [
  'Acute aortic pathway: dissections, transections, aneurysms',
  'Acute Cerebrovascular stroke', 'Acute congestive heart failure',
  'Acute myocardial infarct with complications', 'Acute pancreatitis',
  'Acute liver failure/ Hepatic encephalopathy', 'Acute unstable arrhythmias',
  'Cardiac arrest', 'Cardiogenic Shock', 'Cardiac tamponade',
  'Complicated acid-base or electrolyte imbalances',
  'Diabetic ketoacidosis with hemodynamic instability',
  'Delirium, other mental status change issues',
  'Gastrointestinal bleeding either Upper or Lower GI, requiring utilization of '
  + 'multiple blood products',
  'Hemodynamically unstable drug overdose', 'Hypertensive emergencies',
  'Imminent respiratory failure',
  'Large volume resuscitation with colloids or crystalloids',
  'Massive blood loss, transfusion for monitoring',
  'Patients who require an IABP', 'Patients who require a LVAD',
  'Patients requiring CRRT', 'Patients requiring ICP monitoring',
  'Pulmonary embolism', 'Severe head injury',
  'Sepsis with hemodynamic instability', 'Subarachnoid hemorrhage',
  'Utilization of intravenous vasoactive medications',
  'Ventilator support with an unsecured airway (endotracheal tube)',
];

const ul = (items, cls) =>
  `<ul class="${cls}">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

function admissionBody(p, o) {
  const head = qaHead(o, 'ICU Admission Form', 'NCI-ANA-P005/F01');
  return `
<section class="qa">
  ${head}
  <div class="qatitle">ICU ADMISSION FORM</div>
  ${qaIdTable(p)}
  <div class="qah">CAUSES OF ICU ADMISSION :</div>
  <div class="qacrit grow">
    <div class="col">
      <h4>1-Clinical Parameters</h4>${ul(ADMIT_CLINICAL, '')}
      <h4>2-Laboratory Values (newly discovered)</h4>${ul(ADMIT_LAB, '')}
      <h4>3-Radiography/ Ultrasonography/ Tomography (newly discovered)</h4>
      ${ul(ADMIT_IMAGING, '')}
      <h4>4- Surgical/ operative</h4>${ul(ADMIT_SURGICAL, '')}
    </div>
    <div class="col">
      <h4>5-Diagnosis/ Mechanical interventions</h4>${ul(ADMIT_DIAGNOSIS, '')}
    </div>
  </div>
  ${qaFoot(1)}
</section>
<section class="qa">
  ${head}
  <div class="qah">VITAL SIGNS<span class="plain">:</span></div>
  <table>
    <tr><th>TEMP</th><th>PULSE</th><th>RR</th><th>BP</th><th>O<sub>2</sub> SAT</th>
        <th>PAIN Score</th><th>Apachi Score</th><th>SOFA score</th></tr>
    <tr>${'<td style="height:11mm"></td>'.repeat(8)}</tr>
  </table>
  <div class="qah">CONNECTION</div>
  ${CONNECTION_ROWS}
  <div class="qah">For surgical cases</div>
  <table>
    <tr><td style="width:56mm;font-weight:700">Intra-operative details/event</td>
        <td style="height:12mm"></td></tr>
    <tr><td style="font-weight:700">Preoperative surgical history</td>
        <td style="height:12mm"></td></tr>
    <tr><td style="font-weight:700">Anesthetic history/ complications</td>
        <td style="height:12mm"></td></tr>
  </table>
  <div class="qah">MEDICAL MANAGEMENT PLAN :</div>
  <div class="qawrite grow"></div>
  <div class="qah">EXPECTED OUTCOME AND TIME FRAME:</div>
  <div class="qawrite grow"></div>
  <div class="qasign"><div>RECEIVING  ICU DOCTOR :</div><div>DATE AND TIME :</div></div>
  ${qaFoot(2)}
</section>`;
}

/* ── the ICU discharge form, two pages ─────────────────────────── */
const DISCHARGE_CAUSES = [
  'Patients no longer meeting Admission Criteria to the ICU',
  'Patients fully conscious', 'No or stabilized cardiac arrythmia state.',
  'Adequate pain control', 'Patients without hemodynamic monitoring',
  'Patients without an endotracheal tube and maintaining SpO2 &gt; or equal to 92%',
  'Systolic Blood pressure &gt; 90 mm Hg without vasoactive agents',
  'Diastolic Blood pressure &lt; 100 mm Hg without vasoactive agents',
  'Resolution of acute abnormal laboratory values',
  '48 hour post removal of support device',
];

function dischargeBody(p, o) {
  const head = qaHead(o, 'ICU Discharge Form', 'NCI-ANA-P005/F02');
  const box = (label) => `<label style="white-space:nowrap">&#9744; ${label}</label>`;
  return `
<section class="qa">
  ${head}
  <div class="qatitle">ICU DISCHARGE FORM</div>
  ${qaIdTable(p)}
  <div class="qah">CAUSES OF ICU DISCHARGE<span class="plain">: The following is not all
    inclusive:</span></div>
  ${ul(DISCHARGE_CAUSES, 'qalist')}
  <div class="qah">VITAL SIGNS:</div>
  <table>
    <tr><th>TEMP</th><th>PULSE</th><th>RR</th><th>BP</th><th>O<sub>2</sub> SAT</th>
        <th>PAIN SCORE</th></tr>
    <tr>${'<td style="height:11mm"></td>'.repeat(6)}</tr>
  </table>
  <div class="qah">CONNECTION :</div>
  ${CONNECTION_ROWS}
  <div class="qah">DISCHARGE SUMMARY :</div>
  <div class="qawrite grow"></div>
  <div class="qah">DISCHARGE DECISION :</div>
  <div class="qaopts">${box('Transfer to Ward')}${box('Transfer to Step-Down Unit')}
    ${box('Transfer to Another Facility')}</div>
  ${qaFoot(1)}
</section>
<section class="qa">
  ${head}
  <div class="qah">DISCHARGE STATUS:</div>
  <div class="qaopts">${box('Improved')}${box('Stable')}${box('Fair')}
    ${box('Unchanged')}${box('Deceased')}</div>
  <div class="qah">PHYSICAL EXAMINATION :</div>
  <div class="qawrite grow"></div>
  <div class="qah">PLAN OF CARE :</div>
  <table>
    <tr><th style="width:50%">MEDICATION PLAN</th><th>NUTRITION PLAN</th></tr>
    <tr><td style="height:26mm"></td><td></td></tr>
    <tr><td style="font-weight:700">PHARMACIST NAME:</td>
        <td style="font-weight:700">CLINICAL NUTRITIONIST:</td></tr>
    <tr><th>PAIN PLAN</th><th>PHYSIOTHPERAPY</th></tr>
    <tr><td style="height:22mm"></td><td></td></tr>
    <tr><td style="font-weight:700">DR :</td>
        <td style="font-weight:700">PHYSIOTHERAPIST:</td></tr>
  </table>
  <div class="qah">DISCHARGE INSTRUCTIONS GIVEN TO :</div>
  <div class="qawrite grow"></div>
  <div class="qasign"><div>ICU DOCTOR :</div><div>DATE AND TIME :</div></div>
  ${qaFoot(2)}
</section>`;
}

/* ── the summary page ──────────────────────────────────────────────
 * A title and sixteen ruled lines, and — since 20 September 2026 — whatever
 * the doctor has already typed, printed above them. The text is the
 * patient's (`patient.icuSummary`), so it comes back the next time the
 * booklet is opened for that child and never turns up on anyone else's.
 *
 * Every line the text uses is a line the pen does not get, so the rules are
 * counted down as the text grows rather than pushed off the bottom of the
 * page: a page that always holds sixteen lines between them, typed or
 * hand-written. A line of typed text is wider than a ruled line is tall, so
 * long paragraphs are counted at the width they actually wrap to. */
const SUMMARY_LINES = 16;
const SUMMARY_COLS = 92;   // characters that fit one line at this type size

function summaryLinesUsed(text) {
  if (!text) return 0;
  return text.split('\n').reduce(
    (n, para) => n + Math.max(1, Math.ceil(para.length / SUMMARY_COLS)), 0);
}

function summaryBody(p) {
  const text = ((p && p.icuSummary) || '').replace(/\s+$/, '');
  const used = summaryLinesUsed(text);
  const rules = Math.max(0, SUMMARY_LINES - used);
  return `
<section class="qa sum">
  <h1>Patient Summary</h1>
  ${text ? `<div class="sumtext">${richI(text)}</div>` : ''}
  <div class="lines">${'<i></i>'.repeat(rules)}</div>
</section>`;
}

function qaDoc(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<style>${css}
  /* every page but the last breaks after itself; the last must not, or the
     printer spits out a blank sheet at the end of the booklet.
     last-child and not last-of-type: the cover is the only DIV among
     SECTIONs, so .cover:last-of-type matched it and swallowed its break,
     which printed the top of the admission form at the foot of the cover. */
  .cover, .qa { page-break-after: always; break-after: page; }
  body > :last-child { page-break-after: auto; break-after: auto; }
</style></head><body>${body}</body></html>`;
}

function buildIcuAdmissionHtml(patient, opts) {
  const o = Object.assign({ logos: {} }, opts);
  return qaDoc(`ICU admission form — ${(patient || {}).name || ''}`,
    icuCoverCss() + qaCss(), admissionBody(patient || {}, o));
}

function buildIcuDischargeHtml(patient, opts) {
  const o = Object.assign({ logos: {} }, opts);
  return qaDoc(`ICU discharge form — ${(patient || {}).name || ''}`,
    icuCoverCss() + qaCss(), dischargeBody(patient || {}, o));
}

function buildIcuSummaryHtml(patient, opts) {
  return qaDoc(`Patient summary — ${(patient || {}).name || ''}`,
    icuCoverCss() + qaCss(), summaryBody(patient || {}));
}

/**
 * The booklet as one document: the cover, the Patient Summary, and the
 * hospital's ICU admission form — four sheets, in the order they are filed.
 *
 * The discharge form is NOT in here. It used to be, and it came out of the
 * printer with the booklet on the day the child was admitted, two pages
 * about leaving the unit stapled behind two pages about arriving in it.
 * It has its own button now and is printed on the day it is needed
 * (Dr Boulos, 20 September 2026) — `buildIcuDischargeHtml` above.
 *
 * The summary comes SECOND, not last: it is the page the next doctor reads
 * first, so it sits behind the cover rather than at the back of the staple.
 */
function buildIcuBookletHtml(patient, opts) {
  const o = Object.assign({ logos: {} }, opts);
  const p = patient || {};
  return qaDoc(`ICU booklet — ${p.name || ''}`, icuCoverCss() + qaCss(),
    coverBody(p, o) + summaryBody(p) + admissionBody(p, o));
}

const Icu = { buildIcuHtml, buildIcuCoverHtml, fitIcuPages, icuFacts,
  icuCandidates, icuPicked, shortName, doseMark, icuRole,
  isProphylacticCotrimoxazole, cycleDayEn, dxLine, admissionDayEn, infusionText, fluidText,
  buildIcuAdmissionHtml, buildIcuDischargeHtml, buildIcuSummaryHtml, buildIcuBookletHtml,
  FIELDS, TUBES, BLOCKS, ID_FIELDS, emptyState, valueFor, blockLines };
if (typeof window !== 'undefined') window.Icu = Icu;
if (typeof module !== 'undefined') module.exports = Icu;

})();
