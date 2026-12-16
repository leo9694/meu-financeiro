(() => {
  const storeName = 'shares';
  const lifetime = 15 * 60_000;

  function withShareStore(work) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('zod-share-target', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(storeName, {keyPath:'id'});
        store.createIndex('expires', 'expires');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(storeName, 'readwrite');
        let result;
        tx.oncomplete = () => { db.close(); resolve(result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        work(tx.objectStore(storeName), value => { result = value; });
      };
    });
  }

  const chat = token => Response.redirect(new URL('/#agent?share=' + token, self.location.origin), 303);

  async function receive(request) {
    try {
      const form = await request.formData();
      const fields = ['title', 'text', 'url'].map(key => form.get(key))
        .filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
      const text = fields.reduce((draft, value) => draft.includes(value) ? draft : [draft, value].filter(Boolean).join('\n\n'), '').slice(0, 12000);
      const selected = form.getAll('files').filter(file => file instanceof File && file.size > 0);
      const copied = await Promise.allSettled(selected.slice(0, 4).map(async file =>
        new File([await file.arrayBuffer()], file.name, {type:file.type, lastModified:file.lastModified})
      ));
      const files = copied.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      if (!text && !files.length) return chat('unavailable');
      const id = crypto.randomUUID();
      const now = Date.now();
      await withShareStore(store => {
        store.index('expires').openKeyCursor(IDBKeyRange.upperBound(now)).onsuccess = event => {
          const cursor = event.target.result;
          if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
        };
        store.add({id, expires:now + lifetime, text, files, skipped:selected.length - files.length});
      });
      return chat(id);
    } catch {
      return chat('unavailable');
    }
  }

  self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/compartilhar') {
      const origin = event.request.headers.get('origin');
      event.respondWith(origin && origin !== 'null' && origin !== self.location.origin
        ? new Response('Origem inválida', {status:403}) : receive(event.request));
    }
  });

  self.addEventListener('message', event => {
    const data = event.data;
    const port = event.ports[0];
    if (!port || data?.type !== 'zod-take-share' || !/^[a-f0-9-]{36}$/i.test(data.id)) return;
    event.waitUntil(withShareStore((store, setResult) => {
      const request = store.get(data.id);
      request.onsuccess = () => {
        const share = request.result;
        if (!share) return;
        store.delete(data.id);
        if (share.expires > Date.now()) setResult({text:share.text, files:share.files, skipped:share.skipped});
      };
    }).then(share => port.postMessage(share ?? null), () => port.postMessage(null)));
  });
})();
