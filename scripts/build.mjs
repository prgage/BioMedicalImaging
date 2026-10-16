import { mkdir, writeFile, copyFile, access } from 'node:fs/promises';
import { validateContent } from './validate-content.mjs';
import { slidePreviewHref } from '../public/assets/slides.js';
const { questions, sources } = await validateContent();
await Promise.all([...new Set(questions.map(question => slidePreviewHref(question.source)))].map(async href => {
  try { await access(`public${decodeURIComponent(href)}`); }
  catch { throw new Error(`Missing slide preview: ${href}. Run node scripts/render-slides.mjs with Poppler installed.`); }
}));
await mkdir('public/data', { recursive: true });
await mkdir('public/lecture_note', { recursive: true });
await writeFile('public/data/questions.json', JSON.stringify(questions));
await writeFile('public/data/sources.json', JSON.stringify(sources.map(({ pages, ...source }) => ({ ...source, title: source.file.replace(/_\d{6}_\d{6}\.pdf$/, '').replaceAll('_', ' ') }))));
await Promise.all(sources.map(source => copyFile(`lecture_note/${source.file}`, `public/lecture_note/${source.file}`)));
console.log(`Built Lumen: ${questions.length} verified questions, ${sources.length} lecture PDFs. Static output: public/`);
