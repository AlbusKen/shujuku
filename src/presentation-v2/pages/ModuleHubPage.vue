<template>
  <section class="acu-v2-module-hub-page">
    <AcuPanel title="模块管理" description="按需开启或关闭独立附加模块与高阶工具。">
      <p class="acu-v2-module-hub-page__hint">模块开关总览将在下一阶段完成。</p>
    </AcuPanel>
  </section>
</template>

<script setup lang="ts">
import AcuPanel from '../components/_lib/AcuPanel.vue';
</script>

<style scoped>
.acu-v2-module-hub-page {
  min-height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.acu-v2-module-hub-page__hint {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
}
</style>
