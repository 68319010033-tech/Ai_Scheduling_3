<script setup>
import { useRoute } from 'vue-router'
const route = useRoute()
</script>
<template>
  <h1 class="text-2xl font-bold">{{ route.meta.title }}</h1>
  <div class="card mt-4 max-w-xl">
    <p>หน้านี้ยังไม่เปิดใช้งาน</p>
    <p class="text-sm text-slate-500">{{ route.meta.note }}</p>
  </div>
</template>
