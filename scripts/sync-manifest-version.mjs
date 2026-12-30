import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function syncManifestVersion_ACU(indexText, manifestText) {
  const header = indexText.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==/m)?.[1];
  const version = header?.match(/^\/\/[ \t]+@version[ \t]+(\S+)[ \t]*$/m)?.[1];
  if (!version) throw new Error('根目录 index.js 的 UserScript 头缺少 @version');

  const manifest = JSON.parse(manifestText);
  const suffix = /\b\d+\.\d+(?:\.\d+)?(?:[-+][\w.+-]+)?$/;
  if (typeof manifest.display_name !== 'string' || !suffix.test(manifest.display_name)) {
    throw new Error('manifest.json 的 display_name 末尾没有版本号');
  }
  manifest.version = version;
  manifest.display_name = manifest.display_name.replace(suffix, () => version);

  const eol = manifestText.includes('\r\n') ? '\r\n' : '\n';
  const ending = manifestText.slice(manifestText.trimEnd().length) || eol;
  const text = JSON.stringify(manifest, null, 4).replace(/\n/g, eol) + ending;
  return { text, version };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifestPath = new URL('../manifest.json', import.meta.url);
  const result = syncManifestVersion_ACU(
    readFileSync(new URL('../index.js', import.meta.url), 'utf8'),
    readFileSync(manifestPath, 'utf8'),
  );
  writeFileSync(manifestPath, result.text, 'utf8');
  console.log(`[sync-manifest-version] index.js @version -> manifest.json: ${result.version}`);
}
