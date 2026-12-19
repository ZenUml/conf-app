<template>
  <div v-if="compact" class="operations" aria-label="Order API operations">
    <div v-for="op in operations" :key="op.method" class="operation" :class="op.method.toLowerCase()">
      <b>{{ op.method }}</b><code>{{ op.path }}</code><span>{{ op.label }}</span><span aria-hidden="true">⌄</span>
    </div>
  </div>
  <div v-else class="operations">
    <details v-for="op in operations" :key="op.method" :open="op.method === 'GET'" :class="op.method.toLowerCase()">
      <summary class="operation">
        <b>{{ op.method }}</b><code>{{ op.path }}</code><span>{{ op.label }}</span><span aria-hidden="true">⌄</span>
      </summary>
      <div class="operation-detail">
        <h3>{{ op.method === 'GET' ? 'Path parameters' : 'Request body' }}</h3>
        <p v-if="op.method === 'GET'"><code>id</code> · Required integer · Order ID (example: 42)</p>
        <pre v-else>{ "productId": 7, "quantity": 1 }</pre>
        <h3>Example response <span>{{ op.method === 'GET' ? '200 OK' : '201 Created' }}</span></h3>
        <pre>{{ op.response }}</pre>
      </div>
    </details>
    <p class="api-note">These examples send no live API requests.</p>
  </div>
</template>
<script setup lang="ts">
defineProps<{ compact?: boolean }>()
const operations = [
  { method: 'GET', path: '/orders/{id}', label: 'Get order', response: '{\n  "id": 42,\n  "status": "shipped"\n}' },
  { method: 'POST', path: '/orders', label: 'Create order', response: '{\n  "id": 43,\n  "status": "unpaid"\n}' },
]
</script>
<style scoped>
.operations { display: grid; gap: 9px; }
.operation { display: grid; grid-template-columns: 62px 1fr auto 16px; align-items: center; gap: 10px; padding: 7px; font-size: 14px; background: var(--row); }
.operation:last-child, details { border: 1px solid var(--edge); border-radius: 6px; overflow: hidden; }
.get { --row: #ebf4ff; --edge: #94bbed; --badge: #2463ac; }
.post { --row: #e7f8f2; --edge: #79cdb5; --badge: #08795c; }
b { background: var(--badge); color: white; border-radius: 4px; text-align: center; padding: 5px; }
code { color: #173659; font-weight: 700; }
summary { cursor: pointer; }
summary::-webkit-details-marker { display: none; }
details[open] summary > span:last-child { transform: rotate(180deg); }
.operation-detail { padding: 12px 18px; }
h3 { font-size: 15px; }
h3 span { margin-left: 8px; padding: 4px 8px; color: #075d53; background: #d9f1eb; border-radius: 4px; }
pre { padding: 12px; background: #f3f6fa; white-space: pre-wrap; border-radius: 5px; }
.api-note { font-size: .9rem; color: #42526e; }
</style>
