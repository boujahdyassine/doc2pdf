import type {
  AppSettings,
  DocumentAssets,
  PageSource,
  SavedWorkspace,
} from '../../core/documentModel';

/**
 * Storage repository interfaces designed so a remote database adapter
 * (e.g. PostgreSQL, Supabase, or Firebase Firestore) can replace localStorage/IndexedDB
 * without changing any UI component or conversion logic.
 */
export interface SettingsRepository {
  loadSettings(): AppSettings;
  saveSettings(settings: AppSettings): void;
  clearApiKey(): AppSettings;
  clearStyleExample(): AppSettings;
  resetPreferencesKeepApiKey(): AppSettings;
}

export interface PersistedWorkspaceSnapshot extends SavedWorkspace {
  pages: PageSource[];
  assets: DocumentAssets;
}

export interface DocumentRepository {
  loadWorkspace(): SavedWorkspace | null;
  saveWorkspace(workspace: SavedWorkspace): void;
  clearWorkspace(): void;
}

export interface RichDocumentRepository extends DocumentRepository {
  loadFullWorkspace(): Promise<PersistedWorkspaceSnapshot | null>;
  saveFullWorkspace(snapshot: PersistedWorkspaceSnapshot): Promise<void>;
  savePages(pages: PageSource[]): Promise<void>;
  saveAssets(assets: DocumentAssets): Promise<void>;
  clearFullWorkspace(): Promise<void>;
}
