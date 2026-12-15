// Praxis i-bøger (fx kloakmesterarbejde.praxis.dk) er HTML-sider, ikke sidebilleder,
// så de samles som tekst og billeder og gemmes som PDF med browserens udskriv.

export type PraxisSection = { path: string; title: string; html: string };
export type PraxisBook = { title: string; sections: PraxisSection[] };

/** Nyt afsnit lægges sidst; et afsnit man vender tilbage til, opdateres på sin plads. */
export function upsertSection(book: PraxisBook, section: PraxisSection): PraxisBook {
  const i = book.sections.findIndex((s) => s.path === section.path);
  const sections = [...book.sections];
  if (i === -1) {
    sections.push(section);
  } else {
    sections[i] = section;
  }
  return { ...book, sections };
}

/** Til sammenligning af overskrifter: siden har fx dobbelte mellemrum og bløde bindestreger. */
export function normalizeText(text: string): string {
  return text
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function buildBookHtml(book: PraxisBook): string {
  const body = book.sections.map((s) => `<section class="afsnit">${s.html}</section>`).join('\n');
  return `<!DOCTYPE html>
<html lang="da"><head><meta charset="utf-8"><title>${escapeHtml(book.title)}</title>
<style>
  body { font-family: Georgia, serif; max-width: 46em; margin: 2em auto; padding: 0 1em; line-height: 1.5; color: #111; }
  h1, h2, h3, h4 { font-family: Arial, sans-serif; line-height: 1.2; }
  img { max-width: 100%; height: auto; display: block; margin: 1em auto; page-break-inside: avoid; }
  figure { margin: 1em 0; page-break-inside: avoid; }
  table { border-collapse: collapse; } td, th { border: 1px solid #999; padding: 0.3em 0.5em; }
  .afsnit + .afsnit { page-break-before: always; }
</style></head>
<body><h1>${escapeHtml(book.title)}</h1>
${body}
</body></html>`;
}
