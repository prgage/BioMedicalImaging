export const ACCOUNT_KEY = 'lumen-account-v1';

// The access code is the credential. It is sent only in a request body or
// Authorization header, never in a URL, and kept on this device for resuming.
export class AccountSync {
  constructor({ storage, tabStorage, fetcher = globalThis.fetch.bind(globalThis), onChange = () => {}, onRestore = () => {} } = {}) {
    this.storage = storage;
    this.tabStorage = tabStorage;
    this.fetcher = fetcher;
    this.onChange = onChange;
    this.onRestore = onRestore;
    this.account = null;
    this.status = 'guest';
    this.available = null;
    this.conflict = null;
    this.sequence = 0;
    this.timer = null;
    this.saving = null;
    this.refreshing = null;
  }
  get connected() { return !!this.account; }
  get code() { return this.account?.code || ''; }
  changed(status) { this.status = status; this.onChange(this); }
  cache(forceShared = false) {
    let remembered = false;
    // Session storage isolates each tab's unsent edits and survives reloads.
    // Another tab can never replace this tab's offline recovery copy.
    for (const [storage, shared] of [[this.tabStorage, false], [this.storage, true]]) {
      if (!storage) continue;
      try {
        if (shared && !forceShared) {
          const other = JSON.parse(storage.getItem(ACCOUNT_KEY) || 'null');
          if (other && other.code !== this.account?.code) continue;
        }
        if (this.account) storage.setItem(ACCOUNT_KEY, JSON.stringify(this.account));
        else storage.removeItem(ACCOUNT_KEY);
        remembered = true;
      } catch { /* Try the other available recovery store. */ }
    }
    this.cacheFailed = !remembered;
  }
  restore() {
    for (const storage of [this.tabStorage, this.storage]) {
      try {
        const cached = JSON.parse(storage?.getItem(ACCOUNT_KEY) || 'null');
        if (cached?.signedOut) return null;
        if (cached?.code && Number.isInteger(cached.revision) && cached.snapshot?.progress && cached.snapshot?.settings) {
          this.account = cached;
          this.status = cached.dirty ? 'offline' : 'checking';
          try { this.tabStorage?.setItem(ACCOUNT_KEY, JSON.stringify(cached)); } catch { /* The shared recovery copy remains available. */ }
          return structuredClone(cached.snapshot);
        }
      } catch { /* Browser storage may be disabled. */ }
    }
    return null;
  }
  async request(method, body, code = this.code, keepalive = false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.fetcher('/api/account', {
        method, cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        keepalive,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(code ? { Authorization: `Bearer ${code}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      let data;
      try { data = await response.json(); } catch { throw new Error('Account service is unavailable. Your progress is saved on this device.'); }
      if (!response.ok) { const error = new Error(data.error || 'Could not connect. Please try again.'); error.status = response.status; error.data = data; throw error; }
      return data;
    } finally { clearTimeout(timeout); }
  }
  async connect(action, code, snapshot) {
    if (this.connected) throw new Error('Sign out before opening another account.');
    const data = await this.request('POST', action === 'create' ? { action, snapshot } : { action, code }, '');
    this.available = true;
    this.account = { code: data.code || code.trim(), revision: data.revision, snapshot: data.snapshot, dirty: false };
    this.sequence++;
    this.conflict = null;
    this.cache(true);
    this.onRestore(structuredClone(data.snapshot));
    this.changed('saved');
    return this.code;
  }
  save(snapshot) {
    if (!this.connected) return;
    if (JSON.stringify(snapshot) === JSON.stringify(this.account.snapshot)) return;
    this.account.snapshot = structuredClone(snapshot);
    this.account.dirty = true;
    this.sequence++;
    this.cache();
    clearTimeout(this.timer);
    if (!this.conflict) { this.changed('saving'); this.timer = setTimeout(() => this.flush(), 600); }
  }
  async flush(keepalive = false) {
    clearTimeout(this.timer);
    if (!this.connected || this.conflict) return false;
    if (this.saving) { await this.saving; return this.account?.dirty && !this.conflict ? this.flush(keepalive) : !this.account?.dirty; }
    if (!this.account.dirty) return true;
    const current = this.account, sequence = this.sequence;
    const body = { snapshot: structuredClone(current.snapshot), revision: current.revision };
    this.changed('saving');
    this.saving = (async () => {
      try {
        const data = await this.request('PUT', body, current.code, keepalive);
        if (this.account !== current) return false;
        current.revision = data.revision;
        current.dirty = sequence !== this.sequence;
        this.cache();
        this.changed(current.dirty ? 'saving' : 'saved');
        return true;
      } catch (error) {
        if (error.status === 409 && error.data?.snapshot) {
          // A pagehide save may reach the server while the next page reloads.
          // An identical server copy confirms that save already succeeded.
          if (JSON.stringify(error.data.snapshot) === JSON.stringify(body.snapshot)) {
            current.revision = error.data.revision;
            current.dirty = sequence !== this.sequence;
            this.cache();
            this.changed(current.dirty ? 'saving' : 'saved');
            return true;
          }
          this.conflict = { snapshot: error.data.snapshot, revision: error.data.revision };
          this.changed('conflict');
        } else this.changed(error.status === 401 ? 'auth-error' : 'offline');
        return false;
      } finally { this.saving = null; }
    })();
    const saved = await this.saving;
    if (saved && this.account?.dirty && !this.conflict) return this.flush(keepalive);
    return saved;
  }
  async refresh() {
    if (this.refreshing) return this.refreshing;
    if (this.saving) return this.saving;
    if (this.connected && this.account.dirty) return this.flush();
    if (this.conflict) return false;
    const current = this.account, sequence = this.sequence;
    this.refreshing = (async () => {
      try {
        const data = await this.request('GET', undefined, current?.code || '');
        if (!current) { this.available = data.available === true; this.onChange(this); return true; }
        if (this.account !== current) return false;
        this.available = true;
        if (sequence !== this.sequence) {
          if (data.revision > current.revision) { this.conflict = { snapshot: data.snapshot, revision: data.revision }; this.changed('conflict'); }
          return false;
        }
        if (data.revision > current.revision) {
          current.snapshot = data.snapshot;
          current.revision = data.revision;
          this.cache();
          this.onRestore(structuredClone(data.snapshot));
        }
        this.changed('saved');
        return true;
      } catch (error) {
        if (this.account !== current) return false;
        if (!current) { this.available = false; this.onChange(this); }
        else this.changed(error.status === 401 ? 'auth-error' : 'offline');
        return false;
      } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }
  async resolve(useRemote) {
    if (!this.conflict || !this.connected) return false;
    const remote = this.conflict;
    this.conflict = null;
    this.account.revision = remote.revision;
    this.sequence++;
    if (useRemote) {
      this.account.snapshot = remote.snapshot;
      this.account.dirty = false;
      this.cache();
      this.onRestore(structuredClone(remote.snapshot));
      this.changed('saved');
      return true;
    }
    this.account.dirty = true;
    this.cache();
    return this.flush();
  }
  async signOut() {
    if (!(await this.flush())) return false;
    clearTimeout(this.timer);
    const code = this.code;
    // Do not sign another tab's different account out of the shared store.
    try { const shared = JSON.parse(this.storage?.getItem(ACCOUNT_KEY) || 'null'); if (shared?.code === code) this.storage?.removeItem(ACCOUNT_KEY); } catch { /* Storage may be disabled. */ }
    this.account = null;
    this.conflict = null;
    this.sequence++;
    try { this.tabStorage?.setItem(ACCOUNT_KEY, JSON.stringify({ signedOut: true })); } catch { /* Storage may be disabled. */ }
    this.changed('guest');
    return true;
  }
}
