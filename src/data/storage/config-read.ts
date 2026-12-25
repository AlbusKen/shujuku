export interface ConfigStorageReadErrorDetail_ACU {
    /** 出错阶段（仅允许安全标识，绝不包含配置原文）。 */
    stage?: string;
    /** 底层错误名（如 InvalidStateError / SyntaxError / TypeError），绝不包含消息原文或密钥。 */
    causeName?: string;
}

const SAFE_ERROR_TOKEN_RE_ACU = /^[A-Za-z0-9_.:-]{1,64}$/;

/** 仅提取安全标识形式的错误名，绝不携带可能包含配置原文、解析器原文或密钥的 message。 */
export function extractSafeErrorName_ACU(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const rawName = (error as { name?: unknown }).name;
    if (typeof rawName !== 'string') return undefined;
    const trimmed = rawName.trim();
    if (!trimmed || !SAFE_ERROR_TOKEN_RE_ACU.test(trimmed)) return undefined;
    return trimmed;
}

function sanitizeSafeToken_ACU(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed || !SAFE_ERROR_TOKEN_RE_ACU.test(trimmed)) return undefined;
    return trimmed;
}

/** 配置读取失败保留分类、阶段、底层错误名与键名，不携带可能包含密钥的原文或解析器错误。 */
export class ConfigStorageReadError_ACU extends Error {
    readonly code = 'CONFIG_STORAGE_READ_FAILED';
    readonly stage?: string;
    readonly causeName?: string;
    constructor(
        readonly key: string,
        readonly reason: 'corrupt' | 'read_failed',
        detail?: ConfigStorageReadErrorDetail_ACU,
    ) {
        const safeStage = sanitizeSafeToken_ACU(detail?.stage);
        const safeCauseName = sanitizeSafeToken_ACU(detail?.causeName);
        const baseMessage = reason === 'corrupt'
            ? '配置读取发现损坏，已停止覆盖写入，请恢复原始配置后重新加载。'
            : '配置读取失败，已停止覆盖写入，请重试或重新加载。';
        const metaParts: string[] = [];
        if (safeStage) metaParts.push(`stage=${safeStage}`);
        if (safeCauseName) metaParts.push(`cause=${safeCauseName}`);
        super(metaParts.length > 0 ? `${baseMessage}（${metaParts.join(', ')}）` : baseMessage);
        this.name = 'ConfigStorageReadError_ACU';
        if (safeStage) this.stage = safeStage;
        if (safeCauseName) this.causeName = safeCauseName;
    }
}

/**
 * 已连接酒馆设置，但内存中的配置来自本浏览器本地副本（IndexedDB）。
 * 此时写入会用本地副本覆盖酒馆设置中的真实配置，因此拒绝写入，等待从酒馆设置重新加载。
 */
export class ConfigStorageWriteBlockedError_ACU extends Error {
    readonly code = 'CONFIG_STORAGE_WRITE_BLOCKED';
    constructor(readonly key: string) {
        super('已连接酒馆设置，但当前配置来自本浏览器的本地副本，已阻止写入以免覆盖酒馆中的配置；正在从酒馆设置重新加载。');
        this.name = 'ConfigStorageWriteBlockedError_ACU';
    }
}

/** null 仅表示键确实不存在；有效值必须是 JSON 对象。 */
export function readConfigObject_ACU(store: any, key: string, stage?: string): Record<string, any> | null {
    let raw: unknown;
    try {
        if (!store || typeof store.getItem !== 'function') throw new Error('storage_unavailable');
        raw = store.getItem(key);
    } catch (error) {
        if (error instanceof ConfigStorageReadError_ACU) {
            if (stage && !error.stage) {
                throw new ConfigStorageReadError_ACU(error.key, error.reason, {
                    stage,
                    causeName: error.causeName,
                });
            }
            throw error;
        }
        throw new ConfigStorageReadError_ACU(key, 'read_failed', {
            stage: stage || 'storage_get',
            causeName: extractSafeErrorName_ACU(error),
        });
    }
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'string') {
        throw new ConfigStorageReadError_ACU(key, 'corrupt', {
            stage: stage || 'config_type',
        });
    }
    let value: unknown;
    try { value = JSON.parse(raw); }
    catch (error) {
        throw new ConfigStorageReadError_ACU(key, 'corrupt', {
            stage: stage || 'config_parse',
            causeName: extractSafeErrorName_ACU(error),
        });
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new ConfigStorageReadError_ACU(key, 'corrupt', {
            stage: stage || 'config_shape',
        });
    }
    return value as Record<string, any>;
}

/** 写入配置项：存储提供 setItemIfChanged（酒馆设置模式）时内容未变则跳过，否则照常写入。 */
export function writeConfigItem_ACU(store: any, key: string, value: string): void {
    if (typeof store?.setItemIfChanged === 'function') store.setItemIfChanged(key, value);
    else store.setItem(key, value);
}
