import { describe, expect, it } from 'vitest';
import { isPdfBuffer } from '../../../src/utils/fileFormat';

const bytes = (s: string) => new TextEncoder().encode(s).buffer;

describe('isPdfBuffer', () => {
  it('recognises a PDF by its %PDF- signature', () => {
    expect(isPdfBuffer(bytes('%PDF-1.7\n...'))).toBe(true);
  });

  it('rejects EPUB (zip) and short or empty buffers', () => {
    expect(isPdfBuffer(bytes('PK\u0003\u0004mimetypeapplication/epub+zip'))).toBe(false);
    expect(isPdfBuffer(bytes('%PDF'))).toBe(false);
    expect(isPdfBuffer(undefined)).toBe(false);
    expect(isPdfBuffer(new ArrayBuffer(0))).toBe(false);
  });
});
