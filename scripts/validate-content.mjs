import { readFile } from 'node:fs/promises';
import { normalize, TYPES, TOPICS } from '../public/assets/core.js';
export async function validateContent() {
  const sources = JSON.parse(await readFile('content/sources.json', 'utf8'));
  const banks = await Promise.all(['signals-quality', 'xray', 'nuclear'].map(async name => JSON.parse(await readFile(`content/${name}.json`, 'utf8'))));
  const questions = banks.flat(), ids = new Set(), errors = [];
  for (const q of questions) {
    const fail = message => errors.push(`${q.id}: ${message}`);
    if (ids.has(q.id)) fail('duplicate ID'); ids.add(q.id);
    if (!TOPICS.some(t => t.id === q.topic)) fail('invalid topic');
    if (!TYPES[q.type]) fail('invalid type');
    if (typeof q.prompt !== 'string' || !q.prompt.trim()) fail('empty prompt');
    const source = sources.find(s => s.file === q.source?.file);
    const page = source?.pages.find(p => p.page === q.source?.page);
    if (!page) { fail('missing PDF/page'); continue; }
    if (!q.source.quote || !normalize(page.text).includes(normalize(q.source.quote))) fail('evidence is not verbatim on cited page');
    if (q.type === 'term' && !normalize(page.text).includes(normalize(q.prompt))) fail('term question definition is not verbatim on cited page');
    const answers = Array.isArray(q.answer) ? q.answer : [q.answer];
    for (const answer of answers) {
      if (!answer || !normalize(page.text).includes(normalize(answer))) fail(`answer is not verbatim on cited page: ${answer}`);
    }
    for (const alias of q.aliases || []) if (!normalize(page.text).includes(normalize(alias))) fail(`alias is not on slide: ${alias}`);
    if (['choice', 'definition'].includes(q.type)) {
      if (q.options?.length !== 4 || new Set(q.options.map(normalize)).size !== 4) fail('must have four distinct options');
      if (!q.options?.includes(q.answer)) fail('answer missing from choices');
      for (const option of q.options || []) if (!sources.some(s => s.pages.some(p => normalize(p.text).includes(normalize(option))))) fail(`choice is not found in slides: ${option}`);
    }
    if (q.type === 'term' && q.options) fail('term question should not have options');
    if (q.type === 'order' && (!Array.isArray(q.answer) || q.answer.length < 2 || new Set(q.answer).size !== q.answer.length)) fail('ordering needs at least two distinct steps');
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return { questions, sources };
}
if (process.argv[1]?.endsWith('validate-content.mjs')) {
  try { const { questions, sources } = await validateContent(); console.log(`Verified ${questions.length} questions against ${sources.reduce((n, s) => n + s.pageCount, 0)} PDF pages. All answers, choices, and evidence match slide text.`); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
