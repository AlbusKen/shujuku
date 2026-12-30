import { describe, expect, it } from 'vitest';
import { syncManifestVersion_ACU } from '../../scripts/sync-manifest-version.mjs';

const manifest = [
  '{',
  '    "display_name": "龙血玄黄·数据库 2.1.2",',
  '    "js": "index.js",',
  '    "version": "2.1.2",',
  '    "auto_update": false',
  '}',
  '',
  '',
].join('\r\n');

describe('sync-manifest-version', () => {
  it('用版本头同步 version 和 display_name，保留其余字段和格式', () => {
    const index = '// ==UserScript==\n// @version      2.1.4\n// ==/UserScript==\n';
    const result = syncManifestVersion_ACU(index, manifest);

    expect(result.text).toBe(manifest.replaceAll('2.1.2', '2.1.4'));
  });

  it('支持两段版本号与三段版本号互转（2.2.1 -> 3.0 与 3.0 -> 3.0.1）', () => {
    const manifest221 = manifest.replaceAll('2.1.2', '2.2.1');
    const index30 = '// ==UserScript==\n// @version      3.0\n// ==/UserScript==\n';
    const result30 = syncManifestVersion_ACU(index30, manifest221);

    expect(result30.version).toBe('3.0');
    expect(result30.text).toBe(manifest.replaceAll('2.1.2', '3.0'));

    const index301 = '// ==UserScript==\n// @version      3.0.1\n// ==/UserScript==\n';
    const result301 = syncManifestVersion_ACU(index301, result30.text);

    expect(result301.version).toBe('3.0.1');
    expect(result301.text).toBe(manifest.replaceAll('2.1.2', '3.0.1'));
  });

  it('版本头缺少 @version 时报错，不读取正文中的同名注释', () => {
    const index = '// ==UserScript==\n// @name demo\n// ==/UserScript==\n// @version 9.9.9\n';
    expect(() => syncManifestVersion_ACU(index, manifest)).toThrow(/@version/);
  });
});
