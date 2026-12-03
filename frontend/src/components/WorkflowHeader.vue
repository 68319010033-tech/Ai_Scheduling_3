<script setup>
defineProps({ title: String, description: String })
</script>

<template>
  <header class="workflow-header">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold tracking-tight sm:text-3xl">{{ title }}</h1>
        <p class="mt-1 max-w-3xl text-sm text-slate-600">{{ description }}</p>
      </div>
      <slot />
    </div>
  </header>
</template>
