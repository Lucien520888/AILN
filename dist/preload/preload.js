/**
 * preload phase — after mod merge, before the engine starts.
 * Attach UI on `:storyready`, when SugarCube is fully operational.
 */
(() => {
  const ailn = window.ailn;
  if (!ailn) {
    console.error('[AILN] preload: window.ailn missing');
    return;
  }
  let attached = false;
  const doAttach = () => {
    if (attached) return;
    // Need a real SugarCube game state, not the title screen.
    const vars = window.SugarCube && window.SugarCube.State && window.SugarCube.State.variables;
    if (!vars) return;
    attached = true;
    try {
      ailn.attach();
      console.log('[AILN] preload: attached');
    } catch (e) {
      console.error('[AILN] storyready attach failed:', e);
    }
  };
  if (window.jQuery) {
    $(document).one(':storyready', doAttach);
  }
  // Fallback: some WebViews do not surface :storyready reliably. Poll for a
  // live game state so attach always runs once the story is actually loaded.
  const timer = setInterval(() => {
    doAttach();
    if (attached) clearInterval(timer);
  }, 400);
  setTimeout(() => clearInterval(timer), 30000);
})();
