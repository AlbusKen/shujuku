<template>
  <section class="acu-v2-log-viewer-page">
    <AcuPanel title="运行日志" description="查看运行与错误日志以辅助排查问题。">
      <p class="acu-v2-log-viewer-page__hint">日志视图将在下一阶段从高级工具页迁移至此。</p>
    </AcuPanel>
  </section>
</template>

<script setup lang="ts">
import AcuPanel from '../components/_lib/AcuPanel.vue';
</script>

<style scoped>
.acu-v2-log-viewer-page {
  min-height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.acu-v2-log-viewer-page__hint {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
}
</style>
