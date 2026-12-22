<script lang="ts">
  /** Hands the trigger's props to the button that's already there (dropdown-menu-late.svelte). */
  let {
    props,
    give,
  }: { props: Record<string, unknown>; give: (p: Record<string, unknown>) => void } = $props();
  $effect.pre(() => give(props));
</script>
