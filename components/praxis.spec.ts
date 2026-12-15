import { describe, expect, it } from 'vitest';

import { buildBookHtml, normalizeText, upsertSection, type PraxisBook } from './praxis';

const empty: PraxisBook = { title: 'Bog', sections: [] };

describe('upsertSection', () => {
  it('lægger nye afsnit sidst og opdaterer et genbesøgt afsnit på sin plads', () => {
    let book = upsertSection(empty, { path: '/1', title: 'A', html: 'a' });
    book = upsertSection(book, { path: '/2', title: 'B', html: 'b' });
    book = upsertSection(book, { path: '/1', title: 'A', html: 'a2' });
    expect(book.sections.map((s) => `${s.path}:${s.html}`)).toEqual(['/1:a2', '/2:b']);
    expect(empty.sections).toHaveLength(0);
  });
});

describe('normalizeText', () => {
  it('ensretter dobbelte mellemrum, hårde mellemrum og bløde bindestreger', () => {
    const page = 'Andre anlæg på ejendommen  eller på nabo­ejendomme';
    expect(normalizeText(page)).toContain(normalizeText('Andre anlæg på ejendommen eller på naboejendomme'));
  });
});

describe('buildBookHtml', () => {
  it('escaper titlen og bevarer afsnitsrækkefølgen', () => {
    const html = buildBookHtml({
      title: 'Rør & <brønde>',
      sections: [
        { path: '/1', title: 'A', html: '<p>første</p>' },
        { path: '/2', title: 'B', html: '<p>anden</p>' },
      ],
    });
    expect(html).toContain('<title>Rør &#38; &#60;brønde&#62;</title>');
    expect(html.indexOf('første')).toBeLessThan(html.indexOf('anden'));
  });
});
