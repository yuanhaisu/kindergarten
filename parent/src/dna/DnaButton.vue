<template>
  <button
    class="dna-button"
    :class="['is-' + type, 'is-' + size, { 'is-block': block, 'is-disabled': disabled, 'is-pill': pill, 'is-muted': disabled && mutedDisabled }]"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :aria-haspopup="ariaHaspopup"
    :aria-expanded="ariaExpanded"
    :aria-controls="ariaControls"
    :aria-pressed="ariaPressed"
    hover-class="none"
    @click="$emit('click', $event)"
  >
    <slot />
  </button>
</template>

<script setup>
defineProps({
  type: { type: String, default: "primary" },
  size: { type: String, default: "md" },
  block: { type: Boolean, default: true },
  disabled: { type: Boolean, default: false },
  mutedDisabled: { type: Boolean, default: false },
  pill: { type: Boolean, default: false },
  ariaLabel: { type: String, default: undefined },
  ariaHaspopup: { type: String, default: undefined },
  ariaExpanded: { type: [String, Boolean], default: undefined },
  ariaControls: { type: String, default: undefined },
  ariaPressed: { type: [String, Boolean], default: undefined }
})
defineEmits(["click"])
</script>

<style scoped lang="scss">
.dna-button {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid transparent;
  border-radius: $border-radius-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.2;
  transition: opacity $animation-duration-fast $animation-easing-default;
}

.dna-button.is-block {
  width: 100%;
}

.dna-button.is-pill {
  border-radius: $border-radius-full;
}

.dna-button.is-sm {
  height: 64rpx;
  padding: 0 $spacing-xl;
  font-size: $typography-font-size-sm;
}

.dna-button.is-md {
  height: 88rpx;
  padding: 0 $spacing-xl;
  font-size: $typography-font-size-base;
}

.dna-button.is-lg {
  height: 104rpx;
  padding: 0 $spacing-xl;
  font-size: $typography-font-size-lg;
}

.dna-button.is-primary {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.dna-button.is-secondary {
  border-color: $color-identity-dna-hair-strong;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
}

.dna-button.is-ghost {
  background: transparent;
  color: $color-identity-dna-pine;
}

.dna-button.is-danger {
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
}

.dna-button.is-disabled {
  opacity: 0.55;
}

.dna-button:active {
  opacity: 0.75;
}

.dna-button.is-disabled.is-muted {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine;
  opacity: 1;
}
</style>
