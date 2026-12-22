"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("figfeastBridge", {
  onOAuthCallback: (fn) => ipcRenderer.on("oauth-callback", (_event, search) => fn(search)),
  openExternal: (url) => ipcRenderer.send("open-external", url),
  selectFolder: () => ipcRenderer.invoke("show-folder-dialog"),
});
