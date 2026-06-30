<script setup lang="ts">
import { onMounted, ref } from "vue";

type Config = { hotkey: string; retrieveK: number; agent: string; model: string; kbDir: string };

const emit = defineEmits<{ close: [] }>();
const cfg = ref<Config | null>(null);
const indexPath = ref("");
const status = ref("");

onMounted(async () => {
  cfg.value = (await window.smartTabSettings.getConfig()) as unknown as Config;
});

async function index() {
  const s = await window.smartTabSettings.indexPaths([indexPath.value]);
  status.value = `indexed ${s.files} files, ${s.chunks} chunks`;
}

async function save() {
  if (cfg.value) await window.smartTabSettings.saveConfig(cfg.value as unknown as Record<string, unknown>);
  emit("close");
}
</script>

<template>
  <div v-if="cfg" class="settings">
    <label>Hotkey <input v-model="cfg.hotkey" /></label>
    <label>Top-K <input type="number" v-model.number="cfg.retrieveK" /></label>
    <label>Agent <input v-model="cfg.agent" /></label>
    <label>Model <input v-model="cfg.model" /></label>
    <label>KB Dir <input v-model="cfg.kbDir" /></label>
    <div class="index-row">
      <input v-model="indexPath" placeholder="path to .md/.txt or folder" />
      <button @click="index">Index</button>
    </div>
    <div class="status">{{ status }}</div>
    <div class="actions">
      <button @click="save">Save</button>
      <button @click="emit('close')">Close</button>
    </div>
  </div>
</template>
