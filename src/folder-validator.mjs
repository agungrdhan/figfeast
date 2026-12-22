import { access, stat, statfs } from "node:fs/promises";
import { constants } from "node:fs";

export const MIN_FREE_BYTES = 500 * 1024 * 1024;

const defaultFs = { access, stat, statfs };

export async function validateFolderPath(folderPath, fs = defaultFs) {
  try {
    await fs.access(folderPath, constants.W_OK);
  } catch (error) {
    if (error.code === "EACCES") {
      return { ok: false, error: "FOLDER_NOT_WRITABLE", message: "FigFeast can't write here. Check folder permissions." };
    }
    return { ok: false, error: "FOLDER_NOT_FOUND", message: "Folder not found. Reconnect your external drive or choose a new location." };
  }

  try {
    const info = await fs.stat(folderPath);
    if (!info.isDirectory()) {
      return { ok: false, error: "NOT_A_DIRECTORY", message: "This path isn't a folder. Choose a valid backup location." };
    }

    const { bavail, bsize } = await fs.statfs(folderPath);
    const freeBytes = bavail * bsize;
    if (freeBytes < MIN_FREE_BYTES) {
      return { ok: false, error: "DISK_FULL", message: "Disk is almost full. Free up space before backing up." };
    }

    return { ok: true, freeBytes };
  } catch {
    return { ok: false, error: "FOLDER_NOT_FOUND", message: "Folder not found. Reconnect your external drive or choose a new location." };
  }
}
