// One bounded child per request. This container has no database or network access.
import { createServer } from "node:net";
import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
const path = "/ipc/runner.sock";
process.umask(0o077);
rmSync(path, { force: true });
let busy = false;
const server = createServer({ allowHalfOpen: true }, (socket) => {
  socket.setTimeout(3000, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  if (busy) {
    socket.end('{"error":"busy"}');
    return;
  }
  let size = 0;
  const chunks = [];
  socket.on("data", (chunk) => {
    size += chunk.length;
    if (size > 131072) socket.destroy();
    else chunks.push(chunk);
  });
  socket.on("end", () => {
    if (socket.destroyed) return;
    if (busy) {
      socket.end('{"error":"busy"}');
      return;
    }
    busy = true;
    const child = execFile(
      process.execPath,
      ["--max-old-space-size=48", "guest.mjs"],
      { env: {}, timeout: 1500, killSignal: "SIGKILL", maxBuffer: 32768 },
      (err, out) => {
        busy = false;
        socket.end(err ? '{"error":"resource_limit"}' : out);
      },
    );
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.concat(chunks));
  });
});
server.maxConnections = 8;
server.listen(path);
