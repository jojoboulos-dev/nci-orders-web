'use strict';
/* ══════════════════════════════════════════════════════════════════
 * ONLY WHAT CHANGED — THE WARD'S COPY SENT AS A PATCH
 *
 * 11 December 2026, Dr Boulos, on the server's bandwidth ("bigger change"): every computer and phone downloaded the
 * ward's WHOLE copy (75–300 KB) each time it changed. Now the main PC, when it writes the copy, also writes what
 * changed since its last copy (a patch, sealed with the ward's key like everything else). A device that already holds
 * that last copy downloads only the patch, applies it, and checks the result against the patch's fingerprint; anything
 * that does not line up (a patch missing, a fingerprint that differs) and it downloads the whole copy as before.
 *
 * A patch is a list of steps: ['s', path, value] sets a value, ['d', path] removes a key. Objects are compared key by
 * key; arrays of the same length index by index; anything else that differs is set whole. Used by supabase.js on a
 * computer and by the phone (www/lib/wardpatch.js).
 * ══════════════════════════════════════════════════════════════════ */
(function () {   /* the phone loads every script in one scope: these names stay in here */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const json = (v) => JSON.stringify(v);
/* the same object as JSON would carry it: undefined dropped, key order kept */
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function walk(a, b, path, out) {
  if (isObj(a) && isObj(b)) {
    Object.keys(a).forEach((k) => { if (!(k in b)) out.push(['d', path.concat(k)]); });
    Object.keys(b).forEach((k) => { if (!(k in a)) out.push(['s', path.concat(k), b[k]]); else walk(a[k], b[k], path.concat(k), out); });
    return;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let i = 0; i < a.length; i++) walk(a[i], b[i], path.concat(i), out);
    return;
  }
  if (json(a) !== json(b)) out.push(['s', path, b]);
}
/* the steps that turn `a` into `b` */
function diff(a, b) {
  const out = [];
  walk(plain(a), plain(b), [], out);
  return out;
}
/* `a` with the steps applied (a new object; `a` is not touched) */
function apply(a, ops) {
  let root = plain(a);
  (ops || []).forEach((op) => {
    const p = op[1] || [];
    if (!p.length) { if (op[0] === 's') root = plain(op[2]); return; }
    let o = root;
    for (let i = 0; i < p.length - 1; i++) {
      if (o[p[i]] === null || typeof o[p[i]] !== 'object') o[p[i]] = typeof p[i + 1] === 'number' ? [] : {};
      o = o[p[i]];
    }
    const k = p[p.length - 1];
    if (op[0] === 'd') { if (Array.isArray(o)) o.splice(k, 1); else delete o[k]; } else o[k] = plain(op[2]);
  });
  return root;
}
/* a fingerprint of the data, the same on a computer and a phone (keys sorted; cyrb53 over the JSON) */
function norm(v) {
  if (Array.isArray(v)) return v.map(norm);
  if (isObj(v)) return Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined) o[k] = norm(v[k]); return o; }, {});
  return v;
}
function hash(data) {
  const s = JSON.stringify(norm(plain(data) || {}));
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${s.length}.${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}
/* the patch from the copy last written to the new one: { ops, h } */
function make(before, after) { return { ops: diff(before, after), h: hash(after) }; }
/* from the copy held at version `have` to version `want`, through the patches ({ version, base, patch }); null when
   the chain is broken or the result is not the copy the main PC wrote */
function follow(kept, have, want, deltas) {
  let cur = String(have);
  let data = kept;
  const by = new Map((deltas || []).map((d) => [String(d.base), d]));
  for (let n = 0; n < 500 && cur !== String(want); n++) {
    const d = by.get(cur);
    if (!d || !d.patch || !Array.isArray(d.patch.ops)) return null;
    data = apply(data, d.patch.ops);
    if (hash(data) !== d.patch.h) return null;
    cur = String(d.version);
  }
  return cur === String(want) ? data : null;
}

const WardPatch = { diff, apply, hash, make, follow };
if (typeof module !== 'undefined') module.exports = WardPatch;
if (typeof window !== 'undefined') window.WardPatch = WardPatch;
})();
