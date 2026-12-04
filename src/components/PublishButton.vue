<template>
  <div class="save-and-exit inline-block">
    <button aria-label="Publish" :aria-busy="loading ? 'true' : 'false'" class="flex items-center gap-1.5 bg-blue-600 px-3 h-7 text-white text-sm font-medium rounded-md hover:bg-blue-700 active:bg-blue-800 disabled:bg-gray-300 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_#fff,0_0_0_4px_#0C66E4] motion-safe:enabled:active:scale-95 transition-[background-color,transform] duration-fast ease-snap" @click="saveAndExit" :disabled="disabled || loading">
      <svg v-if="loading" class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
      <span>{{ label }}</span>
    </button>
  </div>
</template>

<script>
export default {
  name: "PublishButton",
  props: ['saveAndExit', 'disabled', 'loading', 'retry'],
  computed: {
    label() {
      if (!this.loading) return 'Publish';
      // Set by Header.vue while an automatic retry is pending.
      if (this.retry?.attempt) return `Retrying… (${this.retry.attempt}/${this.retry.maxAttempts})`;
      return 'Publishing…';
    },
  },
}
</script>
