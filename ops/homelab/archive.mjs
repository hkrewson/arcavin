// Stream large PostgreSQL archives. Restore authenticates the entire file before pg_restore runs.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  readFileSync,
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  fstatSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
const [, , mode, keyPath, file] = process.argv;
const key = readFileSync(keyPath);
if (key.length !== 32) throw Error("Expected a 32-byte backup key");
if (mode === "encrypt") {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const out = createWriteStream(file, { flags: "wx", mode: 0o600 });
  out.write(nonce);
  await pipeline(process.stdin, cipher, out, { end: false });
  out.end(cipher.getAuthTag());
  await new Promise((resolve, reject) =>
    out.on("close", resolve).on("error", reject),
  );
} else if (mode === "decrypt") {
  const fd = openSync(file, "r"),
    size = fstatSync(fd).size;
  if (size <= 28) throw Error("Incomplete archive");
  const read = (offset, n) => {
    const b = Buffer.alloc(n);
    if (readSync(fd, b, 0, n, offset) !== n) throw Error("Short read");
    return b;
  };
  const cipher = createDecipheriv("aes-256-gcm", key, read(0, 12));
  cipher.setAuthTag(read(size - 16, 16));
  await pipeline(
    createReadStream(file, { fd, start: 12, end: size - 17 }),
    cipher,
    process.stdout,
  );
} else throw Error("Unknown mode");
