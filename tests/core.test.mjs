import test from 'node:test';
import assert from 'node:assert/strict';
import {
  grade,
  selectQuestions,
  sourceExam,
  emptyProgress,
  recordSession,
  summarize,
  streak,
  localDate,
} from '../public/assets/core.js';

function seededRandom(seed = 1) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}

const fixtures = [
  { id: 'sig-definition', topic: 'signals', type: 'definition', conceptId: 'sig-sampling', answer: 'Picking off values on a grid or matrix of points' },
  { id: 'sig-term', topic: 'signals', type: 'term', conceptId: 'sig-sampling', answer: 'Sampling', aliases: ['Sampling (digitization)'] },
  { id: 'quality-choice', topic: 'quality', type: 'choice', conceptId: 'quality-filter', answer: 'Low-pass filter' },
  { id: 'xray-order', topic: 'xray', type: 'order', conceptId: 'xray-reconstruct', answer: ['Filtering', 'Backprojection', 'Summation'] },
];

function makeBank(perTopic = 8) {
  return ['signals', 'quality', 'xray', 'nuclear'].flatMap(topic =>
    Array.from({ length: perTopic }, (_, index) => ({
      id: `${topic}-${index}`,
      topic,
      type: ['definition', 'term', 'choice', 'order'][index % 4],
      conceptId: `${topic}-concept-${index}`,
      answer: index % 4 === 3 ? ['Filtering', 'Backprojection', 'Summation'] : `Slide answer ${index}`,
    })),
  );
}

function countsByTopic(questions) {
  return questions.reduce((counts, q) => ({ ...counts, [q.topic]: (counts[q.topic] || 0) + 1 }), {});
}

test('multiple choice and definition grading requires the exact selected answer', () => {
  for (const question of fixtures.filter(q => ['definition', 'choice'].includes(q.type))) {
    assert.equal(grade(question, question.answer), true);
    assert.equal(grade(question, question.answer.toUpperCase()), false);
    assert.equal(grade(question, ` ${question.answer} `), false);
    assert.equal(grade(question, 'A paraphrase of the answer'), false);
    assert.equal(grade(question, null), false);
    assert.equal(grade(question, undefined), false);
  }
});

test('term grading tolerates case and whitespace while accepting only stated aliases', () => {
  const question = fixtures.find(q => q.type === 'term');
  assert.equal(grade(question, '  sAmPlInG\n'), true);
  assert.equal(grade(question, ' SAMPLING   (DIGITIZATION) '), true);
  assert.equal(grade(question, 'Sampling (digitization).'), true);
  assert.equal(grade(question, 'Digitization'), false);
  assert.equal(grade(question, 'Selecting values from a grid'), false);
  assert.equal(grade(question, ''), false);
  assert.equal(grade(question, null), false);

  const hyphenated = { type: 'term', answer: 'Signal-to-Noise Ratio', aliases: ['SNR'] };
  assert.equal(grade(hyphenated, 'signal–to–noise ratio'), true);
  assert.equal(grade(hyphenated, 'snr'), true);
  assert.equal(grade(hyphenated, 'signal noise ratio'), false);
  assert.equal(grade({ type: 'term', answer: 'Sinogram' }, ' SINOGRAM '), true);
});

test('formula grading accepts typed notation and listed aliases while preserving powers and grouping', () => {
  const larmor = { type: 'formula', answer: 'f₀ = γ × B₀/(2π)', aliases: ['f0=gamma*B0/(2*pi)'] };
  assert.equal(grade(larmor, 'f_0 = gamma · B_0 / (2π)'), true);
  assert.equal(grade(larmor, 'f0=gamma*B0/(2*pi)'), true);
  assert.equal(grade(larmor, 'f0=gamma*B0/2*pi'), false);
  assert.equal(grade(larmor, 'f0=gamma*b0/(2*pi)'), false);
  const reflection = { type: 'formula', answer: 'R = ((Z₂ − Z₁)/(Z₂ + Z₁))²' };
  assert.equal(grade(reflection, 'R = ((Z_2 - Z_1)/(Z_2 + Z_1))^2'), true);
  assert.equal(grade(reflection, 'R = ((Z2 - Z1)/(Z2 + Z1))'), false);
  assert.equal(grade({ type: 'formula', answer: 'ΔE=hf' }, 'deltaE=hf'), true);
  assert.equal(grade({ type: 'formula', answer: 'FWHM=2.36σ' }, 'FWHM=2.36sigma'), true);
  assert.equal(grade({ type: 'formula', answer: 'c=1/√(κ × ρ)' }, 'c=1/sqrt(kappa*rho)'), true);
});

test('calculation grading accepts a finite decimal in the requested unit and checks the tolerance', () => {
  const question = { type: 'calculation', value: 2.3, tolerance: 0.05, unit: 'kHz' };
  for (const response of [' 2.30 ', '2.35', '23e-1', '2,3']) assert.equal(grade(question, response), true);
  for (const response of ['2.36', '2300', '2.3 kHz', '2.3 + 0', '0x2', 'Infinity', '']) assert.equal(grade(question, response), false);
  assert.equal(grade({ type: 'calculation', value: 0, tolerance: 0 }, ''), false);
  assert.equal(grade({ type: 'calculation', value: 0, tolerance: 0 }, '0'), true);
});

test('slide scopes follow the lecture filename week', () => {
  assert.equal(sourceExam('Week07_NuclearMedicine2_261013_093530.pdf'), 'midterm');
  assert.equal(sourceExam('Week09_NuclearMedicine3_261027_093424.pdf'), 'final');
  assert.equal(sourceExam('Week14_MRI3_261203_094836.pdf'), 'final');
});

test('ordering grading checks every exact step, its position, and the complete length', () => {
  const question = fixtures.find(q => q.type === 'order');
  assert.equal(grade(question, [...question.answer]), true);
  assert.equal(grade(question, ['Backprojection', 'Filtering', 'Summation']), false);
  assert.equal(grade(question, ['Filtering', 'Backprojection']), false);
  assert.equal(grade(question, [...question.answer, 'Summation']), false);
  assert.equal(grade(question, ['Filtering', 'Filtering', 'Summation']), false);
  assert.equal(grade(question, ['filtering', 'Backprojection', 'Summation']), false);
  assert.equal(grade(question, question.answer.join(', ')), false);
  assert.equal(grade(question, null), false);
});

test('study sessions balance selected topics and honor the requested count without repeats', () => {
  const bank = makeBank();
  const snapshot = structuredClone(bank);
  const topics = ['signals', 'quality', 'nuclear'];
  for (let seed = 1; seed <= 12; seed++) {
    const questions = selectQuestions(bank, { topics, count: 7 }, seededRandom(seed));
    assert.equal(questions.length, 7);
    assert.equal(new Set(questions.map(q => q.id)).size, 7);
    assert.ok(questions.every(q => topics.includes(q.topic)));
    const counts = Object.values(countsByTopic(questions));
    assert.equal(counts.length, topics.length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  }
  assert.deepEqual(bank, snapshot, 'selection must not reorder or mutate the question bank');
});

test('session generation combines type and missed-question filters', () => {
  const bank = makeBank();
  const questions = selectQuestions(bank, {
    topics: ['signals', 'quality'],
    types: ['term', 'order'],
    missed: ['signals-1', 'signals-3', 'quality-1', 'quality-2', 'nuclear-1'],
    count: 'all',
  }, seededRandom(42));
  assert.deepEqual(new Set(questions.map(q => q.id)), new Set(['signals-1', 'signals-3', 'quality-1']));
  assert.ok(questions.every(q => ['term', 'order'].includes(q.type)));
  assert.deepEqual(selectQuestions(bank, { topics: ['signals'], types: [], count: 10 }), []);
  assert.deepEqual(selectQuestions(bank, { topics: [], count: 10 }), []);
  assert.deepEqual(selectQuestions(bank, { topics: ['signals'], missed: [], count: 10 }), []);
});

test('session generation handles all, numeric counts, exhaustion, and sparse topics', () => {
  const bank = makeBank(4);
  assert.equal(selectQuestions(bank, { topics: ['quality'], count: 'all' }, seededRandom()).length, 4);
  assert.equal(selectQuestions(bank, { topics: ['quality'], count: '2' }, seededRandom()).length, 2);
  assert.deepEqual(selectQuestions(bank, { topics: ['quality'], count: 0 }), []);
  const sparse = [...makeBank(8).filter(q => q.topic === 'signals'), { id: 'only-quality', topic: 'quality', type: 'term', answer: 'Noise' }];
  const questions = selectQuestions(sparse, { topics: ['signals', 'quality', 'nuclear'], count: 6 }, seededRandom(3));
  assert.equal(questions.length, 6);
  assert.deepEqual(countsByTopic(questions), { signals: 5, quality: 1 });
  assert.equal(selectQuestions(sparse, { topics: ['signals', 'quality', 'nuclear'], count: 100 }, seededRandom()).length, 9);
});

test('mock exams deduplicate paired concepts while ordinary study can include both forms', () => {
  const bank = [
    ...fixtures,
    { id: 'quality-term', topic: 'quality', type: 'term', conceptId: 'quality-filter', answer: 'Low-pass filter' },
    { id: 'nuclear-unpaired', topic: 'nuclear', type: 'choice', answer: 'PET' },
    { id: 'nuclear-unpaired-2', topic: 'nuclear', type: 'term', answer: 'SPECT' },
  ];
  const topics = ['signals', 'quality', 'xray', 'nuclear'];
  const exam = selectQuestions(bank, { topics, count: 50, exam: true }, seededRandom(10));
  assert.equal(exam.length, 5);
  assert.equal(new Set(exam.map(q => q.conceptId || q.id)).size, exam.length);
  assert.ok(exam.some(q => q.id === 'nuclear-unpaired'));
  assert.ok(exam.some(q => q.id === 'nuclear-unpaired-2'));
  const study = selectQuestions(bank, { topics, count: 'all' }, seededRandom(10));
  assert.equal(study.length, bank.length);
  assert.ok(study.some(q => q.id === 'sig-definition'));
  assert.ok(study.some(q => q.id === 'sig-term'));
});

test('mock exams finish with all available unique concepts when selected topic pools are sparse', () => {
  const bank = fixtures.filter(q => ['signals', 'quality'].includes(q.topic));
  const exam = selectQuestions(bank, { topics: ['signals', 'quality', 'nuclear'], count: 20, exam: true }, seededRandom(4));
  assert.equal(exam.length, 2);
  assert.deepEqual(new Set(exam.map(q => q.topic)), new Set(['signals', 'quality']));
  assert.equal(new Set(exam.map(q => q.conceptId)).size, 2);
  const termOnly = selectQuestions(bank, { topics: ['signals', 'quality'], types: ['term'], count: 'all', exam: true }, seededRandom(4));
  assert.deepEqual(termOnly.map(q => q.id), ['sig-term']);
});

test('mock exams balance independent concepts when every topic has enough candidates', () => {
  const bank = makeBank();
  for (let seed = 1; seed <= 8; seed++) {
    const exam = selectQuestions(bank, { topics: ['signals', 'quality', 'xray', 'nuclear'], count: 12, exam: true }, seededRandom(seed));
    assert.equal(exam.length, 12);
    assert.deepEqual(countsByTopic(exam), { signals: 3, quality: 3, xray: 3, nuclear: 3 });
  }
});

test('recording a completed session preserves its input and records question and history stats', () => {
  const initial = emptyProgress();
  const now = new Date(2026, 9, 15, 10, 30);
  const session = {
    id: 'study-one', mode: 'study', topics: ['signals', 'quality', 'xray'],
    ids: ['sig-definition', 'quality-choice', 'xray-order'],
    responses: { 'sig-definition': fixtures[0].answer, 'quality-choice': 'High-pass filter', 'xray-order': ['Filtering', 'Backprojection'] },
  };
  const progress = recordSession(initial, session, fixtures, now);
  assert.deepEqual(initial, emptyProgress());
  assert.notStrictEqual(progress, initial);
  assert.deepEqual(progress.questions['sig-definition'], { attempts: 1, correct: 1, lastCorrect: true, lastSeen: now.toISOString() });
  assert.deepEqual(progress.questions['quality-choice'], { attempts: 1, correct: 0, lastCorrect: false, lastSeen: now.toISOString() });
  assert.deepEqual(progress.questions['xray-order'], { attempts: 1, correct: 0, lastCorrect: false, lastSeen: now.toISOString() });
  assert.deepEqual(progress.days, [localDate(now)]);
  assert.deepEqual(progress.sessions, [{ id: 'study-one', mode: 'study', total: 3, correct: 1, topics: session.topics, date: now.toISOString() }]);
  assert.deepEqual({ ...summarize(progress), streak: undefined }, { studied: 3, attempts: 3, accuracy: 33, missed: 2, streak: undefined });
});

test('recordSession is idempotent and subsequent sessions update accuracy and latest correctness', () => {
  const now = new Date(2026, 9, 15, 15);
  const firstSession = { id: 'first', mode: 'study', topics: ['quality'], ids: ['quality-choice'], responses: { 'quality-choice': 'High-pass filter' } };
  const first = recordSession(emptyProgress(), firstSession, fixtures, now);
  const duplicate = recordSession(first, { ...firstSession, responses: { 'quality-choice': 'Low-pass filter' } }, fixtures, new Date(2026, 9, 16, 15));
  assert.strictEqual(duplicate, first);
  const second = recordSession(first, { ...firstSession, id: 'second', mode: 'exam', responses: { 'quality-choice': 'Low-pass filter' } }, fixtures, new Date(2026, 9, 15, 16));
  assert.equal(second.questions['quality-choice'].attempts, 2);
  assert.equal(second.questions['quality-choice'].correct, 1);
  assert.equal(second.questions['quality-choice'].lastCorrect, true);
  assert.equal(second.days.length, 1, 'multiple sessions on one day must not create extra study days');
  assert.deepEqual(second.sessions.map(s => s.id), ['second', 'first']);
  assert.deepEqual({ ...summarize(second), streak: undefined }, { studied: 1, attempts: 2, accuracy: 50, missed: 0, streak: undefined });
  assert.equal(first.questions['quality-choice'].lastCorrect, false, 'a later session must not mutate prior progress');
});

test('unanswered exam items are recorded as incorrect attempts', () => {
  const session = { id: 'timeout', mode: 'exam', topics: ['signals'], ids: ['sig-term'], responses: {} };
  const progress = recordSession(emptyProgress(), session, fixtures, new Date(2026, 9, 15, 12));
  assert.equal(progress.questions['sig-term'].attempts, 1);
  assert.equal(progress.questions['sig-term'].correct, 0);
  assert.equal(progress.questions['sig-term'].lastCorrect, false);
  assert.equal(progress.sessions[0].total, 1);
  assert.equal(progress.sessions[0].correct, 0);
  assert.equal(summarize(progress).accuracy, 0);
});

test('session history remains bounded while cumulative question stats retain every attempt', () => {
  let progress = emptyProgress();
  for (let index = 0; index < 105; index++) {
    progress = recordSession(progress, { id: `session-${index}`, mode: 'study', topics: ['quality'], ids: ['quality-choice'], responses: { 'quality-choice': 'Low-pass filter' } }, fixtures, new Date(2026, 9, 15, 12));
  }
  assert.equal(progress.sessions.length, 100);
  assert.equal(progress.sessions[0].id, 'session-104');
  assert.equal(progress.sessions.at(-1).id, 'session-5');
  assert.equal(progress.questions['quality-choice'].attempts, 105);
  assert.equal(summarize(progress).accuracy, 100);
});

test('empty progress has no accuracy and each instance has independent collections', () => {
  const first = emptyProgress();
  const second = emptyProgress();
  first.days.push('2026-10-15');
  assert.deepEqual(second.days, []);
  const stats = summarize(second);
  assert.equal(stats.studied, 0);
  assert.equal(stats.attempts, 0);
  assert.equal(stats.accuracy, null);
  assert.equal(stats.missed, 0);
  assert.equal(stats.streak, 0);
});

test('study streak counts consecutive local calendar days through today or yesterday', () => {
  const now = new Date(2026, 9, 15, 23, 30);
  assert.equal(localDate(now), '2026-10-15');
  assert.equal(streak([], now), 0);
  assert.equal(streak(['2026-10-13', '2026-10-14', '2026-10-15'], now), 3);
  assert.equal(streak(['2026-10-12', '2026-10-13', '2026-10-14'], now), 3);
  assert.equal(streak(['2026-10-12', '2026-10-13'], now), 0);
  assert.equal(streak(['2026-10-12', '2026-10-14', '2026-10-15'], now), 2);
  assert.equal(streak(['2026-10-15', '2026-10-14', '2026-10-15'], now), 2);
  assert.equal(streak(['2026-10-16'], now), 0);
});

test('study streak works across month, year, and leap-day boundaries', () => {
  assert.equal(streak(['2026-12-30', '2026-12-31', '2027-01-01'], new Date(2027, 0, 1, 1)), 3);
  assert.equal(streak(['2024-02-28', '2024-02-29', '2024-03-01'], new Date(2024, 2, 1, 1)), 3);
  assert.equal(streak(['2026-09-29', '2026-09-30'], new Date(2026, 9, 1, 1)), 2);
});
