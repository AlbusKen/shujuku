<template>
  <section class="acu-v2-sql-console-page">
    <AcuPanel title="SQL 控制台" description="管理存储引擎并直接执行 SQL 查询或修改。">
      <p class="acu-v2-sql-console-page__hint">SQL 控制台与存储模式切换将在下一阶段迁移至此。</p>
    </AcuPanel>
  </section>
</template>

<script setup lang="ts">
import AcuPanel from '../components/_lib/AcuPanel.vue';
</script>

<style scoped>
.acu-v2-sql-console-page {
  min-height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.acu-v2-sql-console-page__hint {
  margin: 0;
  color: var(--acu-text-3);
  font-size: var(--acu-font-size-body, 12px);
}
</style>
