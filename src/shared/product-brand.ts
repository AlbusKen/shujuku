/**
 * product-brand — 产品品牌的单一来源。
 * 详细版本号由构建/测试配置从 manifest.json 同步注入（globalThis.__ACU_MANIFEST_VERSION__），
 * 未经构建的运行环境回退至 globalThis.__ACU_BUILD_VERSION__ 或 'dev'，避免在源码中维护第二份版本号。
 */
export const ACU_PRODUCT_NAME_ACU = '龙血玄黄·数据库';
export const ACU_PRODUCT_SHORT_NAME_ACU = '奶·数据库';
/** 侧栏左上角、移动端抽屉与扩展菜单入口使用的展示名。 */
export const ACU_PRODUCT_DISPLAY_NAME_ACU = `${ACU_PRODUCT_SHORT_NAME_ACU} II`;
export const ACU_PRODUCT_VERSION_ACU: string =
  (globalThis as any).__ACU_MANIFEST_VERSION__ ||
  (globalThis as any).__ACU_BUILD_VERSION__ ||
  'dev';
