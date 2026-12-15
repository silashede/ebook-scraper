import { buildBookHtml, upsertSection, type PraxisBook } from '../components/praxis';

// Klassenavnene er hashede CSS-moduler, så der matches på den faste del af navnet.
const CONTENT_SELECTOR = '[class*="_LayoutWebbook__children_"] > [class*="_Animation_"]';
const REMOVE_SELECTOR =
  'script, style, button, dialog, svg, [class*="no-print"], [class*="NotLoggedIn"], [class*="SelectionMenu"], [class*="FocusMode"]';
const POLL_MS = 1500;

function cleanContent(node: Element): string {
  const clone = node.cloneNode(true) as Element;
  // Kopiér billedadressen før noget fjernes, så billederne ikke bliver forskudt
  const live = [...node.querySelectorAll('img')];
  clone.querySelectorAll('img').forEach((img, i) => {
    img.src = live[i].currentSrc || img.src;
  });
  clone.querySelectorAll(REMOVE_SELECTOR).forEach((e) => e.remove());
  const seen = new Set<string>();
  clone.querySelectorAll('img').forEach((img) => {
    // Siden har hvert billede to gange (visning + forstørrelse)
    if (!img.src || seen.has(img.src)) {
      img.remove();
      return;
    }
    seen.add(img.src);
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.removeAttribute('loading');
  });
  clone.querySelectorAll('*').forEach((e) => {
    for (const a of [...e.attributes]) {
      if (a.name.startsWith('on') || a.name === 'class' || a.name === 'style') {
        e.removeAttribute(a.name);
      }
    }
  });
  return clone.innerHTML;
}

export default defineContentScript({
  matches: ['*://*.praxis.dk/*'],
  main() {
    const key = `praxis:${location.hostname}`;
    let book: PraxisBook | undefined;
    let candidate = '';
    // Fx 'Fællessystemet - Kloakmesterarbejde - en håndbog - Praxis'
    const bookTitle = () => document.title.split(' - ').slice(1, -1).join(' - ') || location.hostname;
    const logError = (e: unknown) => console.error('Praxis:', e);

    const load = async () => {
      const stored = (await browser.storage.local.get(key))[key] as PraxisBook | undefined;
      book = stored ?? { title: bookTitle(), sections: [] };
    };

    const bar = document.createElement('div');
    bar.className = 'no-print';
    bar.style.cssText =
      'position:fixed;left:80px;bottom:16px;z-index:2147483647;display:none;gap:8px;font:14px Arial,sans-serif';
    const saveBtn = document.createElement('button');
    const clearBtn = document.createElement('button');
    clearBtn.textContent = 'Ryd';
    for (const b of [saveBtn, clearBtn]) {
      b.style.cssText =
        'padding:8px 12px;border-radius:6px;border:1px solid #f45752;background:#fff;color:#c0302b;cursor:pointer';
      bar.append(b);
    }
    saveBtn.style.background = '#f45752';
    saveBtn.style.color = '#fff';
    saveBtn.title = 'Bladr gennem bogen fra start med næste-pilen; hvert afsnit gemmes undervejs.';
    document.body.append(bar);

    const render = () => {
      const n = book?.sections.length ?? 0;
      saveBtn.textContent = `Gem bog som PDF (${n} afsnit)`;
      bar.style.display = n > 0 || document.querySelector(CONTENT_SELECTOR) ? 'flex' : 'none';
    };

    const capture = async () => {
      if (!book) {
        return;
      }
      const node = document.querySelector(CONTENT_SELECTOR);
      const title = document.title.split(' - ')[0].trim();
      // Under sideskift står den gamle tekst under den nye adresse: gem først, når titlen
      // passer til indholdet, og indholdet har været uændret i to aflæsninger.
      if (!node || !title || !node.textContent.includes(title)) {
        return;
      }
      const html = cleanContent(node);
      const stamp = location.pathname + '\n' + html;
      if (stamp !== candidate) {
        candidate = stamp;
        return;
      }
      const existing = book.sections.find((s) => s.path === location.pathname);
      if (existing?.html === html) {
        return;
      }
      book = upsertSection(book, { path: location.pathname, title, html });
      await browser.storage.local.set({ [key]: book });
    };

    saveBtn.addEventListener('click', () => {
      if (!book?.sections.length) {
        return;
      }
      const w = window.open('', '_blank');
      if (!w) {
        saveBtn.textContent = 'Tillad pop op-vinduer for siden og prøv igen';
        return;
      }
      w.document.open();
      w.document.write(buildBookHtml(book));
      w.document.close();
      const pending = [...w.document.images]
        .filter((img) => !img.complete)
        .map(
          (img) =>
            new Promise((done) => {
              img.addEventListener('load', done);
              img.addEventListener('error', done);
            }),
        );
      Promise.all(pending)
        .then(() => {
          w.focus();
          w.print();
        })
        .catch(logError);
    });

    clearBtn.addEventListener('click', () => {
      book = { title: bookTitle(), sections: [] };
      candidate = '';
      browser.storage.local.remove(key).then(render).catch(logError);
    });

    load()
      .then(() => {
        render();
        setInterval(() => {
          capture().then(render).catch(logError);
        }, POLL_MS);
      })
      .catch(logError);
  },
});
