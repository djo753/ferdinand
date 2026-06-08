// Entry point: build the game and start it.
import { Game } from './game.js';

const game = new Game();
window.__ferdinand = game;   // handy for live tweaking from the console

game.start().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) {
    el.classList.remove('hidden');
    el.innerHTML = `<div class="load-card"><b>Failed to load</b><br><small>${err.message}</small>` +
      `<br><br><small>Run from a local web server (see README).</small></div>`;
  }
});
