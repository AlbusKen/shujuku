import type { Component } from 'vue';
import type { AcuUiTier } from '../stores/ui-mode-store';
import type { IndependentModuleId_ACU } from '../../service/settings/independent-modules-service';

export const ACU_V2_PAGE_GROUPS = [
  { id: 'memory', title: '记忆模块' },
  { id: 'addons', title: '独立功能' },
] as const;
export type AcuV2PageGroup = typeof ACU_V2_PAGE_GROUPS[number]['id'];

export interface AcuV2Page {
  id: string;
  title: string;
  group: AcuV2PageGroup;
  component: Component;
  minUiTier?: AcuUiTier;
  moduleId?: IndependentModuleId_ACU;
  description?: string;
}
