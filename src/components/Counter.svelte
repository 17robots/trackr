<script lang="ts">
  let count = $state(0)
</script>

<button class="text-blue-500" onclick={() => count++}>
  clicks: { count }
</button>

