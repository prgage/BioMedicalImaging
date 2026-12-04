// Run locally after changing lecture PDFs or adding cited pages. Production
// builds use the checked-in images and do not require Poppler or new packages.
import { access, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { validateContent } from './validate-content.mjs';
import { slidePreviewHref } from '../public/assets/slides.js';

const { questions } = await validateContent();
const unique = new Map(questions.map(question => [slidePreviewHref(question.source), question.source]));
const missingOnly = process.argv.includes('--missing');
let rendered = 0;
for (const [href, source] of unique) {
  const target = `public${decodeURIComponent(href)}`;
  if (missingOnly) {
    try { await access(target); continue; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const output = target.replace(/\.jpg$/, '');
  await mkdir(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  const result = spawnSync('pdftoppm', ['-f', String(source.page), '-l', String(source.page), '-singlefile', '-scale-to', '1400', '-jpeg', '-jpegopt', 'quality=82,optimize=y', `lecture_note/${source.file}`, output], { encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(`Could not render ${source.file}, page ${source.page}. Install Poppler (pdftoppm) to regenerate previews.\n${result.error?.message || result.stderr}`);
  rendered++;
}
console.log(`Rendered ${rendered} cited slide previews in public/slides/.`);
