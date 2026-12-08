/**
 * 交火 / 向量表格发送前召回的会话内状态与最近一次向量表格召回诊断快照。
 *
 * - lastSummaryVectorRecallSucceeded_ACU：只给 injection-engine-custom 判断「纪要索引」内容是否仍应保护。
 * - lastVectorTableRecallDiagnostic_ACU：供桌宠动作菜单等 UI 展示「向量表格模式」最近一次召回内容。
 * 均不落盘、不进入 tagData。
 */

export interface VectorTableRecallDiagnosticItem_ACU {
    rowId: string;
    indexCode: string;
    timeSpan: string;
    location: string;
    summary: string;
    chronicleText: string;
    score?: number;
    rerankScore?: number;
    selectionReason: 'ranked' | 'below_threshold_all';
}

export interface VectorTableRecallDiagnosticSnapshot_ACU {
    timestamp: number;
    belowThreshold: boolean;
    totalRowCount: number;
    selectedCount: number;
    blueLightCount?: number;
    elapsedMs: number;
    queryText: string;
    chatFileIdentifier: string;
    isolationKey: string;
    rerankStatus?: string;
    selectedItems: VectorTableRecallDiagnosticItem_ACU[];
    error?: string;
}

let lastSummaryVectorRecallSucceeded_ACU = false;
let lastVectorTableRecallDiagnostic_ACU: VectorTableRecallDiagnosticSnapshot_ACU | null = null;
const vectorTableRecallDiagnosticListeners_ACU = new Set<() => void>();

function notifyVectorTableRecallDiagnosticListeners_ACU(): void {
    for (const listener of [...vectorTableRecallDiagnosticListeners_ACU]) {
        try {
            listener();
        } catch {
            /* 单个观察者异常不得影响向量召回主链路 */
        }
    }
}

function cloneVectorTableRecallDiagnostic_ACU(
    snapshot: VectorTableRecallDiagnosticSnapshot_ACU | null,
): VectorTableRecallDiagnosticSnapshot_ACU | null {
    if (!snapshot) return null;
    return {
        ...snapshot,
        selectedItems: snapshot.selectedItems.map((item) => ({ ...item })),
    };
}

export function didLastSummaryVectorRecallSucceed_ACU(): boolean {
    return lastSummaryVectorRecallSucceeded_ACU === true;
}

export function setLastSummaryVectorRecallSucceeded_ACU(value: boolean): void {
    lastSummaryVectorRecallSucceeded_ACU = value === true;
}

export function getLastVectorTableRecallDiagnostic_ACU(): VectorTableRecallDiagnosticSnapshot_ACU | null {
    return cloneVectorTableRecallDiagnostic_ACU(lastVectorTableRecallDiagnostic_ACU);
}

export function setLastVectorTableRecallDiagnostic_ACU(
    snapshot: VectorTableRecallDiagnosticSnapshot_ACU | null,
): void {
    lastVectorTableRecallDiagnostic_ACU = cloneVectorTableRecallDiagnostic_ACU(snapshot);
    notifyVectorTableRecallDiagnosticListeners_ACU();
}

export function clearLastVectorTableRecallDiagnostic_ACU(): void {
    lastVectorTableRecallDiagnostic_ACU = null;
    notifyVectorTableRecallDiagnosticListeners_ACU();
}

export function subscribeVectorTableRecallDiagnostic_ACU(listener: () => void): () => void {
    vectorTableRecallDiagnosticListeners_ACU.add(listener);
    return () => {
        vectorTableRecallDiagnosticListeners_ACU.delete(listener);
    };
}

export function __resetLastSummaryVectorRecallSucceededForTests_ACU(): void {
    lastSummaryVectorRecallSucceeded_ACU = false;
    lastVectorTableRecallDiagnostic_ACU = null;
    notifyVectorTableRecallDiagnosticListeners_ACU();
}
