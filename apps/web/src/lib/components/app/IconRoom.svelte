<script lang="ts">
  /** An icon's room until the icon is loaded: what's beside it doesn't move as it comes */
  let { class: className = '' }: { class?: string } = $props();
</script>

<span class={className} aria-hidden="true"></span>
