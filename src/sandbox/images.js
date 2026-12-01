// Pinned to the SDK release's distros.json; only filesystem data is downloaded.
export const UNKERNEL_VERSION = '0.3.0-261129-61519ce';
export const DISTRO_IMAGES = Object.freeze({
  alpine: { size: 4046848, sha256: '22e7226a1025ae2bdac7bc82c3508f037c20f73056fe0c8e8b1ae8c0a93b4095' },
  debian: { size: 77791232, sha256: '3287d779063081d036e1e616ef0b41c601736ad46ad778ad048644a26eaa7450' }
});
export const distroImageUrl = distro => `https://github.com/pithings/unkernel/releases/download/v${UNKERNEL_VERSION}/${distro}.erofs`;

export async function verifyImage(file, metadata) {
  if (file.size !== metadata.size) return false;
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') === metadata.sha256;
}

export async function loadDistroImage(distro, { signal, onProgress = () => {}, storage = navigator.storage, fetchImage = fetch, locks = navigator.locks } = {}) {
  const metadata = DISTRO_IMAGES[distro];
  if (!Object.hasOwn(DISTRO_IMAGES, distro)) throw new Error('Unknown sandbox image');
  const load = async () => {
    signal?.throwIfAborted();
    const root = await storage.getDirectory();
    const dir = await root.getDirectoryHandle('tabpilot-sandbox-images', { create: true });
    const filename = `${UNKERNEL_VERSION}-${distro}-${metadata.sha256}.erofs`;
    const progress = (stage, loaded = 0) => onProgress({ stage, distro, loaded, total: metadata.size });
    let handle;
    try {
      handle = await dir.getFileHandle(filename);
      const file = await handle.getFile();
      progress('verify-image', file.size);
      if (await verifyImage(file, metadata)) { signal?.throwIfAborted(); return file; }
      await dir.removeEntry(filename);
    } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    signal?.throwIfAborted();
    progress('download-image');
    const response = await fetchImage(distroImageUrl(distro), { signal, credentials: 'omit' });
    if (!response.ok || !response.body) throw new Error(`${distro} image download failed (${response.status}). Check your connection and retry.`);
    handle = await dir.getFileHandle(filename, { create: true });
    let writer, reader;
    try {
      writer = await handle.createWritable();
      reader = response.body.getReader();
      let loaded = 0;
      for (;;) {
        signal?.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        loaded += value.length;
        if (loaded > metadata.size) throw new Error(`${distro} image exceeds its expected size`);
        await writer.write(value);
        progress('download-image', loaded);
      }
      signal?.throwIfAborted();
      await writer.close();
      writer = null;
      const file = await handle.getFile();
      progress('verify-image', file.size);
      if (!await verifyImage(file, metadata)) throw new Error(`${distro} image size or SHA-256 mismatch; retry the download`);
      signal?.throwIfAborted();
      return file;
    } catch (error) {
      await writer?.abort().catch(() => {});
      await dir.removeEntry(filename).catch(() => {});
      throw error;
    } finally { await reader?.cancel().catch(() => {}); }
  };
  return locks.request(`tabpilot:sandbox-image:${distro}`, { ...(signal ? { signal } : {}) }, load);
}
