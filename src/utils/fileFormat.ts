/** PDF за сигнатурою «%PDF-» на початку файлу (розширенню не довіряємо). */
export function isPdfBuffer(buffer: ArrayBuffer | undefined | null): boolean {
  if (!buffer || buffer.byteLength < 5) return false;
  const b = new Uint8Array(buffer, 0, 5);
  return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;
}
