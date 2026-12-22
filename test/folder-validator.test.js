import test from "node:test";
import assert from "node:assert/strict";
import { validateFolderPath } from "../src/folder-validator.mjs";

const MIN_FREE = 500 * 1024 * 1024;

test("returns ok with freeBytes when folder is healthy", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => true }),
    statfs: async () => ({ bavail: 1000000, bsize: 4096 })
  };
  const result = await validateFolderPath("/some/path", fsMock);
  assert.equal(result.ok, true);
  assert.equal(typeof result.freeBytes, "number");
  assert.ok(result.freeBytes > MIN_FREE);
});

test("returns FOLDER_NOT_FOUND when access throws ENOENT", async () => {
  const err = Object.assign(new Error("no"), { code: "ENOENT" });
  const fsMock = { access: async () => { throw err; } };
  const result = await validateFolderPath("/missing/path", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "FOLDER_NOT_FOUND");
});

test("returns FOLDER_NOT_WRITABLE when access throws EACCES", async () => {
  const err = Object.assign(new Error("denied"), { code: "EACCES" });
  const fsMock = { access: async () => { throw err; } };
  const result = await validateFolderPath("/locked/path", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "FOLDER_NOT_WRITABLE");
});

test("returns NOT_A_DIRECTORY when stat says it is not a directory", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => false })
  };
  const result = await validateFolderPath("/some/file.txt", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "NOT_A_DIRECTORY");
});

test("returns DISK_FULL when free space is below 500 MB", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => true }),
    statfs: async () => ({ bavail: 100, bsize: 4096 })
  };
  const result = await validateFolderPath("/full/disk", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "DISK_FULL");
});

test("returns FOLDER_NOT_FOUND when stat throws unexpectedly", async () => {
  const err = Object.assign(new Error("io error"), { code: "EIO" });
  const fsMock = {
    access: async () => {},
    stat: async () => { throw err; }
  };
  const result = await validateFolderPath("/broken", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "FOLDER_NOT_FOUND");
});
