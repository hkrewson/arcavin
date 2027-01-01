// Local development and disposable rehearsal credentials only.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

export function readCredential(path, kind = "avm") {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 ||
        info.uid !== process.getuid() || info.size < 68 || info.size > 70) {
      throw Error("Expected a private, owner-only credential file");
    }
    const buf = Buffer.alloc(71);
    const text = buf.toString("utf8", 0, readSync(fd, buf));
    if (!/^(avm|avc|ave)_[0-9a-f]{64}(?:\r?\n)?$/.test(text) || !text.startsWith(kind + "_")) {
      throw Error("Unexpected fixture credential format");
    }
    return text.trimEnd();
  } finally {
    closeSync(fd);
  }
}

export function fixtureId(value) {
  if (typeof value !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value))
    throw Error("Invalid fixture ID");
  return value;
}

export function fixtureFetch(input, options) {
  const url = new URL(input);
  if (url.hostname !== "127.0.0.1" || url.username || url.password ||
      !["http:", "https:"].includes(url.protocol))
    throw Error("Expected a local fixture URL");
  return fetch(url, { ...options, redirect: "error" });
}

export function rehearsalSite(name) {
  if (!/^(test|restore)-[0-9a-f]{12}$/.test(name))
    throw Error("Expected a disposable rehearsal site");
  return ".local/lab-" + name;
}

export function rehearsalOrigin() {
  if (process.env.STUDIO_BIND !== "127.0.0.1:19443")
    throw Error("Unexpected rehearsal address");
  return "https://127.0.0.1:19443";
}
