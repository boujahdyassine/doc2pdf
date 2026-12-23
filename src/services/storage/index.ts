import {
  LocalStorageDocumentRepository,
  LocalStorageSettingsRepository,
} from './localStorageRepo';
import type { DocumentRepository, SettingsRepository } from './types';

/**
 * Single repository provider.
 * When adding a hosted database later (PostgreSQL, Supabase, Firebase, etc.),
 * swap these instances with your remote adapter implementations.
 */
export const settingsRepo: SettingsRepository = new LocalStorageSettingsRepository();
export const documentRepo: DocumentRepository = new LocalStorageDocumentRepository();
