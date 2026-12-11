<script lang="ts">
  import { onMount } from 'svelte';
  import * as plan from '#lib/motion/runtime/plan.js';
  import * as runtime from '#lib/motion/runtime/play.js';
  import * as checks from '#lib/motion/runtime/self-check.js';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';

  /**
   * The runtime's primitives on bare boxes, for the per-primitive conformance specs in a real
   * browser (e2e-motion/conform-*.spec.ts; docs/decisions/one-motion-runtime.md, "Kept:
   * … one conformance spec per primitive"). The specs drive it through `window.__mr`; the page
   * itself only holds the boxes and a Svelte `{#if}` for `motionIn`/`motionOut`.
   */

  let shown = $state(false);

  onMount(() => {
    (window as unknown as { __mr: unknown }).__mr = {
      ...plan,
      ...runtime,
      reports: checks.reports,
      clearReports: checks.clearReports,
      show: (v: boolean) => (shown = v),
      pop: preset('pop', { side: 'bottom' }),
    };
    // (The app's boot shell stands over the page until a page takes it away.)
    document.getElementById('boot-shell')?.remove();
    document.documentElement.dataset.conformReady = '';
  });
</script>

<div class="conform">
  <p>Motion runtime conformance boxes (driven by e2e-motion/conform.spec.ts).</p>
  <div class="row">
    <div class="box" data-box="a"></div>
  </div>
  <div class="row">
    <div class="box" data-box="b"></div>
  </div>
  <div class="row">
    <div class="box" data-box="c"></div>
  </div>
  <div class="row">
    {#if shown}
      <div
        class="box"
        data-box="pop"
        data-state="open"
        in:motionIn={{ preset: preset('pop', { side: 'bottom' }) }}
        out:motionOut={{ preset: preset('pop', { side: 'bottom' }) }}
      ></div>
    {/if}
  </div>
</div>

<style>
  .conform {
    position: absolute;
    inset: 0;
    padding: 16px;
    overflow: hidden;
    background: rgb(255 255 255);
    color: rgb(0 0 0);
  }
  .row {
    height: 120px;
    padding-left: 300px;
  }
  .box {
    width: 100px;
    height: 100px;
    background: rgb(0 0 255);
  }
</style>
