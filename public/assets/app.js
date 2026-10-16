import { TOPICS, TYPES, STORAGE_KEY, SESSION_KEY, SETTINGS_KEY, shuffle, selectQuestions, grade, loadJSON, emptyProgress, recordSession, summarize } from './core.js';
import { AccountSync } from './account.js';
import { sourceCard } from './slides.js';

const $ = selector => document.querySelector(selector);
// PDF Symbol fonts encode these visible slide symbols in the private-use area.
// Keep raw evidence intact in the bank; decode only when displaying its text.
const slideSymbols = { '\uf0e8': '→', '\uf0e0': '→', '\uf071': 'θ', '\uf072': 'ρ', '\uf0d7': '×', '\uf0ad': '↑', '\uf0af': '↓', '\uf0b5': '∝', '\uf074': 'τ', '\uf067': 'γ' };
const escape = value => String(value ?? '').replace(/[\uf0e8\uf0e0\uf071\uf072\uf0d7\uf0ad\uf0af\uf0b5\uf074\uf067]/g, c => slideSymbols[c]).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icons = {
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4z"/><path d="M20 4h-4a3 3 0 0 0-3 3v14a4 4 0 0 1 4-3h3z"/>',
  exam: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  chart: '<path d="M4 3v17h17M8 15v-4M13 15V7M18 15V4"/>',
  library: '<path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l4-1 4 15-4 1z"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  wave: '<path d="M2 12h4l3-8 5 16 3-8h5"/>',
  focus: '<path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5"/><circle cx="12" cy="12" r="4"/>',
  scan: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4v16"/><circle cx="12" cy="12" r="3"/>',
  atom: '<ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/><circle cx="12" cy="12" r="1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  repeat: '<path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5M4 14a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01"/>',
  link: '<path d="M14 3h7v7m0-7L10 14"/><path d="M10 4H4v16h16v-6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  shield: '<path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z"/><path d="m8 12 3 3 5-6"/>',
  sparkle: '<path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/>',
  flame: '<path d="M13 2c2 7-3 6-1 11 1-3 4-3 4-6 8 10 1 15-4 15S1 16 5 10c0 4 2 3 3 1 1-3 1-6 5-9z"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  save: '<path d="M5 3h12l4 4v14H3V3zM7 3v6h10V3M7 21v-8h10v8"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>'
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.book}</svg>`;
const topicFor = id => TOPICS.find(t => t.id === id);
const sourceTitle = file => {
  const week = file.match(/^Week(\d+)/)?.[1];
  const lectures = [['Introduction', 'Introduction'], ['Week01_2', 'Signals & systems I'], ['SignalsSystems2', 'Signals & systems II'], ['ImageQuality', 'Image quality'], ['XrayCT1', 'X-ray & CT I'], ['XrayCT2', 'X-ray & CT II'], ['XrayCT3', 'X-ray & CT III'], ['NuclearMedicine1', 'Nuclear medicine I'], ['NuclearMedicine2', 'Nuclear medicine II']];
  const name = lectures.find(([fragment]) => file.includes(fragment))?.[1];
  return name ? `Week ${week} · ${name}` : file.replace(/_\d{6}_\d{6}\.pdf$/, '').replaceAll('_', ' ');
};
const sourceHref = source => `/lecture_note/${encodeURIComponent(source.file)}#page=${source.page}`;
const topicBadge = id => `<span class="topic-tag ${topicFor(id).color}">${escape(topicFor(id).short)}</span>`;
let bank = [], sources = [], byId = new Map(), route = 'study', progress = emptyProgress(), session = null, finished = null, timer = null, reviewOnlyMissed = false;
let settings = { topics: TOPICS.map(t => t.id), types: Object.keys(TYPES), count: '20', examCount: '20', duration: '30' };
let storageAvailable = true;
let accountBusy = false;
let creatingAccount = false;
const account = new AccountSync({
  storage: { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value), removeItem: key => localStorage.removeItem(key) },
  tabStorage: { getItem: key => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value), removeItem: key => sessionStorage.removeItem(key) },
  onChange: updateAccountStatus,
  onRestore: snapshot => { if (creatingAccount) return; applySnapshot(snapshot); if (bank.length) { if (route === 'session' || route === 'results') route = 'study'; render(); } }
});
const snapshot = () => ({ progress, session, settings });

function persist(key, value) {
  if (account.connected) { account.save(snapshot()); return; }
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); }
  catch { storageAvailable = false; toast('Browser storage is unavailable. Keep this tab open to retain this session.'); }
}
function saveSession() { persist(SESSION_KEY, session); }
function saveSettings() { persist(SETTINGS_KEY, settings); }
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); setTimeout(() => $('#toast').classList.remove('visible'), 4500); }
function modal(title, body, buttons = '<button class="btn primary" data-action="close-dialog">Got it</button>') {
  if ($('#dialog').open) $('#dialog').close();
  $('#dialog').innerHTML = `<button class="dialog-close icon-button" data-action="close-dialog" aria-label="Close dialog">${icon('close')}</button><h2 id="dialog-title">${title}</h2><div class="dialog-body">${body}</div><div class="dialog-actions">${buttons}</div>`;
  $('#dialog').showModal();
}
function applySnapshot(saved) {
  progress = emptyProgress(); session = null; finished = null;
  if (saved?.progress?.version === 1 && saved.progress.questions && Array.isArray(saved.progress.sessions) && Array.isArray(saved.progress.days)) progress = saved.progress;
  const preferences = saved?.settings;
  if (preferences) { settings = { ...settings, ...preferences }; settings.topics = Array.isArray(settings.topics) ? settings.topics.filter(id => topicFor(id)) : TOPICS.map(t => t.id); settings.types = Array.isArray(settings.types) ? settings.types.filter(id => TYPES[id]) : Object.keys(TYPES); }
  const savedSession = saved?.session;
  if (savedSession && ['practice', 'exam'].includes(savedSession.mode) && savedSession.ids?.length && savedSession.ids.every(id => byId.has(id)) && savedSession.responses && savedSession.checked && savedSession.orders && savedSession.options && savedSession.position >= 0 && savedSession.position < savedSession.ids.length) session = savedSession;
}
function loadGuest() {
  try { applySnapshot({ progress: loadJSON(localStorage, STORAGE_KEY, emptyProgress()), session: loadJSON(localStorage, SESSION_KEY, null), settings: loadJSON(localStorage, SETTINGS_KEY, null) }); }
  catch { storageAvailable = false; applySnapshot(null); }
}
function accountLabel() {
  if (!account.connected) return 'Save with a code';
  return ({ saving: 'Saving…', checking: 'Checking progress…', saved: 'Progress saved', offline: 'Saved on this device', conflict: 'Choose progress copy', 'auth-error': 'Code needs attention' })[account.status] || 'Your access code';
}
function updateAccountStatus() {
  document.querySelectorAll('[data-account-label]').forEach(el => { el.textContent = accountLabel(); });
  document.querySelectorAll('[data-action="account"]').forEach(el => { el.classList.toggle('account-attention', ['offline', 'conflict', 'auth-error'].includes(account.status)); });
  const status = $('#account-sync-status'); if (status) status.textContent = accountExplanation();
}
function accountExplanation() {
  if (!account.connected) return 'Your progress is saved in this browser. Get a free access code to continue on another device. No email or personal information needed.';
  if (account.status === 'conflict') return 'Another device saved a different copy. Both copies are kept until you choose which one to use.';
  if (account.status === 'offline') return 'Your latest progress is saved on this device. Reconnect and retry to save it to your code.';
  if (account.status === 'auth-error') return 'This code could not be verified. Your progress is still on this device; export a backup before trying again.';
  return account.cacheFailed ? 'Keep your code somewhere safe. This browser cannot remember it; progress is being saved to your code.' : 'Your progress, unfinished session, and study preferences save automatically to your access code.';
}
function showAccount() {
  if (account.connected) {
    modal('Your study access code', `<p>Use this code on any device to return to your progress. Keep it somewhere safe: anyone with it can open this study account, and a lost code cannot be recovered.</p><label class="field-label" for="saved-access-code">Your access code</label><input id="saved-access-code" class="access-code saved-code" value="${escape(account.code)}" readonly spellcheck="false"><p id="account-sync-status" class="account-description" role="status">${escape(accountExplanation())}</p>`, `<button class="btn secondary" data-action="copy-code">Copy code ${icon('link')}</button>${account.conflict ? '<button class="btn primary" data-action="resolve-account">Choose progress copy</button>' : '<button class="btn secondary" data-action="sync-account">Save now</button><button class="text-button" data-action="sign-out">Save & sign out</button>'}`);
  } else {
    modal('Your progress, with just a code.', `<p>No email, name, or password. Get an access code once, then enter it on any device to continue studying.</p>${account.available === false ? '<p class="notice">Code saving is not connected on this site yet. You can keep studying with browser saves and export a backup.</p>' : ''}<div class="account-create"><strong>First time here?</strong><p>Create a code and save your current progress and unfinished session with it.</p><button class="btn primary" data-action="create-account">Get my access code ${icon('arrow')}</button></div><form id="login-form"><label class="field-label" for="access-code">Already have a code?</label><input id="access-code" class="access-code" name="code" type="text" placeholder="Paste your access code" autocomplete="off" autocapitalize="characters" spellcheck="false" required maxlength="120"><p class="input-hint">Your current browser progress stays here when you open another account.</p><button class="btn secondary" type="submit">Open my progress ${icon('arrow')}</button></form><p id="account-error" class="account-error" role="alert"></p>`, '<button class="text-button" data-action="close-dialog">Keep studying on this device</button>');
  }
}
async function connectAccount(action) {
  if (accountBusy) return;
  const code = $('#access-code')?.value.trim();
  if (action === 'login' && !code) return;
  accountBusy = true;
  creatingAccount = action === 'create';
  const buttons = [...$('#dialog').querySelectorAll('button')]; buttons.forEach(button => { button.disabled = true; });
  const error = $('#account-error'); if (error) error.textContent = action === 'create' ? 'Creating your code…' : 'Opening your progress…';
  try {
    if (session && route === 'session') collectResponse();
    await account.connect(action, code, snapshot());
    // A running exam may finish while the create request is in flight. Keep
    // the latest local state rather than restoring the earlier request copy.
    if (creatingAccount) { account.save(snapshot()); render(); }
    if (session?.mode === 'exam' && session.deadline <= Date.now()) completeSession(true);
    showAccount();
    toast(action === 'create' ? 'Your code is ready. Copy it and keep it safe.' : 'Your saved progress is ready.');
  } catch (err) { if (error?.isConnected) error.textContent = err.message; }
  finally { accountBusy = false; creatingAccount = false; buttons.forEach(button => { button.disabled = false; }); }
}
function showConflict() {
  const remote = account.conflict; if (!remote) { showAccount(); return; }
  const localStats = summarize(progress), remoteStats = summarize(remote.snapshot.progress);
  modal('Choose your progress copy', `<p>Another device saved while this device was studying. Choose the copy to continue with. This choice replaces the other copy.</p><div class="account-copies"><p><strong>This device</strong><span>${localStats.studied} questions practiced · ${progress.sessions.length} completed sessions${session ? ' · unfinished session' : ''}</span></p><p><strong>Saved to your code</strong><span>${remoteStats.studied} questions practiced · ${remote.snapshot.progress.sessions.length} completed sessions${remote.snapshot.session ? ' · unfinished session' : ''}</span></p></div><button class="text-button" data-action="export-progress">Export this device’s progress first ${icon('download')}</button>`, '<button class="btn secondary" data-action="use-local-progress">Keep this device’s copy</button><button class="btn primary" data-action="use-remote-progress">Use saved copy</button>');
}
function shell(content) {
  const nav = [['study', 'book', 'Study room'], ['exam', 'exam', 'Mock exam'], ['progress', 'chart', 'My progress'], ['library', 'library', 'Slide library']];
  $('#app').innerHTML = `<aside class="sidebar"><a href="#study" class="brand" aria-label="Lumen study room"><span class="brand-mark">l<span>•</span></span><span>lumen<span class="brand-sub">BIOMEDICAL IMAGING</span></span></a><div class="nav-label">YOUR WORKSPACE</div><nav aria-label="Main navigation">${nav.map(([id, glyph, name]) => `<a href="#${id}" class="nav-item ${route === id || route === 'session' && (session?.mode === 'exam' ? id === 'exam' : id === 'study') ? 'active' : ''}" ${route === id ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${name}</span>${id === 'exam' ? '<span class="nav-dot"></span>' : ''}</a>`).join('')}</nav><div class="sidebar-note"><span class="little-stars">✧</span><strong>A little, every day.</strong><p>Make the complex feel familiar. Your next study session starts here.</p><div class="sidebar-rule"></div><span>${icon('shield')} Grounded in your lecture slides</span></div><div class="sidebar-bottom"><span class="status-dot"></span> Your personal study space <span class="version">v1.0</span></div></aside><div class="workspace"><header class="topbar"><div class="breadcrumb">Biomedical imaging <span>/</span><strong>${route === 'session' ? session.mode === 'exam' ? 'Mock exam' : 'Practice session' : route === 'results' ? 'Session results' : nav.find(n => n[0] === route)?.[2] || 'Study room'}</strong></div><div class="header-actions"><span class="source-pill">${icon('shield')} Slide-sourced learning</span><button class="icon-button" data-action="help" aria-label="How studying works">${icon('help')}</button><button class="account-button" data-action="account">${icon('save')}<span data-account-label>${accountLabel()}</span></button></div></header><main id="main" tabindex="-1">${content}</main><footer><span>lumen <span class="footer-dot">/</span> A clearer way to learn.</span><span>${bank.length} questions · ${sources.length} lecture decks · Made for your pace</span></footer></div>`;
}
function render() {
  clearInterval(timer);
  if (route === 'session' && session) { renderSession(); startTimer(); }
  else if (route === 'results' && finished) renderResults();
  else if (route === 'exam') renderSetup(true);
  else if (route === 'progress') renderProgress();
  else if (route === 'library') renderLibrary();
  else { route = 'study'; renderSetup(false); }
}
const scanner = `<div class="hero-art" aria-hidden="true"><div class="art-grid"></div><div class="scan-label">AXIAL VIEW <span>01 / 04</span></div><svg viewBox="0 0 270 218" fill="none"><defs><radialGradient id="scan-grad"><stop stop-color="#9abbaa" stop-opacity=".4"/><stop offset="1" stop-color="#9abbaa" stop-opacity="0"/></radialGradient></defs><ellipse cx="136" cy="107" rx="91" ry="85" fill="url(#scan-grad)"/><g stroke="#548173" stroke-width=".8"><ellipse cx="136" cy="107" rx="79" ry="76"/><ellipse cx="136" cy="107" rx="68" ry="65"/><ellipse cx="136" cy="107" rx="55" ry="53"/><ellipse cx="136" cy="107" rx="39" ry="38"/><path d="M136 16v183M39 107h194" stroke-dasharray="3 5"/><path d="M107 52c-15 8-28 27-27 49 1 21 18 45 30 42 11-2 12-21 9-32-6-18 9-25 5-42-2-9-9-21-17-17Z" fill="#9eb7a6" fill-opacity=".24"/><path d="M164 52c15 8 28 27 27 49-1 21-18 45-30 42-11-2-12-21-9-32 6-18-9-25-5-42 2-9 9-21 17-17Z" fill="#9eb7a6" fill-opacity=".24"/><circle cx="136" cy="138" r="10"/><circle cx="136" cy="138" r="5"/></g><path d="M27 53V34h19M225 34h19v19M27 162v19h19M225 181h19v-19" stroke="#315e50" stroke-width="1.4"/><path d="M52 108h168" stroke="#eaf2cf" stroke-width="2" opacity=".8"/><circle cx="218" cy="108" r="3" fill="#d3e8aa"/></svg><span class="scan-caption"><span class="status-dot"></span> FOCUS ON UNDERSTANDING</span></div>`;

function renderSetup(exam) {
  const stats = summarize(progress), selected = bank.filter(q => settings.topics.includes(q.topic) && settings.types.includes(q.type));
  const examPool = selectQuestions(bank, { topics: settings.topics, types: settings.types, count: 'all', exam: true });
  const count = exam ? settings.examCount : settings.count;
  const available = exam ? examPool.length : selected.length;
  const actualCount = count === 'all' ? available : Math.min(Number(count), available);
  shell(`<div class="page-heading"><div><span class="eyebrow">${exam ? 'PUT IT ALL TOGETHER' : 'YOUR NEXT SMALL STEP'}</span><h1>${exam ? 'Meet your mock exam.' : 'Welcome to your study room.'}</h1></div><span class="quiet-label">LEARN. RECALL. REPEAT.</span></div>
  ${session ? `<div class="resume-banner">${icon('save')}<div><strong>You have a session in progress</strong><span>${session.mode === 'exam' ? 'Mock exam' : 'Practice'} · ${Object.keys(session.responses).length} of ${session.ids.length} answered${session.mode === 'exam' ? ' · Timer continues while away' : ''}</span></div><button class="btn small primary" data-action="resume">Resume ${icon('arrow')}</button><button class="icon-button" data-action="discard-session" aria-label="Discard saved session">${icon('close')}</button></div>` : ''}
  <section class="hero ${exam ? 'exam-hero' : ''}"><div class="hero-copy"><span class="hero-eyebrow"><span class="small-line"></span> ${exam ? 'A REHEARSAL FOR THE REAL THING' : 'LESS REREADING. MORE REMEMBERING.'}</span><h2>${exam ? 'Find out what<br>you <em>really know.</em>' : 'A clearer picture.<br><em>One concept at a time.</em>'}</h2><p>${exam ? 'Mix your topics, set a timer, and put your recall to the test. Your answers and slide references appear after you submit.' : 'Turn your lecture slides into active recall. Choose a topic, make connections, and let the details stick.'}</p><span class="hero-footnote">${icon(exam ? 'clock' : 'shield')} ${exam ? 'Timed · Balanced across your selected topics' : 'Every correct answer comes straight from a slide'}</span></div>${scanner}</section>
  <div class="stats-strip"><div>${icon('book')}<span><strong>${bank.length}</strong><span>Questions to explore</span></span></div><div>${icon('check')}<span><strong>${stats.studied}<small> / ${bank.length}</small></strong><span>Questions practiced</span></span></div><div>${icon('chart')}<span><strong>${stats.accuracy === null ? '—' : stats.accuracy + '%'}</strong><span>Overall accuracy</span></span></div><div>${icon('flame')}<span><strong>${stats.streak}<small> ${stats.streak === 1 ? 'day' : 'days'}</small></strong><span>Study streak</span></span></div></div>
  <div class="setup-layout"><section class="topics-section"><div class="section-heading"><div><span class="eyebrow">01 / YOUR FOCUS</span><h2>What are we studying?</h2></div><button class="text-button" data-action="toggle-all">${settings.topics.length === 4 ? 'Clear selection' : 'Select all topics'}</button></div><p class="section-description">One topic or a little of everything. Choose as many as you like.</p><div class="topic-grid">${TOPICS.map(topic => topicCard(topic)).join('')}</div><div class="source-note">${icon('shield')}<p><strong>Your slides are the source of truth.</strong> Answers keep the original wording, with a lecture and page reference so you can check the context.</p></div></section>
  <aside class="session-builder"><span class="eyebrow">02 / YOUR SESSION</span><h2>${exam ? 'Build your exam' : 'Make it your own'}</h2><fieldset class="type-settings"><legend>Question types</legend>${Object.entries(TYPES).map(([id, label]) => `<label class="check-row"><input type="checkbox" data-setting="type" value="${id}" ${settings.types.includes(id) ? 'checked' : ''}><span>${label}${id === 'term' ? '<small>The only type-in question</small>' : ''}</span><span class="type-mini">${{definition:'AB',term:'Aa',order:'123',choice:'◇'}[id]}</span></label>`).join('')}</fieldset><label class="field-label" for="question-count">Number of questions</label><div class="segmented" id="question-count" role="group" aria-label="Number of questions">${(exam ? ['10', '20', '40'] : ['10', '20', 'all']).map(n => `<button data-action="set-count" data-value="${n}" data-exam="${exam}" class="${count === n ? 'selected' : ''}" aria-pressed="${count === n}">${n === 'all' ? 'All' : n}</button>`).join('')}</div>${exam ? `<label class="field-label" for="duration">Time limit</label><select id="duration" data-setting="duration">${['15','30','60'].map(n => `<option value="${n}" ${settings.duration === n ? 'selected' : ''}>${n} minutes</option>`).join('')}</select>` : ''}<div class="session-summary"><span>${settings.topics.length} ${settings.topics.length === 1 ? 'topic' : 'topics'} selected</span><strong>${actualCount} questions</strong></div><button class="btn primary start-button" data-action="start" data-exam="${exam}" ${!actualCount ? 'disabled' : ''}>${exam ? 'Begin mock exam' : 'Start studying'} ${icon('arrow')}</button><p class="builder-note">${exam ? 'Feedback after submission. No repeat concepts.' : 'At your own pace. Feedback after every answer.'}</p>${!available ? '<p class="empty-hint">Select a topic and at least one available question type.</p>' : available < Number(count) ? `<p class="empty-hint">${available} matching ${exam ? 'distinct concepts' : 'questions'} available. Your session includes all of them.</p>` : ''}</aside></div>
  <section class="bottom-row"><div class="study-tip"><span class="tip-icon">${icon('sparkle')}</span><div><span class="eyebrow">A GOOD WAY TO BEGIN</span><h3>Recognize it. Recall it. Know it.</h3><p>Start with definition matching, then try recalling the term without choices. Order the steps to connect the bigger picture.</p></div></div><button class="review-tile" data-action="review-missed" ${stats.missed === 0 ? 'disabled' : ''}><span class="review-icon">${icon('repeat')}</span><span><strong>Give it another look</strong><span>${stats.missed ? `${stats.missed} questions to revisit` : 'Missed questions will collect here'}</span></span>${icon('arrow')}</button></section>`);
}
function topicCard(topic) {
  const questions = bank.filter(q => q.topic === topic.id), answered = questions.filter(q => progress.questions[q.id]).length, checked = settings.topics.includes(topic.id);
  return `<button class="topic-card ${topic.color} ${checked ? 'is-selected' : ''}" data-action="toggle-topic" data-value="${topic.id}" aria-pressed="${checked}"><div class="topic-card-top"><span class="topic-icon">${icon(topic.icon)}</span><span class="topic-number">${topic.number}</span><span class="topic-checkbox">${checked ? icon('check') : ''}</span></div><span class="topic-weeks">${topic.weeks}</span><h3>${topic.name}</h3><p>${topic.description}</p><div class="topic-progress"><span style="width:${answered / questions.length * 100 || 0}%"></span></div><div class="topic-card-bottom"><span>${questions.length} questions</span><span>${answered ? Math.round(answered / questions.length * 100) + '% practiced' : 'Ready when you are'}</span></div></button>`;
}
function startSession(exam = false, ids = null) {
  if (session) {
    modal('Start a new session?', '<p>Your current session is saved. Starting again will replace it.</p>', '<button class="btn secondary" data-action="close-dialog">Keep current session</button><button class="btn primary" data-action="replace-session" data-exam="' + exam + '"' + (ids ? ' data-missed="true"' : '') + '>Start new session</button>');
    return;
  }
  const selected = ids ? shuffle(ids.map(id => byId.get(id)).filter(Boolean)) : selectQuestions(bank, { topics: settings.topics, types: settings.types, count: exam ? settings.examCount : settings.count, exam });
  if (!selected.length) { toast('Select a topic and a question type to start.'); return; }
  const now = Date.now();
  session = { id: globalThis.crypto?.randomUUID?.() || String(now), mode: exam ? 'exam' : 'practice', ids: selected.map(q => q.id), topics: [...new Set(selected.map(q => q.topic))], position: 0, responses: {}, checked: {}, orders: {}, options: {}, started: now, deadline: exam ? now + Number(settings.duration) * 60000 : null };
  for (const q of selected) {
    if (q.options) session.options[q.id] = shuffle(q.options);
    if (q.type === 'order') {
      const order = shuffle(q.answer);
      if (order.every((step, i) => step === q.answer[i])) [order[0], order[1]] = [order[1], order[0]];
      session.orders[q.id] = order;
    }
  }
  saveSession(); route = 'session'; render(); window.scrollTo(0, 0); $('#main').focus();
}
function currentQuestion() { return session && byId.get(session.ids[session.position]); }
function renderSession() {
  const q = currentQuestion(); if (!q) { route = 'study'; render(); return; }
  const exam = session.mode === 'exam', checked = !!session.checked[q.id], response = session.responses[q.id], answered = Object.keys(session.responses).length;
  shell(`<div class="session-page"><div class="session-heading"><button class="text-button back-button" data-action="leave-session">← Save & leave</button><div class="session-context">${icon(exam ? 'exam' : 'book')} ${exam ? 'MOCK EXAM' : 'PRACTICE SESSION'}</div>${exam ? `<span class="timer" id="exam-timer" role="timer" aria-label="Time remaining"></span>` : `<span class="question-counter">${session.position + 1} <span>/ ${session.ids.length}</span></span>`}</div><div class="session-progress" aria-label="Session progress"><span style="width:${(exam ? answered : Object.keys(session.checked).length) / session.ids.length * 100}%"></span></div><div class="question-layout"><section class="question-card"><div class="question-meta">${topicBadge(q.topic)}<span>${TYPES[q.type]}</span><span class="q-number">Q${String(session.position + 1).padStart(2, '0')}</span></div><div class="question-prompt"><h1>${escape(q.prompt)}</h1><p>${q.type === 'term' ? 'Type the term used in the lecture. Capitalization does not matter.' : q.type === 'order' ? 'Arrange the slide’s steps from first to last. Use the arrows to move each step.' : 'Choose the answer that matches the lecture slide.'}</p></div><form id="answer-form">${q.type === 'term' ? `<label class="field-label" for="term-answer">Your answer</label><input class="term-input" id="term-answer" name="term" type="text" placeholder="Enter the term…" autocomplete="off" autocapitalize="off" spellcheck="false" value="${escape(response || '')}" ${checked ? 'disabled' : ''}><p class="input-hint">A term or slide-supported abbreviation, no full-sentence typing.</p>` : q.type === 'order' ? `<ol class="order-list">${session.orders[q.id].map((step, i, arr) => `<li class="order-item"><span class="order-number">${i + 1}</span><span class="order-text">${escape(step)}</span><div class="order-controls"><button type="button" class="icon-button" data-action="move-step" data-index="${i}" data-direction="-1" aria-label="Move step ${i + 1} up" ${checked || i === 0 ? 'disabled' : ''}>${icon('up')}</button><button type="button" class="icon-button" data-action="move-step" data-index="${i}" data-direction="1" aria-label="Move step ${i + 1} down" ${checked || i === arr.length - 1 ? 'disabled' : ''}>${icon('down')}</button></div></li>`).join('')}</ol>` : `<div class="answer-options" role="radiogroup" aria-label="Answer choices">${session.options[q.id].map((option, i) => `<label class="answer-option ${response === option ? 'chosen' : ''} ${checked && q.answer === option ? 'correct' : ''} ${checked && response === option && response !== q.answer ? 'incorrect' : ''}"><input type="radio" name="choice" value="${i}" ${response === option ? 'checked' : ''} ${checked ? 'disabled' : ''}><span class="answer-letter">${String.fromCharCode(65 + i)}</span><span class="answer-text">${escape(option)}</span>${checked && q.answer === option ? icon('check') : ''}</label>`).join('')}</div>`}
  ${checked ? feedback(q, response) : exam ? `<div class="exam-note">${icon('shield')} Your answer is saved when you move to another question. Feedback appears after submission.</div>` : ''}<div class="question-actions">${session.position > 0 ? `<button type="button" class="btn secondary" data-action="previous">← Previous</button>` : '<span></span>'}${exam ? `<button type="button" class="btn primary" data-action="next">${session.position === session.ids.length - 1 ? 'Review & submit' : 'Next question'} ${icon('arrow')}</button>` : checked ? `<button type="button" class="btn primary" data-action="next">${session.position === session.ids.length - 1 ? 'See my results' : 'Next question'} ${icon('arrow')}</button>` : '<button class="btn primary" type="submit">Check answer ' + icon('arrow') + '</button>'}</div></form></section><aside class="question-aside"><div class="session-navigator"><span class="eyebrow">YOUR SESSION</span><h3>${exam ? 'Keep an eye on the big picture.' : 'One question at a time.'}</h3><p>${exam ? 'Jump between questions. Fill in any gaps before submitting.' : 'Take a moment to recall before choosing. Every attempt builds a connection.'}</p><div class="question-dots">${session.ids.map((id, i) => `<button class="question-dot ${i === session.position ? 'current' : ''} ${session.responses[id] !== undefined ? 'answered' : ''} ${!exam && session.checked[id] ? grade(byId.get(id), session.responses[id]) ? 'right' : 'wrong' : ''}" data-action="jump" data-value="${i}" aria-label="Question ${i + 1}${session.responses[id] !== undefined ? ', answered' : ', unanswered'}" ${i === session.position ? 'aria-current="step"' : ''}>${i + 1}</button>`).join('')}</div><div class="navigator-summary"><span>${exam ? answered : Object.keys(session.checked).length} / ${session.ids.length} ${exam ? 'answered' : 'checked'}</span>${exam ? `<button class="text-button" data-action="submit-exam">Submit exam ${icon('arrow')}</button>` : ''}</div></div><div class="source-card">${icon('book')}<span class="eyebrow">FROM YOUR LECTURE</span><h3>${escape(sourceTitle(q.source.file))}</h3><span class="slide-page">PDF page ${q.source.page}</span>${checked && !exam ? `<blockquote>${escape(q.source.quote)}</blockquote><a class="text-button" href="${sourceHref(q.source)}" target="_blank" rel="noopener">Open original slide ${icon('link')}</a>` : '<p>The exact slide wording and source will appear with your feedback.</p>'}</div></aside></div></div>`);
  if (exam) updateTimer();
}
function feedback(q, response) {
  const right = grade(q, response);
  return `<div class="feedback ${right ? 'positive' : 'negative'}" role="status"><div class="feedback-title">${icon(right ? 'check' : 'repeat')}<strong>${right ? 'That’s right. A connection made.' : 'A good one to revisit.'}</strong></div><span class="eyebrow">EXACT ANSWER FROM THE SLIDE</span>${Array.isArray(q.answer) ? `<ol>${q.answer.map(step => `<li>${escape(step)}</li>`).join('')}</ol>` : `<p class="exact-answer">${escape(q.answer)}</p>`}${q.type === 'term' && q.aliases?.length ? `<p class="accepted-aliases">Also accepted from this slide: ${q.aliases.map(escape).join(' · ')}</p>` : ''}</div>${route === 'session' && session?.mode === 'practice' ? sourceCard(q.source, { title: sourceTitle(q.source.file) }) : ''}`;
}
function collectResponse() {
  const q = currentQuestion(); if (!q || session.checked[q.id]) return;
  if (q.type === 'term') { const value = $('#term-answer')?.value.trim(); if (value) session.responses[q.id] = value; else delete session.responses[q.id]; }
  else if (q.type === 'order') session.responses[q.id] = [...session.orders[q.id]];
  else { const input = $('input[name="choice"]:checked'); if (input) session.responses[q.id] = session.options[q.id][Number(input.value)]; }
  saveSession();
}
function checkAnswer(event) {
  event?.preventDefault(); if (!session) return;
  collectResponse(); const q = currentQuestion();
  if (session.mode === 'exam') { nextQuestion(); return; }
  if (session.responses[q.id] === undefined) { toast('Choose an answer' + (q.type === 'term' ? ' by entering the term.' : ' before checking.')); $('#term-answer')?.focus(); return; }
  session.checked[q.id] = true; saveSession(); render(); $('.feedback')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function nextQuestion() {
  if (!session) return;
  if (session.mode === 'exam') collectResponse();
  if (session.position === session.ids.length - 1) { if (session.mode === 'exam') requestSubmit(); else if (Object.keys(session.checked).length < session.ids.length) {
    session.position = session.ids.findIndex(id => !session.checked[id]); saveSession(); render(); toast('Let’s finish the remaining questions.');
  } else completeSession(); }
  else { session.position++; saveSession(); render(); window.scrollTo(0, 0); $('#main').focus(); }
}
function requestSubmit() {
  collectResponse(); const missing = session.ids.length - Object.keys(session.responses).length;
  modal('Ready to submit?', `<p>${missing ? `You have <strong>${missing} unanswered ${missing === 1 ? 'question' : 'questions'}</strong>. Unanswered questions count as incorrect.` : 'You’ve answered every question. Your score, exact answers, and slide references are ready.'}</p>`, `<button class="btn secondary" data-action="close-dialog">Keep working</button><button class="btn primary" data-action="finish-exam">Submit exam</button>`);
}
function completeSession(expired = false) {
  if (!session) return;
  if ($('#dialog').open) $('#dialog').close();
  clearInterval(timer); finished = { ...structuredClone(session), completed: Date.now(), expired };
  progress = recordSession(progress, finished, bank); persist(STORAGE_KEY, progress);
  session = null; saveSession(); route = 'results'; reviewOnlyMissed = false; render(); window.scrollTo(0, 0); $('#main').focus();
}
function updateTimer() {
  if (!session?.deadline) return;
  const left = Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000));
  const element = $('#exam-timer'); if (element) { element.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`; element.classList.toggle('urgent', left < 120); }
  if (left === 0) { collectResponse(); completeSession(true); }
}
function startTimer() { if (session?.mode === 'exam') timer = setInterval(updateTimer, 1000); }
function renderResults() {
  const questions = finished.ids.map(id => byId.get(id)), right = questions.filter(q => grade(q, finished.responses[q.id])), wrong = questions.filter(q => !grade(q, finished.responses[q.id]));
  const percent = Math.round(right.length / questions.length * 100), shown = reviewOnlyMissed ? wrong : questions;
  shell(`<div class="page-heading"><div><span class="eyebrow">${finished.mode === 'exam' ? 'MOCK EXAM COMPLETE' : 'ANOTHER STEP FORWARD'}</span><h1>${percent >= 80 ? 'That’s knowledge taking shape.' : 'You’re building the picture.'}</h1></div></div>${finished.expired ? '<div class="notice">Time’s up. Your saved answers were submitted automatically.</div>' : ''}<section class="results-hero"><div class="score-ring" style="--score:${percent}%"><span>${percent}<small>%</small></span></div><div><span class="eyebrow">YOUR SESSION</span><h2>${right.length} of ${questions.length} correct</h2><p>${wrong.length ? `${wrong.length} opportunities to make the next session even stronger.` : 'Every answer correct. Come back later to make it stick.'}</p><div class="results-actions"><button class="btn primary" data-action="retry-results" ${!wrong.length ? 'disabled' : ''}>Review missed ${icon('repeat')}</button><button class="btn secondary" data-action="go-study">Back to study room ${icon('arrow')}</button></div></div></section><div class="result-topics">${finished.topics.map(id => { const all = questions.filter(q => q.topic === id), count = all.filter(q => grade(q, finished.responses[q.id])).length; return `<div>${topicBadge(id)}<strong>${count} / ${all.length}</strong><div class="mini-bar"><span style="width:${count / all.length * 100}%"></span></div></div>`; }).join('')}</div><div class="section-heading review-heading"><div><span class="eyebrow">CLOSE THE LOOP</span><h2>Your answer review</h2></div><label class="filter-checkbox"><input type="checkbox" data-setting="review-missed" ${reviewOnlyMissed ? 'checked' : ''}> Missed only (${wrong.length})</label></div><div class="result-list">${shown.map(q => `<details class="result-item"><summary><span class="result-state ${grade(q, finished.responses[q.id]) ? 'right' : 'wrong'}">${icon(grade(q, finished.responses[q.id]) ? 'check' : 'repeat')}</span><span><span class="result-topic">${escape(topicFor(q.topic).name)} · ${TYPES[q.type]}</span><strong>${escape(q.prompt)}</strong></span>${icon('chevron')}</summary><div class="result-detail"><span class="eyebrow">YOUR ANSWER</span><p>${escape(Array.isArray(finished.responses[q.id]) ? finished.responses[q.id].join(' → ') : finished.responses[q.id] || 'Unanswered')}</p>${feedback(q, finished.responses[q.id])}<blockquote>${escape(q.source.quote)}</blockquote><a class="text-button" href="${sourceHref(q.source)}" target="_blank" rel="noopener">${escape(sourceTitle(q.source.file))} · PDF page ${q.source.page} ${icon('link')}</a></div></details>`).join('') || '<div class="empty-state">Nothing to revisit here. Nicely done.</div>'}</div>`);
}
function renderProgress() {
  const stats = summarize(progress);
  shell(`<div class="page-heading"><div><span class="eyebrow">THE LITTLE THINGS ADD UP</span><h1>Your knowledge, taking shape.</h1></div><button class="btn secondary small" data-action="export-progress">${icon('download')} Export progress</button></div><section class="account-banner"><span class="topic-icon">${icon('save')}</span><div><strong>${account.connected ? 'Your code keeps your place.' : 'Pick up where you left off.'}</strong><p id="account-sync-status">${escape(accountExplanation())}</p></div><button class="btn secondary small" data-action="account">${account.connected ? 'View my access code' : 'Save with an access code'}</button></section><div class="progress-overview"><div><span class="eyebrow">QUESTIONS PRACTICED</span><strong>${stats.studied}<small> / ${bank.length}</small></strong><p>Every attempt is a step forward.</p></div><div><span class="eyebrow">OVERALL ACCURACY</span><strong>${stats.accuracy === null ? '—' : stats.accuracy + '%'}</strong><p>Across ${stats.attempts} answered questions.</p></div><div><span class="eyebrow">STUDY STREAK</span><strong>${stats.streak}<small> ${stats.streak === 1 ? 'day' : 'days'}</small></strong><p>Come back a little, every day.</p></div></div><div class="section-heading"><h2>A picture of your topics</h2><button class="text-button" data-action="review-missed" ${!stats.missed ? 'disabled' : ''}>Review ${stats.missed} missed ${icon('repeat')}</button></div><div class="progress-topics">${TOPICS.map(t => { const questions = bank.filter(q => q.topic === t.id), records = questions.map(q => progress.questions[q.id]).filter(Boolean), attempts = records.reduce((n, r) => n + r.attempts, 0), correct = records.reduce((n, r) => n + r.correct, 0); return `<article class="progress-topic ${t.color}"><span class="topic-icon">${icon(t.icon)}</span><h3>${t.name}</h3><div class="topic-progress"><span style="width:${records.length / questions.length * 100}%"></span></div><div class="progress-detail"><span>${records.length} / ${questions.length} practiced</span><strong>${attempts ? Math.round(correct / attempts * 100) + '% accuracy' : 'A fresh start'}</strong></div></article>`; }).join('')}</div><div class="section-heading"><h2>Recent sessions</h2><span class="muted">${progress.sessions.length} completed</span></div>${progress.sessions.length ? `<div class="history-list">${progress.sessions.slice(0, 12).map(s => `<div class="history-row"><span class="history-icon">${icon(s.mode === 'exam' ? 'exam' : 'book')}</span><span><strong>${s.mode === 'exam' ? 'Mock exam' : 'Practice session'}</strong><small>${s.topics.map(t => topicFor(t)?.short).join(' · ')}</small></span><span class="history-date">${new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><strong class="history-score">${s.correct}/${s.total}<small>${Math.round(s.correct / s.total * 100)}%</small></strong></div>`).join('')}</div>` : '<div class="empty-state">' + icon('book') + '<h3>Your first session is waiting.</h3><p>Finish a practice session or mock exam to see your progress here.</p><button class="btn primary" data-action="go-study">Let’s get started ' + icon('arrow') + '</button></div>'}<div class="data-note"><div>${icon('save')}<p>${account.connected ? 'Your study account saves across devices. Export a backup whenever you like.' : 'Progress is saved in this browser. Use an access code or export a backup to carry it to another device.'}</p></div><div><label class="btn secondary small import-label">Import backup<input id="import-file" type="file" accept="application/json,.json"></label><button class="text-button danger" data-action="reset-progress">Reset progress</button></div></div>`);
}
function renderLibrary() {
  const pages = sources.reduce((n, s) => n + s.pageCount, 0);
  shell(`<div class="page-heading"><div><span class="eyebrow">BACK TO THE SOURCE</span><h1>Your lecture shelf.</h1></div><span class="quiet-label">${sources.length} DECKS · ${pages} SLIDES</span></div><div class="library-intro"><span class="topic-icon">${icon('library')}</span><div><h2>The wording you learned. The context you need.</h2><p>Every study answer links back to one of these decks. PDF page numbers count from the first page, including title slides.</p></div></div><label class="search-field">${icon('search')}<input id="library-search" type="search" placeholder="Find a lecture…" aria-label="Search lecture PDFs"></label><div class="library-grid">${sources.map(s => `<a class="lecture-card" data-lecture="${escape(sourceTitle(s.file).toLowerCase())}" href="/lecture_note/${encodeURIComponent(s.file)}#page=1" target="_blank" rel="noopener"><div class="lecture-cover"><span class="eyebrow">BIOMEDICAL IMAGING</span>${icon(/Signals/.test(s.file) ? 'wave' : /ImageQuality/.test(s.file) ? 'focus' : /Nuclear/.test(s.file) ? 'atom' : 'scan')}<span>${s.file.match(/Week(\d+)/)?.[1] || '01'}</span></div><div class="lecture-info"><span class="eyebrow">LECTURE DECK</span><h3>${escape(sourceTitle(s.file))}</h3><div><span>${s.pageCount} slides · PDF</span>${icon('link')}</div></div></a>`).join('')}</div><p class="empty-hint" id="no-lectures" hidden>No lectures match that search.</p>`);
}

$('#dialog').addEventListener('cancel', event => { if (accountBusy) event.preventDefault(); });
document.addEventListener('submit', event => { if (event.target.id === 'answer-form') checkAnswer(event); if (event.target.id === 'login-form') { event.preventDefault(); connectAccount('login'); } });
document.addEventListener('change', async event => {
  const el = event.target;
  if (el.dataset.setting === 'type') { settings.types = Object.keys(TYPES).filter(id => id === el.value ? el.checked : settings.types.includes(id)); saveSettings(); render(); }
  if (el.dataset.setting === 'duration') { settings.duration = el.value; saveSettings(); }
  if (el.dataset.setting === 'review-missed') { reviewOnlyMissed = el.checked; renderResults(); }
  if (el.name === 'choice' && session) { collectResponse(); document.querySelectorAll('.answer-option').forEach(label => label.classList.toggle('chosen', label.contains(el))); }
  if (el.id === 'import-file' && el.files[0]) {
    try {
      const raw = JSON.parse(await el.files[0].text());
      if (raw.version !== 1 || !raw.questions || typeof raw.questions !== 'object' || Array.isArray(raw.questions) || !Array.isArray(raw.sessions) || !Array.isArray(raw.days) || raw.days.some(d => typeof d !== 'string')) throw new Error();
      for (const [id, q] of Object.entries(raw.questions)) if (!byId.has(id) || !Number.isInteger(q.attempts) || q.attempts < 1 || !Number.isInteger(q.correct) || q.correct < 0 || q.correct > q.attempts || typeof q.lastCorrect !== 'boolean') throw new Error();
      for (const s of raw.sessions) if (!s.id || !['exam','practice'].includes(s.mode) || !Number.isInteger(s.total) || s.total < 1 || !Number.isInteger(s.correct) || s.correct < 0 || s.correct > s.total || !Array.isArray(s.topics) || s.topics.some(t => !topicFor(t)) || isNaN(Date.parse(s.date))) throw new Error();
      window.pendingImport = raw;
      modal('Restore this backup?', `<p>This backup has ${Object.keys(raw.questions).length} practiced questions and ${raw.sessions.length} sessions. ${account.connected ? 'It will replace the progress saved to your access code on every device.' : 'It will replace the progress currently saved in this browser.'}</p>`, '<button class="btn secondary" data-action="close-dialog">Cancel</button><button class="btn primary" data-action="confirm-import">Restore backup</button>');
    } catch { toast('This file isn’t a valid Lumen progress backup.'); }
    el.value = '';
  }
});
document.addEventListener('input', event => {
  if (event.target.id === 'term-answer' && session) collectResponse();
  if (event.target.id === 'library-search') { const query = event.target.value.toLowerCase(); let visible = 0; document.querySelectorAll('[data-lecture]').forEach(card => { card.hidden = !card.dataset.lecture.includes(query); if (!card.hidden) visible++; }); $('#no-lectures').hidden = visible > 0; }
});
document.addEventListener('click', event => {
  if (event.target.closest('.skip-link')) { event.preventDefault(); $('#main').focus(); $('#main').scrollIntoView(); return; }
  const navigation = event.target.closest('.sidebar a[href^="#"]');
  if (navigation) {
    event.preventDefault();
    if (session && route === 'session') collectResponse();
    route = navigation.getAttribute('href').slice(1);
    if (location.hash !== '#' + route) history.pushState(null, '', '#' + route);
    render(); window.scrollTo(0, 0); return;
  }
  const button = event.target.closest('[data-action]'); if (!button || button.disabled) return;
  const { action, value } = button.dataset;
  if (action === 'account') { if (session && route === 'session') collectResponse(); showAccount(); }
  else if (action === 'create-account') connectAccount('create');
  else if (action === 'copy-code') {
    navigator.clipboard?.writeText(account.code).then(() => toast('Access code copied. Keep it somewhere safe.')).catch(() => { $('#saved-access-code')?.select(); toast('Select and copy your access code.'); });
    if (!navigator.clipboard) { $('#saved-access-code')?.select(); toast('Select and copy your access code.'); }
  }
  else if (action === 'sync-account') { account.refresh().then(() => { if (account.conflict) showConflict(); else showAccount(); }); }
  else if (action === 'resolve-account') showConflict();
  else if (action === 'use-local-progress' || action === 'use-remote-progress') { account.resolve(action === 'use-remote-progress').then(() => { if (session?.mode === 'exam' && session.deadline <= Date.now()) completeSession(true); if (account.conflict) showConflict(); else showAccount(); }); }
  else if (action === 'sign-out') { account.signOut().then(ok => { if (!ok) { if (account.conflict) showConflict(); else toast('Your latest progress still needs to sync. Reconnect and save before signing out.'); return; } loadGuest(); route = 'study'; render(); $('#dialog').close(); toast('Signed out. Enter your code to return to your saved progress.'); }); }
  else if (action === 'close-dialog') $('#dialog').close();
  else if (action === 'help') modal('Make it stick, one slide at a time.', '<div class="help-item"><strong>Match a definition</strong><p>See a term and choose its exact slide definition.</p></div><div class="help-item"><strong>Recall the term</strong><p>Read a slide definition and type its matching term. Case and spacing are flexible; abbreviations are accepted only when they appear on the slide.</p></div><div class="help-item"><strong>Order the steps</strong><p>Use up/down arrows to reconstruct a procedure. Every step keeps the slide’s wording.</p></div><div class="help-item"><strong>Concept check</strong><p>Connect properties, mechanisms, and comparisons using multiple choice.</p></div><p>Practice gives feedback after each answer. Mock exams balance selected topics, avoid repeating a concept, and reveal feedback only after submission. Questions are curated from text in the slides; this is a study aid, not the lecturer’s exam or an exhaustive transcription.</p>');
  else if (action === 'toggle-topic') { settings.topics = settings.topics.includes(value) ? settings.topics.filter(t => t !== value) : [...settings.topics, value]; saveSettings(); render(); }
  else if (action === 'toggle-all') { settings.topics = settings.topics.length === 4 ? [] : TOPICS.map(t => t.id); saveSettings(); render(); }
  else if (action === 'set-count') { settings[button.dataset.exam === 'true' ? 'examCount' : 'count'] = value; saveSettings(); render(); }
  else if (action === 'start') startSession(button.dataset.exam === 'true');
  else if (action === 'replace-session') { $('#dialog').close(); session = null; saveSession(); startSession(button.dataset.exam === 'true', button.dataset.missed ? Object.keys(progress.questions).filter(id => !progress.questions[id].lastCorrect) : null); }
  else if (action === 'resume') { route = 'session'; render(); window.scrollTo(0, 0); }
  else if (action === 'discard-session') modal('Discard this session?', '<p>Your completed session history will stay saved. This unfinished session will be removed.</p>', '<button class="btn secondary" data-action="close-dialog">Keep session</button><button class="btn primary" data-action="confirm-discard">Discard session</button>');
  else if (action === 'confirm-discard') { session = null; saveSession(); $('#dialog').close(); render(); }
  else if (action === 'leave-session') { if (session.mode === 'exam') collectResponse(); route = session.mode === 'exam' ? 'exam' : 'study'; saveSession(); render(); }
  else if (action === 'next') nextQuestion();
  else if (action === 'previous' || action === 'jump') { if (session.mode === 'exam') collectResponse(); session.position = action === 'jump' ? Number(value) : Math.max(0, session.position - 1); saveSession(); render(); window.scrollTo(0, 0); }
  else if (action === 'move-step') { const q = currentQuestion(), steps = session.orders[q.id], from = Number(button.dataset.index), to = from + Number(button.dataset.direction); if (to < 0 || to >= steps.length) return; [steps[from], steps[to]] = [steps[to], steps[from]]; if (session.mode === 'exam') session.responses[q.id] = [...steps]; saveSession(); render(); document.querySelector(`[data-action="move-step"][data-index="${to}"][data-direction="${button.dataset.direction}"]`)?.focus(); }
  else if (action === 'submit-exam') requestSubmit();
  else if (action === 'finish-exam') { collectResponse(); completeSession(); }
  else if (action === 'go-study') { route = 'study'; history.replaceState(null, '', '#study'); render(); window.scrollTo(0, 0); }
  else if (action === 'review-missed') { const ids = Object.keys(progress.questions).filter(id => !progress.questions[id].lastCorrect && byId.has(id)); startSession(false, ids); }
  else if (action === 'retry-results') startSession(false, finished.ids.filter(id => !grade(byId.get(id), finished.responses[id])));
  else if (action === 'export-progress') { const blob = new Blob([JSON.stringify(progress, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'lumen-progress.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  else if (action === 'confirm-import') { progress = window.pendingImport; delete window.pendingImport; persist(STORAGE_KEY, progress); $('#dialog').close(); render(); toast('Your progress has been restored.'); }
  else if (action === 'reset-progress') modal('Start with a clean slate?', `<p>${account.connected ? 'This removes the study history and unfinished session saved to your access code on every device.' : 'This removes your study history and saved session from this browser.'} Export a backup first if you want to keep it.</p>`, '<button class="btn secondary" data-action="close-dialog">Keep my progress</button><button class="btn primary" data-action="confirm-reset">Reset progress</button>');
  else if (action === 'confirm-reset') { progress = emptyProgress(); session = null; finished = null; persist(STORAGE_KEY, progress); saveSession(); $('#dialog').close(); render(); }
});
window.addEventListener('hashchange', () => {
  if (location.hash === '#main') return;
  if (session && route === 'session') collectResponse();
  const next = location.hash.slice(1); route = ['study','exam','progress','library'].includes(next) ? next : 'study'; render(); window.scrollTo(0, 0);
});
window.addEventListener('pagehide', () => { if (session && route === 'session') { collectResponse(); saveSession(); } account.flush(true); });
window.addEventListener('online', () => account.refresh());
window.addEventListener('focus', () => { if (bank.length) account.refresh(); });
window.addEventListener('visibilitychange', () => { if (!document.hidden && session?.mode === 'exam' && route === 'session') updateTimer(); });

async function init() {
  try {
    const results = await Promise.all(['/data/questions.json', '/data/sources.json'].map(async url => { const response = await fetch(url); if (!response.ok) throw new Error('Data unavailable'); return response.json(); }));
    [bank, sources] = results; byId = new Map(bank.map(q => [q.id, q]));
    loadGuest();
    const cachedAccount = account.restore(); if (cachedAccount) applySnapshot(cachedAccount);
    route = ['study','exam','progress','library'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'study';
    if (session?.mode === 'exam' && session.deadline <= Date.now()) completeSession(true); else render();
    account.refresh().then(() => { if (session?.mode === 'exam' && session.deadline <= Date.now()) completeSession(true); });
    if (!storageAvailable) toast('Browser storage is unavailable. Progress will last only for this visit.');
  } catch (error) { $('#app').innerHTML = '<div class="loading"><span class="brand-mark">l</span><h1>Your study room couldn’t load.</h1><p>Check your connection and refresh the page.</p><button class="btn primary" onclick="location.reload()">Try again</button></div>'; console.error(error); }
}
init();
