import { readFile } from 'node:fs/promises';
import { EXAM_TYPES, TOPICS, normalize, normalizeFormula, sourceExam } from '../public/assets/core.js';

const nonempty = value => typeof value === 'string' && value.trim().length > 0;

export async function validateContent() {
  const [sources, ...banks] = await Promise.all(['sources', 'signals-quality', 'xray', 'nuclear', 'final'].map(async name => JSON.parse(await readFile(`content/${name}.json`, 'utf8'))));
  const questions = banks.flat();
  const ids = new Set();
  const errors = [];
  const midtermPages = sources.filter(source => sourceExam(source.file) === 'midterm').flatMap(source => source.pages.map(page => normalize(page.text)));
  for (const q of questions) {
    const fail = message => errors.push(`${q.id}: ${message}`);
    if (!nonempty(q.id) || ids.has(q.id)) fail('missing or duplicate ID');
    ids.add(q.id);
    const exam = TOPICS.find(topic => topic.id === q.topic)?.exam;
    if (!exam) fail('invalid topic');
    if (!EXAM_TYPES[exam]?.includes(q.type)) fail('invalid type for the exam');
    if (!nonempty(q.prompt)) fail('empty prompt');
    const source = sources.find(s => s.file === q.source?.file);
    const page = source?.pages.find(p => p.page === q.source?.page);
    if (!page) { fail('missing PDF/page'); continue; }
    if (sourceExam(source.file) !== exam) fail('cited PDF belongs to a different exam');
    const pageText = normalize(page.text);
    if (!nonempty(q.source.quote) || !pageText.includes(normalize(q.source.quote))) fail('evidence is not verbatim on cited page');
    const answers = q.type === 'order' && Array.isArray(q.answer) ? q.answer : [q.answer];
    const aliases = Array.isArray(q.aliases) ? q.aliases : [];
    if (!answers.every(nonempty)) fail('empty or invalid answer');
    if (q.aliases !== undefined && (!Array.isArray(q.aliases) || !aliases.every(nonempty) || !['term', 'formula'].includes(q.type))) fail('invalid accepted answers');
    if (q.explanation !== undefined && !nonempty(q.explanation)) fail('invalid explanation');
    if (['formula', 'calculation'].includes(q.type) && !nonempty(q.explanation)) fail('worked explanation is required');
    if (q.type === 'formula' && ![q.answer, ...aliases].every(answer => normalizeFormula(answer))) fail('empty normalized formula');
    if (q.type === 'calculation' && (!Number.isFinite(q.value) || !Number.isFinite(q.tolerance) || q.tolerance < 0 || (q.unit !== undefined && !nonempty(q.unit)))) {
      fail('calculation requires a finite value and a nonnegative tolerance; any unit must be nonempty');
    }
    if (['choice', 'definition'].includes(q.type)) {
      const options = Array.isArray(q.options) ? q.options : [];
      if (options.length !== 4 || !options.every(nonempty) || new Set(options.map(normalize)).size !== 4) fail('must have four distinct options');
      if (!options.includes(q.answer)) fail('answer missing from choices');
      if (exam === 'midterm') {
        for (const option of options) if (!midtermPages.some(text => text.includes(normalize(option)))) fail(`choice is not found in Midterm slides: ${option}`);
      }
    } else if (q.options !== undefined) {
      fail('only choice and definition questions should have options');
    }
    if (q.type === 'order' && (!Array.isArray(q.answer) || answers.length < 2 || new Set(answers.map(normalize)).size !== answers.length)) {
      fail('ordering needs at least two distinct steps');
    }
    if (exam === 'midterm') {
      if (q.type === 'term' && !pageText.includes(normalize(q.prompt))) fail('term question definition is not verbatim on cited page');
      for (const answer of answers) if (!pageText.includes(normalize(answer))) fail(`answer is not verbatim on cited page: ${answer}`);
      for (const alias of aliases) if (!pageText.includes(normalize(alias))) fail(`alias is not on slide: ${alias}`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return { questions, sources };
}
if (process.argv[1]?.endsWith('validate-content.mjs')) {
  try {
    const { questions, sources } = await validateContent();
    console.log(`Validated ${questions.length} questions and their evidence across ${sources.reduce((n, s) => n + s.pageCount, 0)} PDF pages.`);
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
