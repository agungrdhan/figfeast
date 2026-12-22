export const SUPPORTED_FIGMA_BACKUP_EXTENSIONS = [
  ".fig",
  ".jam",
  ".deck",
  ".buzz",
  ".site",
  ".make"
];

export const BACKUP_STATUSES = [
  "queued",
  "opening",
  "waiting_for_user",
  "waiting_for_download",
  "downloading",
  "organizing",
  "success",
  "failed",
  "skipped",
  "permission_blocked",
  "manual_action_required",
  "timeout"
];

export const ERROR_CODES = {
  INVALID_FIGMA_URL: "INVALID_FIGMA_URL",
  DUPLICATE_FILE: "DUPLICATE_FILE",
  BROWSER_OPEN_FAILED: "BROWSER_OPEN_FAILED",
  DOWNLOAD_NOT_DETECTED: "DOWNLOAD_NOT_DETECTED",
  DOWNLOAD_TIMEOUT: "DOWNLOAD_TIMEOUT",
  FILE_MOVE_FAILED: "FILE_MOVE_FAILED",
  PERMISSION_BLOCKED: "PERMISSION_BLOCKED",
  UNSUPPORTED_FILE_EXTENSION: "UNSUPPORTED_FILE_EXTENSION",
  USER_CANCELLED: "USER_CANCELLED",
  UNKNOWN_ERROR: "UNKNOWN_ERROR"
};

const TYPE_BY_ROUTE = {
  file: "design",
  design: "design",
  board: "figjam",
  slides: "slides",
  make: "make",
  site: "sites"
};

export function parseFigmaUrl(rawUrl, source = "manual_paste") {
  let parsed;

  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      rawUrl,
      errorCode: ERROR_CODES.INVALID_FIGMA_URL,
      errorMessage: "Enter a valid Figma file URL."
    };
  }

  const isFigmaHost = parsed.hostname === "figma.com" || parsed.hostname === "www.figma.com";
  const parts = parsed.pathname.split("/").filter(Boolean);
  const route = parts[0];
  const fileKey = parts[1];
  const displaySlug = parts[2] || "";
  const fileType = TYPE_BY_ROUTE[route];

  if (!isFigmaHost || !fileType || !fileKey) {
    return {
      ok: false,
      rawUrl,
      errorCode: ERROR_CODES.INVALID_FIGMA_URL,
      errorMessage: "Use a supported Figma file, design, board, slides, make, or site URL."
    };
  }

  const normalized = new URL(`https://www.figma.com/${route}/${fileKey}/${displaySlug}`);
  const displayName = displaySlug ? titleFromSlug(displaySlug) : `${fileType}-${fileKey}`;

  return {
    ok: true,
    record: {
      id: cryptoId(),
      fileKey,
      fileUrl: normalized.toString(),
      rawUrl,
      fileType,
      displayName,
      source,
      latestStatus: "queued",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };
}

export function parseFigmaUrls(input, source = "manual_paste") {
  return input
    .split(/\r?\n|,/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => parseFigmaUrl(value, source));
}

export function parseFigmaTeamId(value) {
  const input = String(value || "").trim();
  if (!input) return "";
  if (/^\d+$/.test(input)) return input;

  try {
    const parsed = new URL(input);
    const isFigmaHost = parsed.hostname === "figma.com" || parsed.hostname === "www.figma.com";
    const parts = parsed.pathname.split("/").filter(Boolean);
    const teamIndex = parts.indexOf("team");
    if (isFigmaHost && teamIndex >= 0 && /^\d+$/.test(parts[teamIndex + 1] || "")) {
      return parts[teamIndex + 1];
    }
  } catch {
    return "";
  }

  return "";
}

export function titleFromSlug(slug) {
  return decodeURIComponent(slug)
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function cleanFileName(value, maxLength = 80) {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return (cleaned || "figma-file").slice(0, maxLength);
}

export function formatBackupTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join("-") + "_" + [pad(date.getHours()), pad(date.getMinutes())].join("-");
}

export function buildBackupFileName(file, extension, date = new Date()) {
  if (!SUPPORTED_FIGMA_BACKUP_EXTENSIONS.includes(extension)) {
    throw new Error(ERROR_CODES.UNSUPPORTED_FILE_EXTENSION);
  }

  return `${cleanFileName(file.displayName)}_${formatBackupTimestamp(date)}${extension}`;
}

export function buildBackupFolderName(file) {
  return cleanFileName(file.projectName || "Unsorted");
}

export function fileIsComplete(snapshot, stableForMs = 3000) {
  return Boolean(
    snapshot &&
      SUPPORTED_FIGMA_BACKUP_EXTENSIONS.includes(snapshot.extension) &&
      snapshot.sizeBytes > 0 &&
      snapshot.sizeStableForMs >= stableForMs &&
      !snapshot.hasActiveTemporaryDownload
  );
}

export function toCsv(files, attempts = []) {
  const attemptsByFile = groupAttempts(attempts);
  const rows = files.map((file) => {
    const fileAttempts = attemptsByFile.get(file.id) || [];
    const latestAttempt = fileAttempts[fileAttempts.length - 1] || {};
    return [
      file.displayName,
      file.fileType,
      file.fileKey,
      file.fileUrl,
      file.latestStatus,
      file.lastBackupAt || "",
      fileAttempts.filter((attempt) => attempt.status === "success").length,
      latestAttempt.fileSizeBytes || "",
      file.latestBackupPath || latestAttempt.finalBackupPath || "",
      latestAttempt.errorMessage || ""
    ];
  });

  return [
    [
      "File name",
      "File type",
      "File key",
      "File URL",
      "Latest status",
      "Last backup date",
      "Backup count",
      "Latest file size",
      "Latest backup path",
      "Last error"
    ],
    ...rows
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\n");
}

export function groupAttempts(attempts) {
  const map = new Map();
  attempts.forEach((attempt) => {
    const group = map.get(attempt.fileId) || [];
    group.push(attempt);
    map.set(attempt.fileId, group);
  });
  return map;
}

export function cryptoId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
