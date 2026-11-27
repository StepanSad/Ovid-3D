import JSZip from 'jszip';
import type { BookFormat } from './types';
import { extensionOf } from './util';

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...Array.from(b.subarray(from, to)));

const IMAGE_ENTRY = /\.(jpe?g|png|gif|webp|bmp)$/i;

/** Формат файлу за вмістом (розширенню довіряємо лише там, де вміст нічого не каже: TXT, HTML). */
export async function detectFormat(fileName: string, bytes: Uint8Array): Promise<BookFormat | null> {
  const ext = extensionOf(fileName);

  if (ascii(bytes, 0, 5) === '%PDF-') return 'pdf';

  // MOBI / AZW / AZW3: у PalmDB-заголовку на зсуві 60 стоїть тип BOOKMOBI
  const palm = ascii(bytes, 60, 68);
  if (palm === 'BOOKMOBI' || palm === 'TEXtREAd') return ext === 'azw3' || ext === 'kf8' ? 'azw3' : 'mobi';

  // ZIP: EPUB, DOCX, FB2.ZIP або CBZ
  if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
      if (names.includes('META-INF/container.xml') || names.includes('mimetype')) return 'epub';
      if (names.includes('word/document.xml')) return 'docx';
      if (names.some((n) => /\.fb2$/i.test(n))) return 'fb2zip';
      const images = names.filter((n) => IMAGE_ENTRY.test(n)).length;
      if (images > 0 && images >= names.length / 2) return 'cbz';
    } catch {
      /* пошкоджений zip */
    }
    return ext === 'epub' ? 'epub' : null;
  }

  // текстові формати: дивимось на початок файлу
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 3000)).replace(/^﻿|^ï»¿/, '').trimStart().toLowerCase();
  if (head.includes('<fictionbook')) return 'fb2';
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || ((ext === 'html' || ext === 'htm' || ext === 'xhtml') && head.includes('<'))) return 'html';
  if (ext === 'txt' || ext === 'text') return 'txt';
  if (ext === 'fb2') return 'fb2';

  return null;
}
