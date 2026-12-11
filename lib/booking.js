'use strict';
/* ══════════════════════════════════════════════════════════════════
 * BOOKING PROCEDURES AND BIOPSY LABS IN THE HIS — WHAT IS BOOKED
 *
 * Dr Boulos, 24 November 2026 (his HIS recording "Procedures" and the names
 * he sent): procedures are found by their name in the HIS's own search —
 * never by favourites — and biopsy labs are ordered from the lab window,
 * like a blood culture, with their request forms answered the way he
 * answered them. "never book عينة النخاع"; "never FLT3-TKD".
 *
 * Nothing here touches the HIS; main.js (his:book) and his-order.js do.
 * ══════════════════════════════════════════════════════════════════ */
(function () {

/* the procedures, as the HIS writes them, and a word its search finds them by */
const PROCEDURES = [
  { key: 'bmUni', label: 'BM aspirate — one side', his: 'أخذ عينه من نخاع العظم ـ جانب واحد / أطفال', search: 'نخاع' },
  { key: 'bmBi', label: 'BM aspirate — both sides', his: 'أخذ عينه من نخاع العظم ـ جانبين / أطفال', search: 'نخاع' },
  { key: 'ith', label: 'Intrathecal (حقنة الظهر)', his: 'حقنة الظهر', search: 'الظهر' },
  { key: 'ecg', label: 'ECG', his: 'رسم قلب', search: 'رسم قلب' },
  { key: 'echo', label: 'Echo', his: 'موجات صوتيه علي القلب', search: 'موجات' },
];
/* never booked, whatever is asked */
const NEVER = ['عينة النخاع'];

/* the biopsy labs: the HIS's test name and the sample the form is answered for */
const LABS = [
  { key: 'bma', label: 'BMA', his: 'BONE MARROW ASPIRATION', sample: 'marrow' },
  { key: 'bmb', label: 'BMB', his: 'BONE MARROW TREPHINE BIOPSY', sample: 'marrow' },
  { key: 'ipt', label: 'Immunophenotyping (marrow)', his: 'Immunophenotyping', sample: 'marrow' },
  { key: 'mol', label: 'Molecular', his: 'Acute Leukemia fusiongene transcripts', sample: 'marrow' },
  { key: 'cyto', label: 'Cyto (karyotyping)', his: 'karyotyping', sample: 'marrow' },
  { key: 'mrd', label: 'MRD (flow)', his: 'MRD(flow)', sample: 'marrow' },
  { key: 'flt3', label: 'FLT3-ITD', his: 'FLT3-ITD mutation detection', sample: 'marrow' },
  { key: 'csf', label: 'CSF examination', his: 'CSF Examinition', sample: 'csf' },
  { key: 'csfIpt', label: 'Immunophenotyping (CSF)', his: 'Immunophenotyping', sample: 'csf' },
];
/* 25 November 2026, Dr Boulos: "make "book" accessible from handover screen in imaging section, all the learnt bookings:
   imaging, procedures, etc" — the exams of his recording "Procedures" (CT Chest, X-Ray Chest 1 View, US Abdomen and
   Pelvis), each by its HIS name and a word its search finds it by */
const IMAGING = [
  { key: 'ctChest', label: 'CT chest', his: 'CT Chest', search: 'CT Chest' },
  { key: 'cxr', label: 'Chest X-ray', his: 'X-Ray Chest 1 View', search: 'X-Ray Chest' },
  { key: 'usAbd', label: 'US abdomen and pelvis', his: 'US Abdomen and Pelvis', search: 'US Abdomen' },
];
const IMAGING_INDICATIONS = ['Emergency', 'Follow up', 'New', 'Under active treatment'];
/* "also you can book routine pre MTX labs … enter 0 in weight and height" */
const PRE_MTX = ['CBC with automated Differential', 'AST', 'ALT', 'Bilirubin - direct', 'Bilirubin - total', 'UREA', 'Creatinine, serum', 'e.GFR'];

/* the same letters whatever way they are written: ه/ة, ي/ى, أ/إ/آ/ا, the
   tatweel ـ (the HIS writes a "-" there), marks, spaces and slashes */
function norm(t) {
  return String(t || '')
    .replace(/[ً-ْٰ]/g, '')
    .replace(/[ـ\-–—\/\\()\s.,:]/g, '')
    .replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[أإآ]/g, 'ا')
    .toLowerCase();
}
const forbidden = (t) => NEVER.some((n) => norm(t).indexOf(norm(n)) >= 0);
function sameProcedure(a, b) { return !!norm(a) && norm(a) === norm(b) && !forbidden(a) && !forbidden(b); }

/* the request form's answers: what the app knows, editable before booking */
function indicationFor(p) {
  return /induc/i.test(String((p && (p.cycleName || p.phase)) || '')) ? 'post induction' : 'post chemo';
}
function answersFor(p) {
  return { diagnosis: String((p && p.diagnosis) || '').trim(), newCase: false, indication: indicationFor(p), phase: String((p && p.cycleName) || '').trim() };
}

/* what the HIS is asked for, from what is ticked: the procedures in one
   go, the marrow labs, the CSF labs, the pre-MTX labs — each a separate
   order, so every request form has one sample */
function plan(pick) {
  const k = new Set((pick && pick.keys) || []);
  const procs = PROCEDURES.filter((x) => k.has(x.key));
  const labs = (s) => LABS.filter((x) => k.has(x.key) && x.sample === s).map((x) => x.his);
  const out = { procedures: procs.map((x) => x.his), imaging: IMAGING.filter((x) => k.has(x.key)).map((x) => ({ name: x.his, search: x.search })), orders: [] };
  const marrow = labs('marrow');
  const csf = Array.from(new Set(labs('csf')));
  if (marrow.length) out.orders.push({ what: 'marrow labs', tests: marrow, sample: 'marrow' });
  if (csf.length) out.orders.push({ what: 'CSF labs', tests: csf, sample: 'csf' });
  if (k.has('premtx')) out.orders.push({ what: 'pre-MTX labs', tests: PRE_MTX.slice(), sample: '' });
  return out;
}
/* the procedures list (Google form) columns the booking fills */
function listProcs(pick) {
  const k = new Set((pick && pick.keys) || []);
  const out = [];
  if (k.has('bmUni') || k.has('bmBi') || k.has('bma')) out.push('BMA');
  if (k.has('bmb')) out.push('BMB');
  if (k.has('csf') || k.has('csfIpt')) out.push('CSF');
  if (k.has('ith')) out.push('ITH');
  return out;
}

const Booking = { IMAGING, IMAGING_INDICATIONS, PROCEDURES, LABS, PRE_MTX, NEVER, norm, forbidden, sameProcedure, indicationFor, answersFor, plan, listProcs };
if (typeof window !== 'undefined') window.Booking = Booking;
if (typeof module !== 'undefined') module.exports = Booking;

})();
