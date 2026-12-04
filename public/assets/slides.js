// Match the visible Symbol-font characters in the original PDFs.
const symbols = { '\uf0e8': '→', '\uf0e0': '→', '\uf071': 'θ', '\uf072': 'ρ', '\uf0d7': '×', '\uf0ad': '↑', '\uf0af': '↓', '\uf0b5': '∝', '\uf074': 'τ', '\uf067': 'γ', '\uf0b0': '°', '\uf02d': '−' };
export const escapeSlideText = value => String(value ?? '').replace(/[\uf020-\uf0ff]/g, character => symbols[character] ?? character).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const escape = escapeSlideText;
const linkIcon = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3h7v7m0-7L10 14"/><path d="M10 4H4v16h16v-6"/></svg>';

// The checked-in previews keep slide review fast and usable on mobile browsers
// that cannot display a PDF inline. The complete original deck stays available.
export const slidePreviewHref = source => `/slides/${encodeURIComponent(source.file.replace(/\.pdf$/i, ''))}/page-${source.page}.jpg`;

export function sourceCard(source, { title }) {
  const preview = slidePreviewHref(source);
  const original = `/lecture_note/${encodeURIComponent(source.file)}#page=${source.page}`;
  return `<section class="slide-review" aria-label="Lecture slide for this answer"><div class="slide-review-heading"><div><span class="eyebrow">CHECK THE ORIGINAL SLIDE</span><h2>${escape(title)}</h2></div><span class="slide-review-page">PDF page ${source.page}</span></div><a class="slide-preview" href="${preview}" target="_blank" rel="noopener" aria-label="Enlarge ${escape(title)}, PDF page ${source.page} (opens in a new tab)"><img src="${preview}" alt="${escape(title)}, PDF page ${source.page}. The answer and cited slide wording are provided alongside this image." decoding="async"><span class="slide-preview-enlarge">Tap to enlarge ${linkIcon}</span></a><div class="slide-review-footer"><details class="slide-evidence"><summary>Read the cited slide text</summary><blockquote>${escape(source.quote)}</blockquote></details><a class="text-button" href="${original}" target="_blank" rel="noopener">Open full lecture · page ${source.page} ${linkIcon}</a></div></section>`;
}
