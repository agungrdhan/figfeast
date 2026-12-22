import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBackupFileName,
  buildBackupFolderName,
  cleanFileName,
  fileIsComplete,
  parseFigmaTeamId,
  parseFigmaUrl,
  toCsv
} from "../src/figma.js";
import {
  FIGMA_OAUTH_CLIENT_ID,
  buildFigmaAuthUrl
} from "../src/figma-auth.js";

test("parses and normalizes supported Figma design URLs", () => {
  const result = parseFigmaUrl("https://www.figma.com/design/a5x4akfl3c92ckas/Mobile-App-Design-System?node-id=1-2");

  assert.equal(result.ok, true);
  assert.equal(result.record.fileKey, "a5x4akfl3c92ckas");
  assert.equal(result.record.fileType, "design");
  assert.equal(result.record.displayName, "Mobile App Design System");
  assert.equal(result.record.fileUrl, "https://www.figma.com/design/a5x4akfl3c92ckas/Mobile-App-Design-System");
});

test("rejects unsupported URLs", () => {
  const result = parseFigmaUrl("https://example.com/design/a5x4akfl3c92ckas/Mobile-App");

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "INVALID_FIGMA_URL");
});

test("cleans unsafe filenames and builds timestamped backup names", () => {
  const file = {
    displayName: "Mobile/App: Design System",
    fileKey: "a5x4akfl3c92ckas",
    projectName: "Mobile Product"
  };
  const name = buildBackupFileName(file, ".fig", new Date("2026-06-04T16:30:00"));

  assert.equal(cleanFileName(file.displayName), "MobileApp-Design-System");
  assert.equal(name, "MobileApp-Design-System_2026-06-04_16-30.fig");
  assert.equal(buildBackupFolderName(file), "Mobile-Product");
  assert.equal(buildBackupFolderName({ displayName: "Loose file" }), "Unsorted");
});

test("requires stable supported downloads before completion", () => {
  assert.equal(fileIsComplete({ extension: ".fig", sizeBytes: 10, sizeStableForMs: 3000, hasActiveTemporaryDownload: false }), true);
  assert.equal(fileIsComplete({ extension: ".fig", sizeBytes: 10, sizeStableForMs: 1000, hasActiveTemporaryDownload: false }), false);
  assert.equal(fileIsComplete({ extension: ".zip", sizeBytes: 10, sizeStableForMs: 3000, hasActiveTemporaryDownload: false }), false);
});

test("exports CSV with quoted cells", () => {
  const csv = toCsv(
    [
      {
        id: "file-1",
        displayName: "Mobile, App",
        fileType: "design",
        fileKey: "abc",
        fileUrl: "https://www.figma.com/design/abc/Mobile-App",
        latestStatus: "success",
        lastBackupAt: "2026-06-04T16:30:00.000Z",
        latestBackupPath: "/Backups/Mobile.fig"
      }
    ],
    [{ fileId: "file-1", status: "success", fileSizeBytes: 12 }]
  );

  assert.match(csv, /"Mobile, App",design,abc/);
});

test("builds a Figma OAuth URL without a client secret", () => {
  const authUrl = buildFigmaAuthUrl({
    redirectUri: "http://localhost:4173/",
    scopes: ["current_user:read", "file_metadata:read"],
    state: "state-123"
  });
  const parsed = new URL(authUrl);

  assert.equal(parsed.origin, "https://www.figma.com");
  assert.equal(parsed.pathname, "/oauth");
  assert.equal(parsed.searchParams.get("client_id"), FIGMA_OAUTH_CLIENT_ID);
  assert.equal(parsed.searchParams.get("redirect_uri"), "http://localhost:4173/");
  assert.equal(parsed.searchParams.get("scope"), "current_user:read,file_metadata:read");
  assert.equal(parsed.searchParams.get("state"), "state-123");
  assert.equal(parsed.searchParams.get("client_secret"), null);
});

test("parses Figma team IDs from URLs or raw IDs", () => {
  assert.equal(parseFigmaTeamId("1573351267759098563"), "1573351267759098563");
  assert.equal(
    parseFigmaTeamId("https://www.figma.com/files/team/1573351267759098563/all-projects?fuid=1573351263863532995"),
    "1573351267759098563"
  );
  assert.equal(parseFigmaTeamId("https://example.com/files/team/1573351267759098563/all-projects"), "");
});
