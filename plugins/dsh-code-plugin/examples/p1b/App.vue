<template>
  <div class="app">{{ message }}</div>
</template>

<script setup>
import { ref } from 'vue'
const message = ref('hello from Vue')
</script>

<style scoped>
.app { color: #4d6bfe; }
</style>
