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

  it('版本头缺少 @version 时报错，不读取正文中的同名注释', () => {
    const index = '// ==UserScript==\n// @name demo\n// ==/UserScript==\n// @version 9.9.9\n';
    expect(() => syncManifestVersion_ACU(index, manifest)).toThrow(/@version/);
  });
});
