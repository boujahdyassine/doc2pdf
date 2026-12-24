import type { AppSettings, SavedWorkspace } from '../../core/documentModel';

/**
 * Storage repository interfaces designed so a remote database adapter
 * (e.g. PostgreSQL, Supabase, or Firebase Firestore) can replace localStorage
 * without changing any UI component or conversion logic.
 */
export interface SettingsRepository {
  loadSettings(): AppSettings;
  saveSettings(settings: AppSettings): void;
  clearApiKey(): AppSettings;
  clearStyleExample(): AppSettings;
  resetPreferencesKeepApiKey(): AppSettings;
}

export interface DocumentRepository {
  loadWorkspace(): SavedWorkspace | null;
  saveWorkspace(workspace: SavedWorkspace): void;
  clearWorkspace(): void;
}
