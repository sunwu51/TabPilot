// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISTRO_IMAGES, distroImageUrl, loadDistroImage, verifyImage } from './images';

afterEach(() => vi.restoreAllMocks());
function fixture() {
  const files = new Map();
  const missing = () => new DOMException('Missing', 'NotFoundError');
  const dir = {
    removeEntry: vi.fn(async name => { files.delete(name); }),
    getFileHandle: async (name, options = {}) => {
      if (!files.has(name) && !options.create) throw missing();
      return {
        getFile: async () => { if (!files.has(name)) throw missing(); return files.get(name); },
        createWritable: async () => {
          const chunks = [];
          return { write: async bytes => { chunks.push(bytes); }, close: async () => { files.set(name, new Blob(chunks)); }, abort: vi.fn() };
        }
      };
    }
  };
  const storage = { getDirectory: async () => ({ getDirectoryHandle: async () => dir }) };
  const locks = { request: async (_name, _options, callback) => callback() };
  const fetchImage = vi.fn(async () => new Response(new Uint8Array(DISTRO_IMAGES.alpine.size)));
  const validHash = Uint8Array.from(DISTRO_IMAGES.alpine.sha256.match(/../g), value => parseInt(value, 16));
  return { files, dir, storage, locks, fetchImage, validHash };
}

describe('on-demand distro image cache', () => {
  it('checks actual SHA-256 and size, and pins the official release URL', async () => {
    const file = new Blob(['abc']);
    const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await verifyImage(file, { size: 3, sha256: hash })).toBe(true);
    expect(await verifyImage(file, { size: 4, sha256: hash })).toBe(false);
    expect(await verifyImage(file, { size: 3, sha256: '0'.repeat(64) })).toBe(false);
    expect(distroImageUrl('debian')).toBe('https://github.com/pithings/unkernel/releases/download/v0.3.0-261129-61519ce/debian.erofs');
  });
  it('downloads only the selected image and reuses verified cache while offline', async () => {
    const f = fixture();
    vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(f.validHash.buffer);
    const onProgress = vi.fn();
    expect((await loadDistroImage('alpine', { ...f, onProgress })).size).toBe(DISTRO_IMAGES.alpine.size);
    expect(f.fetchImage).toHaveBeenCalledTimes(1);
    expect(f.fetchImage.mock.calls[0][0]).toBe(distroImageUrl('alpine'));
    f.fetchImage.mockRejectedValue(new Error('offline'));
    await loadDistroImage('alpine', f);
    expect(f.fetchImage).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ stage: 'download-image', loaded: DISTRO_IMAGES.alpine.size }));
  });
  it('removes corrupt cache and retries, discarding downloads with a bad hash', async () => {
    const f = fixture();
    vi.spyOn(crypto.subtle, 'digest').mockResolvedValueOnce(f.validHash.buffer).mockResolvedValue(new Uint8Array(32).buffer);
    await loadDistroImage('alpine', f);
    await expect(loadDistroImage('alpine', f)).rejects.toThrow('SHA-256 mismatch');
    expect(f.fetchImage).toHaveBeenCalledTimes(2);
    expect(f.files.size).toBe(0);
  });
  it('never caches partial responses and permits a later retry', async () => {
    const f = fixture();
    f.fetchImage.mockResolvedValueOnce(new Response('partial'));
    await expect(loadDistroImage('alpine', f)).rejects.toThrow('size or SHA-256');
    expect(f.files.size).toBe(0);
    vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(f.validHash.buffer);
    await loadDistroImage('alpine', f);
    expect(f.files.size).toBe(1);
  });
  it('honors cancellation before any download and reports HTTP failures', async () => {
    const f = fixture();
    await expect(loadDistroImage('alpine', { ...f, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(f.fetchImage).not.toHaveBeenCalled();
    f.fetchImage.mockResolvedValue(new Response('unavailable', { status: 503 }));
    await expect(loadDistroImage('alpine', f)).rejects.toThrow('503');
    expect(f.files.size).toBe(0);
  });
});
