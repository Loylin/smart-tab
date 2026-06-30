<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import Settings from "./Settings.vue";

type Message = { role: "user" | "assistant"; text: string };

const showSettings = ref(false);
const input = ref("");
const messages = ref<Message[]>([]);
let unsubscribe: (() => void) | null = null;

onMounted(() => {
  unsubscribe = window.smartTab.onDelta((d) => {
    if (d.type === "text") {
      const last = messages.value[messages.value.length - 1];
      if (last?.role === "assistant") last.text += d.text ?? "";
    }
  });
});

onBeforeUnmount(() => unsubscribe?.());

async function submit() {
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  messages.value.push({ role: "user", text }, { role: "assistant", text: "" });
  await window.smartTab.ask(text);
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter") void submit();
  if (e.key === "Escape") void window.smartTab.hide();
}
</script>

<template>
  <div class="shell">
    <button class="gear" @click="showSettings = true">⚙</button>
    <input
      v-model="input"
      autofocus
      placeholder="问点什么…"
      @keydown="onKey"
    />
    <div class="messages">
      <div v-for="(m, i) in messages" :key="i" :class="m.role">{{ m.text }}</div>
    </div>
    <Settings v-if="showSettings" @close="showSettings = false" />
  </div>
</template>
