import type {
  DocumentAssets,
  PageSource,
  SavedWorkspace,
} from '../../core/documentModel';
import { LocalStorageDocumentRepository } from './localStorageRepo';
import type { PersistedWorkspaceSnapshot, RichDocumentRepository } from './types';

const DB_NAME = 'foliomath-db';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_PAGES = 'pages';
const STORE_ASSETS = 'assets';
const WORKSPACE_META_KEY = 'workspace';
const LEGACY_ASSETS_KEY = 'foliomath:assets:v1';

interface StoredPageRecord {
  order: number;
  page: PageSource;
}

interface StoredAssetRecord {
  id: string;
  dataUrl: string;
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        db.createObjectStore(STORE_PAGES, { keyPath: 'page.id' });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
  });
}

function readAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error || new Error(`Failed to read ${storeName}.`));
  });
}

function readSingle<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error || new Error(`Failed to read key ${key}.`));
  });
}

function writeTransaction(
  db: IDBDatabase,
  storeNames: string[],
  work: (tx: IDBTransaction) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
    work(tx);
  });
}

function loadLegacyAssets(): DocumentAssets {
  try {
    const raw = window.localStorage.getItem(LEGACY_ASSETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DocumentAssets) : {};
  } catch {
    return {};
  }
}

function normalizeRestoredPage(page: PageSource): PageSource {
  // Never leave a page stuck in "converting" or "queued" after reload
  const safeStatus =
    page.status === 'converting' || page.status === 'queued'
      ? page.latex && page.latex.trim().length > 0
        ? 'done'
        : 'idle'
      : page.status;
  return {
    ...page,
    previewUrl: page.dataUrl || page.previewUrl,
    status: safeStatus,
    progress: safeStatus === 'done' ? 100 : 0,
    progressLabel: undefined,
    warnings: Array.isArray(page.warnings) ? page.warnings : [],
    illegibleCount: typeof page.illegibleCount === 'number' ? page.illegibleCount : 0,
  };
}

export class IndexedDbDocumentRepository implements RichDocumentRepository {
  private readonly fallback = new LocalStorageDocumentRepository();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private getDb(): Promise<IDBDatabase | null> {
    if (!hasIndexedDb()) return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = openDatabase().catch(() => null);
    }
    return this.dbPromise;
  }

  // Synchronous localStorage fallback (used only as fast cache/legacy compat)
  loadWorkspace(): SavedWorkspace | null {
    return this.fallback.loadWorkspace();
  }

  saveWorkspace(workspace: SavedWorkspace): void {
    this.fallback.saveWorkspace(workspace);
    void this.getDb().then((db) => {
      if (!db) return;
      return writeTransaction(db, [STORE_META], (tx) => {
        tx.objectStore(STORE_META).put(workspace, WORKSPACE_META_KEY);
      }).catch(() => {
        // Ignore silent background write error; localStorage still has text backup
      });
    });
  }

  clearWorkspace(): void {
    this.fallback.clearWorkspace();
  }

  async loadFullWorkspace(): Promise<PersistedWorkspaceSnapshot | null> {
    const db = await this.getDb();
    if (!db) {
      const legacy = this.fallback.loadWorkspace();
      const assets = loadLegacyAssets();
      if (!legacy && Object.keys(assets).length === 0) return null;
      return {
        documentTitle: legacy?.documentTitle || '',
        combinedSource: legacy?.combinedSource || '',
        warnings: legacy?.warnings || [],
        isDemoLoaded: legacy?.isDemoLoaded || false,
        updatedAt: legacy?.updatedAt || new Date().toISOString(),
        pages: [],
        assets,
      };
    }

    try {
      const [meta, pageRecords, assetRecords] = await Promise.all([
        readSingle<SavedWorkspace>(db, STORE_META, WORKSPACE_META_KEY),
        readAllFromStore<StoredPageRecord>(db, STORE_PAGES),
        readAllFromStore<StoredAssetRecord>(db, STORE_ASSETS),
      ]);

      const pages = pageRecords
        .filter((rec) => rec && rec.page && typeof rec.page.id === 'string')
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((rec) => normalizeRestoredPage(rec.page));

      const assets: DocumentAssets = {};
      for (const rec of assetRecords) {
        if (rec && typeof rec.id === 'string' && typeof rec.dataUrl === 'string') {
          assets[rec.id] = rec.dataUrl;
        }
      }

      // One-time migration from legacy localStorage if IndexedDB is empty
      if (!meta && pages.length === 0 && Object.keys(assets).length === 0) {
        const legacyWs = this.fallback.loadWorkspace();
        const legacyAssets = loadLegacyAssets();
        if (!legacyWs && Object.keys(legacyAssets).length === 0) {
          return null;
        }
        return {
          documentTitle: legacyWs?.documentTitle || '',
          combinedSource: legacyWs?.combinedSource || '',
          warnings: legacyWs?.warnings || [],
          isDemoLoaded: legacyWs?.isDemoLoaded || false,
          updatedAt: legacyWs?.updatedAt || new Date().toISOString(),
          pages: [],
          assets: legacyAssets,
        };
      }

      const fallbackWs = !meta ? this.fallback.loadWorkspace() : null;
      return {
        documentTitle: meta?.documentTitle ?? fallbackWs?.documentTitle ?? '',
        combinedSource: meta?.combinedSource ?? fallbackWs?.combinedSource ?? '',
        warnings: Array.isArray(meta?.warnings)
          ? meta!.warnings
          : fallbackWs?.warnings ?? [],
        isDemoLoaded: Boolean(meta?.isDemoLoaded ?? fallbackWs?.isDemoLoaded),
        updatedAt: meta?.updatedAt ?? fallbackWs?.updatedAt ?? new Date().toISOString(),
        pages,
        assets,
      };
    } catch {
      const legacy = this.fallback.loadWorkspace();
      const assets = loadLegacyAssets();
      if (!legacy && Object.keys(assets).length === 0) return null;
      return {
        documentTitle: legacy?.documentTitle || '',
        combinedSource: legacy?.combinedSource || '',
        warnings: legacy?.warnings || [],
        isDemoLoaded: legacy?.isDemoLoaded || false,
        updatedAt: legacy?.updatedAt || new Date().toISOString(),
        pages: [],
        assets,
      };
    }
  }

  async saveFullWorkspace(snapshot: PersistedWorkspaceSnapshot): Promise<void> {
    const meta: SavedWorkspace = {
      documentTitle: snapshot.documentTitle,
      combinedSource: snapshot.combinedSource,
      warnings: snapshot.warnings,
      isDemoLoaded: snapshot.isDemoLoaded,
      updatedAt: snapshot.updatedAt,
    };
    this.fallback.saveWorkspace(meta);

    const db = await this.getDb();
    if (!db) return;

    await writeTransaction(db, [STORE_META, STORE_PAGES, STORE_ASSETS], (tx) => {
      tx.objectStore(STORE_META).put(meta, WORKSPACE_META_KEY);

      const pageStore = tx.objectStore(STORE_PAGES);
      pageStore.clear();
      snapshot.pages.forEach((page, order) => {
        pageStore.put({ order, page } satisfies StoredPageRecord);
      });

      const assetStore = tx.objectStore(STORE_ASSETS);
      assetStore.clear();
      for (const [id, dataUrl] of Object.entries(snapshot.assets)) {
        if (typeof dataUrl === 'string' && dataUrl.length > 0) {
          assetStore.put({ id, dataUrl } satisfies StoredAssetRecord);
        }
      }
    });
  }

  async savePages(pages: PageSource[]): Promise<void> {
    const db = await this.getDb();
    if (!db) return;
    await writeTransaction(db, [STORE_PAGES], (tx) => {
      const pageStore = tx.objectStore(STORE_PAGES);
      pageStore.clear();
      pages.forEach((page, order) => {
        pageStore.put({ order, page } satisfies StoredPageRecord);
      });
    });
  }

  async saveAssets(assets: DocumentAssets): Promise<void> {
    const db = await this.getDb();
    if (!db) return;
    await writeTransaction(db, [STORE_ASSETS], (tx) => {
      const assetStore = tx.objectStore(STORE_ASSETS);
      assetStore.clear();
      for (const [id, dataUrl] of Object.entries(assets)) {
        if (typeof dataUrl === 'string' && dataUrl.length > 0) {
          assetStore.put({ id, dataUrl } satisfies StoredAssetRecord);
        }
      }
    });
  }

  async clearFullWorkspace(): Promise<void> {
    this.fallback.clearWorkspace();
    try {
      window.localStorage.removeItem(LEGACY_ASSETS_KEY);
    } catch {
      // ignore
    }
    const db = await this.getDb();
    if (!db) return;
    await writeTransaction(db, [STORE_META, STORE_PAGES, STORE_ASSETS], (tx) => {
      tx.objectStore(STORE_META).delete(WORKSPACE_META_KEY);
      tx.objectStore(STORE_PAGES).clear();
      tx.objectStore(STORE_ASSETS).clear();
    });
  }
}
