import { isIndependentModuleEnabled_ACU } from '../settings/independent-modules-service';

export function isContentReplaceEnabledBySettings(): boolean {
  return isIndependentModuleEnabled_ACU('contentReplace');
}
