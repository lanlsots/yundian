import type { RuntimeMessage } from '../shared/types';
import { loadVaultDirHandle } from './idb';

async function getSubDir(
  root: FileSystemDirectoryHandle,
  relFolder: string,
): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const seg of relFolder.split('/').filter((s) => s && s !== '.' && s !== '..')) {
    cur = await cur.getDirectoryHandle(seg, { create: true });
  }
  return cur;
}

async function fileExists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name, { create: false });
    return true;
  } catch {
    return false;
  }
}

async function pickUniqueFileName(dir: FileSystemDirectoryHandle, base: string): Promise<string> {
  const first = `${base}.md`;
  if (!(await fileExists(dir, first))) return first;
  for (let i = 2; i <= 999; i++) {
    const cand = `${base} (${i}).md`;
    if (!(await fileExists(dir, cand))) return cand;
  }
  return `${base}-${Date.now().toString(36)}.md`;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_CHECK_FSA') {
    loadVaultDirHandle()
      .then(async (h) => {
        if (!h) {
          sendResponse({ ok: false, name: '' });
          return;
        }
        const perm = await (h as unknown as { queryPermission?: (o: { mode: string }) => Promise<string> })
          .queryPermission?.({ mode: 'readwrite' });
        sendResponse({ ok: perm === 'granted', name: h.name });
      })
      .catch(() => sendResponse({ ok: false, name: '' }));
    return true;
  }

  if (msg.type === 'OFFSCREEN_WRITE_FSA') {
    (async () => {
      try {
        const root = await loadVaultDirHandle();
        if (!root) {
          sendResponse({ ok: false, error: '尚未选择 Vault 目录' });
          return;
        }
        const perm = await (root as unknown as { queryPermission?: (o: { mode: string }) => Promise<string> })
          .queryPermission?.({ mode: 'readwrite' });
        if (perm !== 'granted') {
          sendResponse({ ok: false, error: '目录读写权限已过期，请在设置中重新授权' });
          return;
        }
        const noteDir = await getSubDir(root, msg.folder);
        for (const img of msg.images) {
          const clean = img.relPath.replace(/^\.\//, '');
          const parts = clean.split('/');
          const imgName = parts.pop();
          if (!imgName) continue;
          const imgDir = await getSubDir(noteDir, parts.join('/'));
          const fh = await imgDir.getFileHandle(imgName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(b64ToBytes(img.dataBase64) as unknown as BufferSource);
          await writable.close();
        }
        const mdFile = await pickUniqueFileName(noteDir, msg.fileName);
        const fh = await noteDir.getFileHandle(mdFile, { create: true });
        const writable = await fh.createWritable();
        await writable.write(msg.markdown);
        await writable.close();
        const relPath = msg.folder ? `${msg.folder}/${mdFile}` : mdFile;
        sendResponse({ ok: true, relPath });
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return true;
  }
  return false;
});
