<script setup lang="ts">
import { VPButton } from 'vitepress/theme'
import { onBeforeUnmount, ref, watch } from 'vue'

const prompt =
  'Install awaywork for me, following\nhttps://andreaprovenzale.github.io/awaywork/install.md'

const root = ref<HTMLElement>()
const open = ref(false)
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  open.value = true
  await navigator.clipboard.writeText(prompt.replace('\n', ' '))
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    copied.value = false
  }, 2000)
}

// Touch has no hover or reliable blur, so a tap outside closes it.
function outside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) open.value = false
}
watch(open, (value) =>
  value
    ? document.addEventListener('pointerdown', outside)
    : document.removeEventListener('pointerdown', outside),
)
onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('pointerdown', outside)
})
</script>

<template>
  <div class="install">
    <div
      ref="root"
      class="copy"
      @mouseenter="open = true"
      @mouseleave="open = false"
      @focusin="open = true"
      @focusout="open = false"
    >
      <button
        type="button"
        class="button"
        aria-describedby="install-prompt"
        @click="copy"
      >
        <svg v-if="copied" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true">
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
        Install with your agent
      </button>
      <div v-show="open" class="popover">
        <div class="panel" @click="copy">
          <p class="head" aria-live="polite">
            {{ copied ? 'Copied' : 'Click to copy this line' }}
          </p>
          <code id="install-prompt">{{ prompt }}</code>
          <p>
            Paste it into <code>Claude Code</code>, <code>Codex</code> or any
            coding agent. It installs the CLI and the <code>/away</code> skill,
            which sets awaywork up with you and writes the config only on your
            yes.
          </p>
        </div>
      </div>
    </div>
    <VPButton
      tag="a"
      size="big"
      theme="alt"
      text="Install by hand"
      href="/guide/getting-started#by-hand"
    />
  </div>
</template>

<style scoped>
.install {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  padding-top: 24px;
}

.copy {
  position: relative;
}

.button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--vp-button-brand-border);
  border-radius: 24px;
  padding: 0 20px 0 24px;
  line-height: 46px;
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--vp-button-brand-text);
  background-color: #5672cd;
  transition: background-color 0.25s;
}

.button:hover {
  background-color: #6b85dd;
}

.button svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.popover {
  position: absolute;
  top: 100%;
  left: 50%;
  z-index: 10;
  width: min(480px, calc(100vw - 48px));
  padding-top: 8px;
  transform: translateX(-50%);
  text-align: left;
}

.panel {
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  padding: 16px;
  background-color: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
  cursor: pointer;
}

.panel p {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--vp-c-text-2);
}

.panel .head {
  margin-bottom: 8px;
}

.panel > code {
  display: block;
  margin-bottom: 12px;
  border-radius: 8px;
  padding: 12px;
  font-size: 12px;
  line-height: 20px;
  white-space: pre-line;
  overflow-wrap: anywhere;
  color: var(--vp-c-text-1);
  border: 1px solid var(--vp-c-divider);
  background-color: var(--vp-code-block-bg);
}

.panel p code {
  border-radius: 4px;
  padding: 2px 5px;
  font-size: 12px;
  color: var(--vp-c-text-1);
  background-color: var(--vp-code-bg);
}

@media (min-width: 640px) {
  .install {
    padding-top: 32px;
  }
}

@media (min-width: 960px) {
  .install {
    justify-content: flex-start;
  }

  .popover {
    left: 0;
    transform: none;
  }
}
</style>
