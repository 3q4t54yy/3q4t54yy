export type AssistantMode = 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'error';

export type MaleVoiceId = 'Charon' | 'Fenrir' | 'Puck';

export type AppTab = 'assistant' | 'documents' | 'features' | 'download';

export type SidePanelTab = 'chat' | 'settings' | 'bridge';

export interface SourceCitation {
  url: string;
  title?: string;
}

export interface ToolExecutionLog {
  id: string;
  name: string;
  label: string;
  status: 'completed' | 'pending_confirmation' | 'bridge_required' | 'failed';
  detail?: string;
  args?: Record<string, unknown>;
}

export interface SavedDocument {
  id: string;
  title: string;
  kind: 'document' | 'email_draft' | 'telegram_draft' | 'note';
  format: 'md' | 'txt' | 'html';
  content: string;
  recipient?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingConfirmation {
  id: string;
  actionType: 'windows_action' | 'send_message' | 'delete_file' | 'system_command';
  title: string;
  description: string;
  riskLevel: 'medium' | 'high';
  windowsCommand?: WindowsActionPayload;
  draftDocument?: SavedDocument;
  status: 'pending' | 'approved' | 'cancelled';
}

export interface WindowsActionPayload {
  action:
    | 'launch_app'
    | 'close_app'
    | 'open_url'
    | 'chrome_search'
    | 'create_folder'
    | 'create_file'
    | 'rename_file'
    | 'search_files'
    | 'open_document'
    | 'type_text'
    | 'manage_window'
    | 'volume_control'
    | 'media_control'
    | 'screenshot'
    | 'system_info'
    | 'delete_file'
    | 'click_screen'
    | 'scroll_screen'
    | 'press_hotkey'
    | 'telegram_send';
  target?: string;
  query?: string;
  path?: string;
  newName?: string;
  content?: string;
  text?: string;
  steps?: number;
  mediaAction?: 'play_pause' | 'next' | 'prev';
  volumeAction?: 'up' | 'down' | 'mute';
  windowAction?: 'minimize' | 'maximize' | 'restore' | 'close' | 'focus' | 'back';
  reuseExisting?: boolean;
  x?: number;
  y?: number;
  button?: 'left' | 'right';
  doubleClick?: boolean;
  direction?: 'up' | 'down';
  amount?: number;
  hotkey?: string;
  contact?: string;
  sendNow?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  sources?: SourceCitation[];
  toolLogs?: ToolExecutionLog[];
  documentsCreated?: SavedDocument[];
  pendingConfirmation?: PendingConfirmation;
  error?: boolean;
}

export interface BridgeHealth {
  connected: boolean;
  checking: boolean;
  version?: string;
  platform?: string;
  hostname?: string;
  cpuPercent?: number;
  ramPercent?: number;
  ramUsedGb?: number;
  ramTotalGb?: number;
  trayActive?: boolean;
  startupEnabled?: boolean;
  hotkey?: string;
  lastChecked?: string;
  error?: string;
}

export interface JarvisSettings {
  voice: MaleVoiceId;
  volume: number;
  speakerMuted: boolean;
  autoSpeak: boolean;
  continuousMode: boolean;
  backgroundMode: boolean;
  micPrivacyLocked: boolean;
  shortcut: 'Alt+J' | 'Ctrl+Space' | 'Ctrl+Shift+J';
  bridgeUrl: string;
  bridgeToken: string;
}

export interface PackageManifestItem {
  path: string;
  role: string;
  bytes: number;
}

export interface PackageInfo {
  name: string;
  version: string;
  releaseDate: string;
  filename: string;
  totalBytes: number;
  sha256: string;
  files: PackageManifestItem[];
  runtime: string;
  installerTool: string;
}

export interface LatestReleaseInfo {
  available: boolean;
  repoConfigured: boolean;
  repo?: string;
  version?: string;
  tagName?: string;
  releaseName?: string;
  assetName?: string;
  downloadUrl?: string;
  sizeBytes?: number;
  publishedAt?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  sha256?: string;
  reason?: string;
}

