import { buildBookHtml, normalizeText, upsertSection, type PraxisBook } from '../components/praxis';

// Klassenavnene er hashede CSS-moduler, så der matches på den faste del af navnet.
const CONTENT_SELECTOR = '[class*="_LayoutWebbook__children_"] > [class*="_Animation_"]';
const REMOVE_SELECTOR =
  'script, style, button, dialog, svg, input, [class*="_PageProgressBar_"], [class*="no-print"], [class*="NotLoggedIn"], [class*="SelectionMenu"], [class*="FocusMode"]';
const NEXT_SELECTOR = '[class*="_PageProgressBar_"] a[href]';
// Fremdriftslinjens skyder går fra 0 til sidste side i læserækkefølgen
const RANGE_SELECTOR = '[class*="_PageProgressBar_"] input[type=range]';
const POLL_MS = 1500;
const STUCK_POLLS = 7;
// Egen loftsgrænse for en gemt bog (tekst og billedadresser, ikke billederne selv)
const MAX_BOOK_BYTES = 20 * 1024 * 1024;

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
    // Auto-bladr: stier besøgt i denne kørsel, og den side der allerede er scrollet
    let autoVisited: Set<string> | undefined;
    let scrolledPath = '';
    let waitPath = '';
    let waitPolls = 0;
    let lastSaved = { path: '', html: '' };
    let full = false;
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
    const autoBtn = document.createElement('button');
    const clearBtn = document.createElement('button');
    clearBtn.textContent = 'Ryd';
    for (const b of [saveBtn, autoBtn, clearBtn]) {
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
      const range = document.querySelector<HTMLInputElement>(RANGE_SELECTOR);
      const count = range?.max ? `${n} af ${Number(range.max) + 1}` : `${n}`;
      saveBtn.textContent = `Gem bog som PDF (${count} afsnit)${full ? ' – 20 MB-grænsen er nået' : ''}`;
      autoBtn.textContent = autoVisited ? 'Stop auto-bladr' : 'Auto-bladr';
      bar.style.display = n > 0 || document.querySelector(CONTENT_SELECTOR) ? 'flex' : 'none';
    };

    /** Gemmer den viste side; true når den er gemt og uændret. */
    const capture = async (): Promise<boolean> => {
      if (!book) {
        return false;
      }
      const node = document.querySelector(CONTENT_SELECTOR);
      const title = document.title.split(' - ')[0].trim();
      if (!node || !title) {
        return false;
      }
      waitPolls = waitPath === location.pathname ? waitPolls + 1 : 0;
      waitPath = location.pathname;
      // Under sideskift står den gamle tekst under den nye adresse: gem først, når titlen
      // passer til indholdet, og indholdet har været uændret i to aflæsninger.
      // Nødudgang hvis overskriften er skrevet anderledes end titlen: efter ca. 10 s
      // godtages indhold, der ikke er den forrige sides.
      const html = cleanContent(node);
      const titleMatches = normalizeText(node.textContent).includes(normalizeText(title));
      if (
        !titleMatches &&
        (waitPolls < STUCK_POLLS || (lastSaved.path !== location.pathname && html === lastSaved.html))
      ) {
        return false;
      }
      const stamp = location.pathname + '\n' + html;
      if (stamp !== candidate) {
        candidate = stamp;
        return false;
      }
      const existing = book.sections.find((s) => s.path === location.pathname);
      if (existing?.html !== html) {
        const updated = upsertSection(book, { path: location.pathname, title, html });
        if (new Blob([JSON.stringify(updated)]).size > MAX_BOOK_BYTES) {
          full = true;
          stopAuto();
          return false;
        }
        book = updated;
        await browser.storage.local.set({ [key]: book });
      }
      lastSaved = { path: location.pathname, html };
      return true;
    };

    const stopAuto = () => {
      autoVisited = undefined;
      render();
    };

    /** Når siden er gemt: scroll til bunden, og ved næste aflæsning (uændret) klik videre. */
    const autoStep = (saved: boolean) => {
      if (!autoVisited || !saved) {
        return;
      }
      const path = location.pathname;
      autoVisited.add(path);
      if (scrolledPath !== path) {
        scrolledPath = path;
        window.scrollTo({ top: document.documentElement.scrollHeight });
        return;
      }
      // Sidste link i fremdriftslinjen er næste-pilen; på sidste side peger det tilbage
      const links = document.querySelectorAll<HTMLAnchorElement>(NEXT_SELECTOR);
      const next = links[links.length - 1] as HTMLAnchorElement | undefined;
      const nextPath = next ? new URL(next.href).pathname : '';
      if (!next || autoVisited.has(nextPath)) {
        stopAuto();
        return;
      }
      window.scrollTo({ top: 0 });
      next.click();
    };

    autoBtn.addEventListener('click', () => {
      autoVisited = autoVisited ? undefined : new Set<string>();
      scrolledPath = '';
      render();
    });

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
      full = false;
      browser.storage.local.remove(key).then(render).catch(logError);
    });

    load()
      .then(() => {
        render();
        setInterval(() => {
          capture()
            .then((saved) => {
              render();
              autoStep(saved);
            })
            .catch((e: unknown) => {
              stopAuto();
              logError(e);
            });
        }, POLL_MS);
      })
      .catch(logError);
  },
});
