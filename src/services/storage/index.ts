import { IndexedDbDocumentRepository } from './indexedDbRepo';
import { LocalStorageSettingsRepository } from './localStorageRepo';
import type { RichDocumentRepository, SettingsRepository } from './types';

/**
 * Default client-side repositories (localStorage for small settings,
 * IndexedDB for photos, crops, assets, and workspace documents).
 */
export const settingsRepo: SettingsRepository = new LocalStorageSettingsRepository();
export const documentRepo: RichDocumentRepository = new IndexedDbDocumentRepository();
