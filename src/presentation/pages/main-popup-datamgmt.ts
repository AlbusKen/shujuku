// main-popup-datamgmt.ts
// 数据管理标签页 HTML生成
// 承接原data页的数据隔离、删除清理、备份恢复、Medusa合并

import { SCRIPT_ID_PREFIX_ACU } from '../../shared/constants';

/**
 * 生成数据管理标签页的 HTML 片段
 * 包含：数据隔离、删除与清理、备份与恢复、纪要合并(Medusa)
 */
export function generateDataMgmtTabHTML(): string {
    return `
                <div id="acu-tab-datamgmt" class="acu-tab-content">
                    <!-- B. 备份与恢复 -->
                    <div class="acu-card">
                        <h3>备份与恢复</h3>
                        <p class="notes">导入/导出当前对话的数据库，或管理全局模板。</p>
                        <div class="button-group acu-data-mgmt-buttons">
                            <button id="${SCRIPT_ID_PREFIX_ACU}-import-combined-settings" class="primary">合并导入(模板+指令)</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-export-combined-settings" class="primary">合并导出(模板+指令)</button>
                        </div>
                        <hr style="border-color: var(--acu-border-2); margin: 15px 0;">
                        <div class="button-group acu-data-mgmt-buttons">
                            <button id="${SCRIPT_ID_PREFIX_ACU}-export-json-data">导出JSON数据</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-reset-all-defaults" class="btn-warning">恢复默认模板及提示词</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-override-with-template" class="btn-danger">模板覆盖最新层数据</button>
                        </div>
                    </div>

                    <!-- C. 删除与清理 -->
                    <div class="acu-card">
                        <h3>删除与清理</h3>
                        <!-- 楼层范围选择 -->
                        <div style="background: var(--acu-bg-2); padding: 12px; border-radius: 6px; margin-bottom: 10px;">
                            <h4 style="margin: 0 0 8px 0; font-size: 0.9em; color: var(--acu-text-1); font-weight: 500;">删除范围设置</h4>
                            <div class="acu-grid">
                                <div>
                                    <label for="${SCRIPT_ID_PREFIX_ACU}-delete-start-floor" style="font-weight: 500; font-size: 0.85em;">起始AI楼层:</label>
                                    <input type="number" id="${SCRIPT_ID_PREFIX_ACU}-delete-start-floor" min="1" value="1" placeholder="1" style="width: 100%; padding: 4px 8px; border: 1px solid var(--acu-border-2); border-radius: 4px; background: var(--acu-control-bg, var(--acu-bg-1)); color: var(--acu-control-text, var(--acu-text-1));">
                                </div>
                                <div>
                                    <label for="${SCRIPT_ID_PREFIX_ACU}-delete-end-floor" style="font-weight: 500; font-size: 0.85em;">终止AI楼层:</label>
                                    <input type="number" id="${SCRIPT_ID_PREFIX_ACU}-delete-end-floor" min="1" placeholder="留空删除到最后" style="width: 100%; padding: 4px 8px; border: 1px solid var(--acu-border-2); border-radius: 4px; background: var(--acu-control-bg, var(--acu-bg-1)); color: var(--acu-control-text, var(--acu-text-1));">
                                </div>
                            </div>
                            <div style="margin-top: 6px; font-size: 0.8em; color: var(--acu-text-3);">
                                默认全选所有AI楼层，可设置范围精确删除（只计算AI回复）。楼层范围同时作用于两个删除按钮；「删除所有本地数据」仅在范围覆盖全部 AI 楼层时执行完全清空。
                            </div>
                        </div>

                        <div class="button-group acu-data-mgmt-buttons">
                            <button id="${SCRIPT_ID_PREFIX_ACU}-delete-current-local-data" class="btn-warning">删除当前使用的表格数据</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-delete-all-local-data" class="btn-danger">删除所有本地数据 (慎用)</button>
                        </div>
                    </div>

                    <!-- D. 交火模式索引管理 -->
                    <div class="acu-card">
                        <h3>交火模式索引管理</h3>
                        <p class="notes">聊天记录只保存轻量 manifest；向量分片保存在 /user/files，IndexedDB 只作为可丢弃临时缓存。</p>
                        <div id="${SCRIPT_ID_PREFIX_ACU}-vector-index-stats" style="background: var(--acu-bg-2); padding: 12px; border-radius: 6px; margin-bottom: 10px; font-size: 0.9em; line-height: 1.7;">
                            <div>状态：<span data-acu-vector-index-field="status">未加载</span></div>
                            <div>索引ID：<span data-acu-vector-index-field="indexId">-</span></div>
                            <div>后端：<span data-acu-vector-index-field="backend">-</span></div>
                            <div>行 / 块：<span data-acu-vector-index-field="rowsChunks">0 / 0</span></div>
                            <div>Base / Delta 分片：<span data-acu-vector-index-field="shards">0 / 0</span></div>
                            <div>Tombstone 行 / 块：<span data-acu-vector-index-field="tombstones">0 / 0</span></div>
                            <div>当前外置快照体积：<span data-acu-vector-index-field="externalBytes">0 B</span></div>
                            <div>当前索引临时缓存体积：<span data-acu-vector-index-field="cacheBytes">0 B</span></div>
                            <div>防抖归档队列：<span data-acu-vector-index-field="flushQueue">0 pending / 0 failed</span></div>
                            <div>防抖归档错误：<span data-acu-vector-index-field="flushError">-</span></div>
                            <div>更新时间：<span data-acu-vector-index-field="updatedAt">-</span></div>
                        </div>
                        <div class="button-group acu-data-mgmt-buttons">
                            <button id="${SCRIPT_ID_PREFIX_ACU}-vector-index-refresh">刷新索引状态</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-vector-index-migrate-legacy">非破坏迁移旧索引</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-vector-index-clear-cache" class="btn-warning">清空临时缓存</button>
                            <button id="${SCRIPT_ID_PREFIX_ACU}-vector-index-delete-current" class="btn-danger">删除当前交火索引</button>
                        </div>
                    </div>

                </div>`;
}
