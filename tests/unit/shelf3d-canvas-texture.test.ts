import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { assignTexture } from '../../src/components/shelf3d/canvasTexture';

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

describe('page textures', () => {
  it('re-creates the GPU texture when a page of another size arrives (else it would not upload at all)', () => {
    const tex = new THREE.CanvasTexture(canvas(300, 150));
    const disposed = vi.fn();
    tex.addEventListener('dispose', disposed);
    const page = canvas(960, 1400);
    const version = tex.version;
    assignTexture(tex, page);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(tex.image).toBe(page);
    expect(tex.version).toBeGreaterThan(version);
  });

  it('just swaps the picture for a page of the same size', () => {
    const tex = new THREE.CanvasTexture(canvas(960, 1400));
    const disposed = vi.fn();
    tex.addEventListener('dispose', disposed);
    const next = canvas(960, 1400);
    const version = tex.version;
    assignTexture(tex, next);
    expect(disposed).not.toHaveBeenCalled();
    expect(tex.image).toBe(next);
    expect(tex.version).toBeGreaterThan(version);
  });

  it('does nothing for the picture it already shows', () => {
    const page = canvas(960, 1400);
    const tex = new THREE.CanvasTexture(page);
    const version = tex.version;
    assignTexture(tex, page);
    expect(tex.version).toBe(version);
  });
});
