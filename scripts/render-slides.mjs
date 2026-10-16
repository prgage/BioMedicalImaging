// Run locally after changing lecture PDFs or adding cited pages. Production
// builds use the checked-in images and do not require Poppler or new packages.
import { mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { validateContent } from './validate-content.mjs';
import { slidePreviewHref } from '../public/assets/slides.js';

const { questions } = await validateContent();
const unique = new Map(questions.map(question => [slidePreviewHref(question.source), question.source]));
for (const [href, source] of unique) {
  const output = `public${decodeURIComponent(href)}`.replace(/\.jpg$/, '');
  await mkdir(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  const result = spawnSync('pdftoppm', ['-f', String(source.page), '-l', String(source.page), '-singlefile', '-scale-to', '1400', '-jpeg', '-jpegopt', 'quality=82,optimize=y', `lecture_note/${source.file}`, output], { encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(`Could not render ${source.file}, page ${source.page}. Install Poppler (pdftoppm) to regenerate previews.\n${result.error?.message || result.stderr}`);
}
console.log(`Rendered ${unique.size} cited slide previews in public/slides/.`);
