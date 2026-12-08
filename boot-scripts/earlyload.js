/**
 * earlyload phase — async, before the mod's data is merged into the game.
 * Only cheap preparation here: no game state, no DOM.
 */
(async () => {
  const ailn = window.ailn;
  if (!ailn) {
    console.error('[AILN] earlyload: window.ailn missing');
    return;
  }
  try {
    await ailn.init();
  } catch (e) {
    console.error('[AILN] earlyload init failed:', e);
  }
})();
