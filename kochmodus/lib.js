// Reine Funktionen des Kochmodus: Formatierung, Skalierung, Hervorhebung, Zeit.
// Keine Aggregation (L10): Einkaufsliste und Mengen kommen aus derived.*.

export const FRACTIONS = { 0.5: "½", 0.25: "¼", 0.75: "¾" };

export function fmtNum(x) {
  if (FRACTIONS[x]) return FRACTIONS[x];
  if (x > 1 && FRACTIONS[x % 1]) return `${Math.floor(x)}${FRACTIONS[x % 1]}`; // 1,5 → „1½“
  if (Number.isInteger(x)) return String(x);
  return String(Math.round(x * 100) / 100).replace(".", ",");
}

export function fmtRange(lo, hi) {
  return hi == null || hi === lo ? fmtNum(lo) : `${fmtNum(lo)}–${fmtNum(hi)}`;
}

export function fmtAmount(a) {
  if (a.plus?.length) return [{ ...a, plus: undefined }, ...a.plus].map(fmtAmount).join(" + "); // nicht umrechenbare Teilmengen (derived)
  if (a.value == null) return a.text || "";
  let s = fmtRange(a.value, a.max);
  if (a.unit && a.unit !== "Stück") s += ` ${a.unit}`;
  return (a.approx ? "~" : "") + s;
}

// Rundung nach Einheit, damit „1,3333 Eier“ nicht entsteht.
export function roundFor(x, unit, mode) {
  if (mode === "fixed") return x;
  if (unit === "Stück" || mode === "step") return Math.max(0.5, Math.round(x * 2) / 2);
  if (unit === "EL" || unit === "TL") return Math.round(x * 4) / 4;
  if (unit === "g" || unit === "ml") return x >= 100 ? Math.round(x / 5) * 5 : Math.round(x);
  return Math.round(x * 100) / 100;
}

export function scaleAmount(a, factor, ingredient) {
  if (a.value == null || factor === 1) return a;
  const mode = ingredient?.scale;
  if (mode === "note") return a;
  const out = { ...a, value: roundFor(a.value * factor, a.unit, mode) };
  if (a.max != null) out.max = roundFor(a.max * factor, a.unit, mode);
  if (a.plus) out.plus = a.plus.map((x) => scaleAmount(x, factor, ingredient));
  return out;
}

const LEAD = /^(~?)(\d*[½¼¾]|\d+(?:[,.]\d+)?)(\s?[–-]\s?(\d*[½¼¾]|\d+(?:[,.]\d+)?))?/;

function nthIndex(hay, needle, n) {
  let i = -1;
  for (let k = 0; k < n; k++) {
    i = hay.indexOf(needle, i + 1);
    if (i < 0) return -1;
  }
  return i;
}

// Ersetzt in step.text die Mengen-Spans (L11) durch skalierte Werte; nur spanForm=exact.
export function scaleStepText(text, step, factor, ingredientsById) {
  if (factor === 1) return text;
  const edits = [];
  for (const si of step.ingredients || []) {
    if ((si.spanForm || "exact") !== "exact" || si.amount.value == null) continue;
    const span = si.amount.text;
    const m = LEAD.exec(span);
    if (!m) continue;
    const idx = nthIndex(text, span, si.occurrence || 1);
    if (idx < 0) continue;
    const scaled = scaleAmount(si.amount, factor, ingredientsById[si.ref]);
    if (scaled === si.amount) continue;
    edits.push({ from: idx, to: idx + m[0].length, with: m[1] + fmtRange(scaled.value, scaled.max) });
  }
  edits.sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of edits) out = out.slice(0, e.from) + e.with + out.slice(e.to);
  return out;
}

// Markiert Zitat-Annotationen im Rohtext (vor dem Markdown-Rendern).
export function highlight(text, step) {
  const spans = [];
  for (const c of step.cues || []) spans.push([c, "cue"]);
  for (const l of step.limits || []) spans.push([l, "limit"]);
  if (step.why) spans.push([step.why, "why"]);
  if (step.rescue) spans.push([step.rescue, "rescue"]);
  spans.sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [q, cls] of spans) {
    const i = out.indexOf(q);
    if (i < 0) continue;
    out = out.slice(0, i) + `<mark class="${cls}">` + q + "</mark>" + out.slice(i + q.length);
  }
  return out;
}

// Einzelne Tilde ist in GFM Durchstreichung; die Quelle schreibt teils bare ~ (ältere Dateien).
export function escapeTilde(md) {
  return md.replace(/(^|[^\\])~(?!~)/g, "$1\\~");
}

export function isoSeconds(d) {
  if (!d) return null;
  const m = /^([+-]?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d);
  if (!m) return null;
  const s = (+m[2] || 0) * 86400 + (+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0);
  return m[1] === "-" ? -s : s;
}

export function timerChoices(range) {
  // Timer-Angebot: typical, sonst min und max getrennt (Koch entscheidet)
  const out = [];
  if (range.typical) out.push(isoSeconds(range.typical));
  else {
    if (range.min) out.push(isoSeconds(range.min));
    if (range.max && range.max !== range.min) out.push(isoSeconds(range.max));
  }
  return out;
}

export function fmtClock(secs) {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:` : "") + String(m).padStart(h ? 2 : 1, "0") + ":" + String(r).padStart(2, "0");
}

// ---- Zeitplan mit einstellbarer Essenszeit -------------------------------------
// Dauer eines Schritts in Sekunden (typical, sonst min, sonst max) — wie Check H (timing.py: _dur)
export function stepSeconds(step) {
  const d = step?.duration || {};
  return isoSeconds(d.typical) ?? isoSeconds(d.min) ?? isoSeconds(d.max) ?? 0;
}
// „19:00“ + Sekunden → „20:15“ (über Mitternacht hinweg)
export function shiftClock(hhmm, secs) {
  const [h, m] = hhmm.split(":").map(Number);
  const t = (((h * 60 + m + Math.round(secs / 60)) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
// 5400 → „1 h 30“, 1500 → „25 Min.“
export function fmtSpan(secs) {
  const m = Math.round(secs / 60);
  return m < 60 ? `${m} Min.` : `${Math.floor(m / 60)} h${m % 60 ? " " + String(m % 60).padStart(2, "0") : ""}`;
}
// Phasen-Label mit verschobener Uhrzeit: „17:30 Uhr (1,5h vorher)“ → „17:00 Uhr (1,5h vorher)“,
// „Gang 2 (+0:20)“ → „Gang 2 (+0:20) · 19:20 Uhr“. Ohne Essenszeit oder ohne Lage bleibt das Label.
export function phaseLabel(phase, serveTime) {
  if (!serveTime || phase.at == null) return phase.label;
  const clock = shiftClock(serveTime, isoSeconds(phase.at) || 0);
  return phase.clock ? phase.label.replace(/^\d{1,2}:\d{2}/, clock) : `${phase.label} · ${clock} Uhr`;
}
// Wann läuft was? Sekunden relativ zur Essenszeit, gerechnet wie Check H (timing.py: service_times):
// Einträge einer Uhrzeit-Phase folgen aufeinander; aufeinanderfolgende Schritte derselben Komponente laufen
// nacheinander; ein passiver Schritt (Schmoren, Kühlen) belegt die Hände nicht und schiebt nichts.
//   ctxById: Schritt-ID → { step, task }; serve: Gang-ID → Servierzeit in Sekunden
// Ergebnis: segs (Map Eintrag → [{ id, start, end, passive, timed }]) und pro Phase { timed, start, end, active }.
// Phasen ohne Uhrzeit (T-1, Vormittags) haben nur `active`, die Summe der aktiven Arbeit.
export function timeline(sch, ctxById, serve = {}) {
  const phases = Object.fromEntries(sch.phases.map((p) => [p.id, p]));
  const segs = new Map(), win = {}, cursor = {};
  for (const e of sch.entries) {
    const ph = phases[e.phase];
    if (!ph) continue;
    const phTimed = ph.at != null && ph.part === "service", timed = !!e.at || phTimed;
    let t0 = cursor[e.phase] ?? 0;
    if (e.at) t0 = (e.at.ref.startsWith("course:") ? serve[e.at.ref.split(":")[1]] || 0 : 0) + (isoSeconds(e.at.offset) || 0);
    else if (phTimed) t0 = Math.max(isoSeconds(ph.at) || 0, cursor[e.phase] ?? -Infinity);
    const w = (win[e.phase] ||= { timed: phTimed, start: phTimed ? isoSeconds(ph.at) || 0 : null, end: null, active: 0 });
    let free = t0, cur = t0, last = null;
    const out = [];
    for (const id of e.steps || []) {
      const c = ctxById[id];
      if (!c) continue;
      if (c.task.id !== last) { cur = free; last = c.task.id; }
      const d = stepSeconds(c.step), passive = c.step.attention === "passive" || !!c.step.parallel;
      out.push({ id, start: cur, end: cur + d, passive, timed });
      cur += d;
      if (!passive) { free = cur; w.active += d; }
    }
    segs.set(e, out);
    if (!e.at) { cursor[e.phase] = free; if (phTimed) w.end = Math.max(w.end ?? free, free); }
  }
  return { segs, win };
}

// Export der allgemeinen Notiz als Markdown-Block zum Einfügen unter ## Learnings.
export function noteMarkdown(recipeId, text, date) {
  return [`### Notizen aus dem Kochmodus (${date})`, "", `<!-- ${recipeId} -->`, "", text.trim(), ""].join("\n");
}

// Volltext mit der Kurzansicht als fettem Präfix (keine Wiederholung, nichts fehlt).
export function textWithAction(text, step) {
  if (step.actionDerived) return text;
  const a = step.action.trim();
  return text.startsWith(a) ? `<strong class="action-span">${a}</strong>` + text.slice(a.length) : text;
}

// Rest des Schrittes nach der Kurzansicht (damit Details den ersten Satz nicht wiederholen).
export function remainderAfterAction(text, step) {
  if (step.actionDerived) return text;
  const a = step.action.trim();
  return text.startsWith(a) ? text.slice(a.length).trim() : text;
}

// Wie viele Handgriffe stehen nach der Kurzansicht noch im Schritt? Sätze des Rests, ohne den kursiven Schluss
// (Warum/Rettung) — damit die Übersicht nicht suggeriert, der erste Satz sei schon alles.
export function moreCount(step) {
  const rest = remainderAfterAction(step.text || "", step).replace(/\*(?!\*)[^*]+\*\s*$/, "").trim();
  if (!rest) return 0;
  return rest.split(/(?<=[.!?:])\s+(?=[A-ZÄÖÜ0-9*½¼¾])|\n+/).filter((x) => x.replace(/[*_\s—-]/g, "").length > 12).length;
}

// Gespeicherten Zustand auf die aktuelle Form bringen (alte Fassungen, kaputte Werte).
export function normalizeState(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const factor = Number(s.factor);
  return { done: obj(s.done), note: typeof s.note === "string" ? s.note : "", shop: obj(s.shop), factor: factor > 0 ? factor : 1,
           order: s.order === "gang" ? "gang" : "ablauf", variant: obj(s.variant),
           serve: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.serve) ? s.serve : null }; // eigene Essenszeit; null = die des Rezepts
}

// ---- Timer, rezeptübergreifend (localStorage „km:timers“) ----------------------
// Ein Timer: { id, label, end, paused, left, recipe: Rezept-ID|null, recipeTitle, step, stepText }.
export function normalizeTimers(raw) {
  return (Array.isArray(raw) ? raw : []).filter((t) => t && typeof t === "object" && typeof t.end === "number" && t.id != null);
}
// Titel als Klartext (Kopfzeile, Rezeptliste, Dock): Zirka-Tilde der Quelle (`\~`) ohne Backslash
export function plainTitle(title) {
  return String(title || "").replace(/\\~/g, "~");
}
// Schnellsuche der Rezeptliste: ohne Groß-/Kleinschreibung und Akzente („bo luc lac“ findet „Bò lúc lắc“)
export function foldText(s) {
  return String(s || "").toLowerCase().replace(/ß/g, "ss").replace(/đ/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
// Alle Begriffe der Eingabe müssen in Titel, Ordner oder Zutaten (`search` aus rezepte.json) vorkommen
export function matchesQuery(entry, query) {
  const terms = foldText(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = foldText(`${plainTitle(entry.title)} ${entry.group || ""} ${entry.search || ""}`);
  return terms.every((t) => hay.includes(t));
}
// Kurzname fürs Dock: „Bò lúc lắc — vietnamesisches …“ → „Bò lúc lắc“. Die Schluss-Klammer fällt weg, wenn sie die
// Ausbeute nennt („(4 Portionen)“); eine Fassung bleibt unterscheidbar: „Bouillabaisse … (Schwangerschafts-Version)“.
export function shortTitle(title) {
  const t = plainTitle(title).replace(/^🚧\s*/, "");
  const head = t.split(/\s[—–]\s/)[0].replace(/\s*\([^)]*\)\s*$/, "").trim();
  const paren = /\(([^)]*)\)\s*$/.exec(t)?.[1].split(",")[0].trim();
  return paren && !/^\d/.test(paren) ? `${head} (${paren})` : head;
}
// Zweite Zeile im Dock: Herkunftsrezept nur, wenn der Timer aus einem anderen Rezept stammt
export function timerOrigin(t, currentId) {
  const foreign = t.recipe && t.recipe !== currentId;
  return { foreign: !!foreign, text: [foreign ? t.recipeTitle || t.recipe : "", t.stepText || ""].filter(Boolean).join(" · ") };
}
// „Neu kochen“: Haken und Einkaufs-Haken weg; Notiz, Faktor, Reihenfolge und Varianten-Wahl bleiben
// (die Timer des Rezepts löscht die Seite im gemeinsamen Timer-Speicher).
export function resetState(state) {
  return { ...state, done: {}, shop: {} };
}

// ---- Varianten (AP6): Auswahl pro Dimension, Filter, Inline-Alternativen ----
// Auswahl: { mehl: "dinkel", weg: "kombi" }; fehlende Dimensionen fallen auf den Default.
export function selection(recipe, chosen = {}) {
  return Object.fromEntries((recipe.variants || []).map((d) => [d.id, d.choices.some((c) => c.id === chosen[d.id]) ? chosen[d.id] : d.default]));
}
export const selectionKey = (sel) => Object.keys(sel).sort().map((k) => `${k}=${sel[k]}`).join(",");
// only: ["weg=einfrieren", "weg=kombi"] — innerhalb einer Dimension oder, über Dimensionen und.
export function isActive(only, sel) {
  if (!only?.length) return true;
  const byDim = {};
  for (const ref of only) { const [d, c] = ref.split("="); (byDim[d] ||= new Set()).add(c); }
  return Object.entries(byDim).every(([d, cs]) => cs.has(sel[d]));
}
// Text und wirksame Dosierungen eines Schritts bei dieser Wahl. Klammer hinter einer Menge: Menge tauschen
// („80 g Wasser (Dinkel: 40 g)“ → „40 g Wasser“), sonst nur die passende Alternative zeigen, die anderen ausblenden.
// Was eine reine Menge ist, hat der Parser entschieden (`opt.qty`, `alt.baseQty`) — keine zweite Einheitenliste hier.
export function variantText(text, step, sel) {
  const keys = new Set(Object.entries(sel).map(([k, v]) => `${k}=${v}`));
  let out = text;
  for (const alt of step.alts || []) {
    const idx = out.indexOf(alt.text);
    if (idx < 0) continue;
    const opt = alt.options.find((o) => keys.has(o.when));
    let from = idx, to = idx + alt.text.length, repl;
    const baseAt = alt.base ? idx - 1 - alt.base.length : -1;
    if (alt.base && baseAt >= 0 && out.slice(baseAt, idx - 1) === alt.base) {
      from = baseAt;
      if (!opt) repl = alt.base;
      else {
        repl = `<mark class="variant">${opt.qty && alt.baseQty ? opt.text + alt.base.slice(alt.baseQty.length) : opt.text}</mark>`;
      }
    } else {
      if (out[from - 1] === " ") from -= 1;
      const seg = opt && alt.text.slice(1, -1).split(/, (?=[^,:]+: )/).find((x) => x.endsWith(": " + opt.text));
      repl = opt ? ` <mark class="variant">(${seg || opt.text})</mark>` : "";
    }
    out = out.slice(0, from) + repl + out.slice(to);
  }
  const ingredients = (step.ingredients || []).flatMap((si) => {
    const k = Object.keys(si.byVariant || {}).find((x) => keys.has(x));
    return k ? si.byVariant[k].map((d) => ({ ...d, occurrence: undefined })) : [si];
  });
  return { text: out, ingredients };
}
