export const EXAMS = { midterm: 'Midterm', final: 'Final' };
export const TOPICS = [
  { id: 'signals', exam: 'midterm', name: 'Signals & systems', short: 'Signals & systems', number: '01', weeks: 'WEEKS 01–02', color: 'green', icon: 'wave', description: 'From signals to the systems that shape them.' },
  { id: 'quality', exam: 'midterm', name: 'Image quality', short: 'Image quality', number: '02', weeks: 'WEEK 03', color: 'purple', icon: 'focus', description: 'Resolution, contrast, noise, and what you see.' },
  { id: 'xray', exam: 'midterm', name: 'X-ray & CT', short: 'X-ray & CT', number: '03', weeks: 'WEEKS 04–06', color: 'orange', icon: 'scan', description: 'X-ray production, detection, and reconstruction.' },
  { id: 'nuclear', exam: 'midterm', name: 'Nuclear medicine', short: 'Nuclear medicine', number: '04', weeks: 'WEEK 07', color: 'blue', icon: 'atom', description: 'Radioactivity, gamma cameras, SPECT, and PET.' },
  { id: 'nuclear-final', exam: 'final', name: 'Nuclear medicine', short: 'Nuclear medicine', number: '01', weeks: 'WEEK 09', color: 'blue', icon: 'atom', description: 'SPECT corrections, PET coincidence, and time of flight.' },
  { id: 'ultrasound', exam: 'final', name: 'Ultrasound', short: 'Ultrasound', number: '02', weeks: 'WEEKS 10–11', color: 'green', icon: 'wave', description: 'Acoustic waves, transducers, image formation, and Doppler.' },
  { id: 'mri', exam: 'final', name: 'MRI', short: 'MRI', number: '03', weeks: 'MRI 1–3 & WALKTHROUGH', color: 'purple', icon: 'scan', description: 'Spin physics, spatial encoding, pulse sequences, and contrast.' }
];
export const TYPES = {
  definition: 'Match a definition',
  term: 'Recall the term',
  order: 'Order the steps',
  choice: 'Concept check',
  formula: 'Recall the formula',
  calculation: 'Work a calculation',
};
export const EXAM_TYPES = {
  midterm: ['definition', 'term', 'order', 'choice'],
  final: ['choice', 'order', 'formula', 'calculation'],
};
export const STORAGE_KEY = 'lumen-progress-v1';
export const SESSION_KEY = 'lumen-session-v1';
export const SETTINGS_KEY = 'lumen-settings-v1';
export const normalize = value => String(value).normalize('NFKC').replace(/\s+/gu, ' ').trim();
export const normalizeTerm = value => normalize(value).toLocaleLowerCase('en').replace(/[‐‑–−]/gu, '-').replace(/[.。]$/u, '').trim();

export function sourceExam(file) {
  const week = /^Week(\d+)[_.]/u.exec(file);
  return week ? (Number(week[1]) >= 9 ? 'final' : 'midterm') : null;
}

const greekNames = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'Δ', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω' };
const greekAlternatives = Object.keys(greekNames).join('|');
const greekPattern = new RegExp(`(?<![a-z])(${greekAlternatives})(?![a-z])`, 'giu');
const greekBeforeUppercase = new RegExp(`(?<![A-Za-z])(${greekAlternatives})(?=[A-Z])`, 'gu');

export function normalizeFormula(value) {
  // Preserve powers and grouping so notation cleanup cannot change the calculation.
  return String(value)
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu, power => `^(${power.normalize('NFKC')})`)
    .normalize('NFKC')
    .replace(greekBeforeUppercase, name => greekNames[name])
    .replace(greekPattern, name => greekNames[name.toLowerCase()])
    .replace(/[‐‑–−]/gu, '-')
    .replace(/[×·⋅∙]/gu, '*')
    .replace(/[∕⁄÷]/gu, '/')
    .replace(/[′’]/gu, "'")
    .replace(/√(?=\s*\()/gu, 'sqrt')
    .replace(/_\{([a-z\d]+)\}/giu, '$1')
    .replace(/[\s_]+/gu, '')
    .replace(/\^\(([+-]?\d+)\)/gu, '^$1');
}

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}
export function selectQuestions(bank, { topics, types = Object.keys(TYPES), count = 20, missed = null, exam = false }, random = Math.random) {
  const eligible = bank.filter(q => topics.includes(q.topic) && types.includes(q.type) && (!missed || missed.includes(q.id)));
  const groups = shuffle(topics, random).map(topic => shuffle(eligible.filter(q => q.topic === topic), random));
  const selected = [], seen = new Set();
  const limit = count === 'all' ? eligible.length : Number(count);
  while (selected.length < limit && groups.some(g => g.length)) {
    for (const group of groups) {
      let question;
      while (group.length && !question) {
        const next = group.shift();
        if (!exam || !seen.has(next.conceptId || next.id)) question = next;
      }
      if (question && selected.length < limit) { selected.push(question); seen.add(question.conceptId || question.id); }
    }
  }
  return shuffle(selected, random);
}
export function grade(question, response) {
  if (response == null) return false;
  if (question.type === 'order') return Array.isArray(response) && response.length === question.answer.length && response.every((step, i) => step === question.answer[i]);
  if (question.type === 'term') return [question.answer, ...(question.aliases || [])].some(answer => normalizeTerm(answer) === normalizeTerm(response));
  if (question.type === 'formula') {
    if (typeof response !== 'string') return false;
    const entered = normalizeFormula(response);
    return [question.answer, ...(question.aliases || [])].some(answer => normalizeFormula(answer) === entered);
  }
  if (question.type === 'calculation') {
    if (typeof response !== 'string' && typeof response !== 'number') return false;
    const entered = normalize(response).replaceAll('−', '-').replace(',', '.');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu.test(entered)) return false;
    const value = Number(entered);
    const roundingError = Number.EPSILON * Math.max(Math.abs(question.value), Math.abs(value));
    return Number.isFinite(value) && Math.abs(value - question.value) <= question.tolerance + roundingError;
  }
  return response === question.answer;
}
export function loadJSON(storage, key, fallback) {
  try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
export function emptyProgress() { return { version: 1, questions: {}, sessions: [], days: [] }; }
export function recordSession(progress, session, bank, now = new Date()) {
  // Session IDs make completion idempotent across refreshes and timer events.
  if (progress.sessions.some(s => s.id === session.id)) return progress;
  const next = structuredClone(progress), byId = new Map(bank.map(q => [q.id, q]));
  let correct = 0;
  for (const id of session.ids) {
    const q = byId.get(id), response = session.responses[id];
    if (!q) continue;
    const right = grade(q, response);
    if (right) correct++;
    const previous = next.questions[id] || { attempts: 0, correct: 0 };
    next.questions[id] = { attempts: previous.attempts + 1, correct: previous.correct + Number(right), lastCorrect: right, lastSeen: now.toISOString() };
  }
  const date = localDate(now);
  if (!next.days.includes(date)) next.days.push(date);
  next.sessions.unshift({ id: session.id, mode: session.mode, total: session.ids.length, correct, topics: session.topics, date: now.toISOString() });
  next.sessions = next.sessions.slice(0, 100);
  return next;
}
export function localDate(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
export function streak(days, now = new Date()) {
  const dates = new Set(days), cursor = new Date(now); let total = 0;
  if (!dates.has(localDate(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (dates.has(localDate(cursor))) { total++; cursor.setDate(cursor.getDate() - 1); }
  return total;
}
export function summarize(progress) {
  const values = Object.values(progress.questions), attempts = values.reduce((n, q) => n + q.attempts, 0), correct = values.reduce((n, q) => n + q.correct, 0);
  return { studied: values.length, attempts, accuracy: attempts ? Math.round(correct / attempts * 100) : null, missed: values.filter(q => !q.lastCorrect).length, streak: streak(progress.days) };
}
