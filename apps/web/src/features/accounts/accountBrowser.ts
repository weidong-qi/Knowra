interface BrowserLogin {
  id: string;
  generation: number;
}

// 同源标签页共享读写事务，首次登录与退出时不会各自生成独立的浏览器身份。
export function accountBrowserScope(signingOut = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new Error('无法读取浏览器登录状态，请允许站点存储后重试。'));
    const open = indexedDB.open('knowra-account-auth', 1);
    open.onerror = unavailable;
    open.onupgradeneeded = () => open.result.createObjectStore('browser');
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('browser', 'readwrite');
      const store = transaction.objectStore('browser');
      const read = store.get('scope');
      let current: BrowserLogin;
      read.onsuccess = () => {
        const stored = read.result as BrowserLogin | undefined;
        current = stored ?? { id: crypto.randomUUID(), generation: 0 };
        if (signingOut) store.put({ ...current, generation: current.generation + 1 }, 'scope');
        else if (!stored) store.put(current, 'scope');
      };
      transaction.oncomplete = () => {
        db.close();
        resolve(`${current.id}:${current.generation}`);
      };
      transaction.onabort = () => {
        db.close();
        unavailable();
      };
    };
  });
}
