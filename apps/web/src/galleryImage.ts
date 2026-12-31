// Check dimensions before sending attachment bytes to the browser decoder.
// Accept PNG and conventional baseline or progressive JPEG frames only.
export function galleryImage(data: string) {
  if (!data || data.length > 87384) return;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  if (bytes.length < 24 || bytes.length > 65536) return;
  const view = new DataView(bytes.buffer);
  const valid = (w: number, h: number) =>
    w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 8_000_000;
  if (
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452 &&
    valid(view.getUint32(16), view.getUint32(20))
  ) {
    return new Blob([bytes], { type: "image/png" });
  }
  if (view.getUint16(0) !== 0xffd8) return;
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 255) return;
    if (bytes[i + 1] === 255) {
      i++;
      continue;
    }
    const marker = bytes[i + 1],
      length = view.getUint16(i + 2);
    if (length < 2 || i + 2 + length > bytes.length) return;
    if (marker === 0xc0 || marker === 0xc2) {
      if (length >= 11 && valid(view.getUint16(i + 7), view.getUint16(i + 5)))
        return new Blob([bytes], { type: "image/jpeg" });
      return;
    }
    if (marker === 0xda || marker === 0xd9) return;
    i += length + 2;
  }
}
