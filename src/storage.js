const STORAGE_KEY = "figfeast.mvp.state";

export const DEFAULT_SETTINGS = {
  backupFolderPath: "",
  downloadsFolderPath: "",
  preferredBrowser: "system",
  perFileTimeoutMinutes: 10,
  autoOpenNextFile: true,
  keepOriginalDownloadedFile: false,
  autoLockEnabled: true,
  autoLockMinutes: 5,
  theme: "system",
  figmaRedirectUri: "",
  figmaTeamId: "1573351267759098563",
  queueDelayMode: "off"
};

export function createInitialState() {
  return {
    onboarded: false,
    settings: { ...DEFAULT_SETTINGS },
    files: [],
    queueItems: [],
    backupAttempts: [],
    currentBackupFileId: null,
    lastRequestedOpenUrl: "",
    figmaAuth: {
      status: "not_connected",
      authUrl: "",
      lastAuthState: "",
      pendingCodeReceivedAt: "",
      errorMessage: "",
      user: null
    },
    figmaDiscovery: {
      projects: [],
      projectFiles: {},
      loadedTeamId: "",
      selectedProjectId: "",
      isLoading: false,
      isCountingFiles: false,
      errorMessage: ""
    },
    figmaPreview: {
      isOpen: false,
      url: "",
      title: ""
    },
    backupBrowser: {
      status: "not_connected",
      errorMessage: ""
    },
    logs: []
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const savedState = JSON.parse(raw);
    const state = {
      ...createInitialState(),
      ...savedState,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(savedState.settings || {}),
        figmaTeamId: "1573351267759098563"
      }
    };

    // One-time reset: clear backup tracking data while preserving auth & settings.
    if (!savedState._resetBackupData_v1) {
      const reset = {
        ...state,
        files: [],
        queueItems: [],
        backupAttempts: [],
        currentBackupFileId: null,
        logs: [],
        _resetBackupData_v1: true
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(reset));
      return reset;
    }

    return state;
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function resetState() {
  localStorage.removeItem(STORAGE_KEY);
}
