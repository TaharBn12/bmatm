/* Runtime coverage for the room-owned center button and seek slider. */
import assert from 'node:assert/strict';
import { createRoomEnv, wait } from './harness.mjs';

const videoUrl = 'https://media.example/controls.mp4';
const env = createRoomEnv({ search: '?id=ROOMCTL&host=1&v=' + encodeURIComponent(videoUrl) });
try {
  env.sandbox.WT_CONFIG.javaServer.enabled = false;
  env.sandbox.WT_CONFIG.supabase.ready = false;
  await wait(280);
  const room = env.sandbox.WTRoom;
  const { byId } = env;
  const button = byId.get('playPauseBtn');
  const bar = byId.get('progressBar');

  assert.ok(room.session.ready && room.canControl(), 'room is joined before testing the custom controls');
  assert.ok(room.player._video, 'the file player is mounted');
  room.player._video.duration = 100;
  room.player._video.dispatch('loadedmetadata');
  await wait(20);
  room.player._video.currentTime = 12;
  room.player._video.dispatch('timeupdate');

  assert.equal(room.player.isReady(), true, 'the room player reached its media-ready state');
  assert.equal(button.hidden, false, 'the central play/pause action appears only after media is ready');
  assert.equal(button.getAttribute('aria-label'), 'تشغيل الفيديو');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(bar.getAttribute('aria-disabled'), 'false', 'joined users can seek');
  assert.equal(bar.getAttribute('aria-valuemax'), '100');
  assert.equal(bar.getAttribute('aria-valuenow'), '12');
  assert.equal(byId.get('progressFill').style.width, '12%');
  byId.get('progressTip').hidden = true;
  bar.dispatch('pointermove', { clientX: 50, pointerId: 1 });
  assert.equal(byId.get('progressTip').hidden, false, 'hovering reveals the site-owned time tooltip');
  assert.equal(byId.get('progressTip').textContent, '00:50 / 01:40');
  assert.equal(byId.get('progressTip').style.left, '50%');
  bar.dispatch('pointerleave', {});
  assert.equal(byId.get('progressTip').hidden, true, 'leaving the slider hides its tooltip');

  bar.dispatch('pointerdown', { clientX: 70, pointerId: 7, button: 0 });
  assert.equal(bar.classList.contains('is-active'), true, 'dragging activates the custom slider');
  assert.equal(byId.get('progressFill').style.width, '70%', 'drag preview tracks the pointer');
  bar.dispatch('pointermove', { clientX: 80, pointerId: 7 });
  bar.dispatch('pointerup', { clientX: 80, pointerId: 7 });
  assert.equal(room.player.getCurrentTime(), 80, 'pointer release seeks the media');
  assert.equal(room.state.pos, 80, 'the shared room state records the new position');
  assert.equal(bar.classList.contains('is-active'), false, 'pointer release ends slider drag state');
  assert.equal(bar.getAttribute('aria-valuenow'), '80');

  bar.dispatch('keydown', { key: 'ArrowRight', shiftKey: false });
  assert.equal(room.player.getCurrentTime(), 85, 'keyboard arrows seek in five-second increments');
  bar.dispatch('keydown', { key: 'Home' });
  assert.equal(room.player.getCurrentTime(), 0, 'Home seeks to the beginning');
  bar.dispatch('keydown', { key: 'End' });
  assert.equal(room.player.getCurrentTime(), 100, 'End seeks to the end');

  button.click();
  assert.equal(room.player.isPlaying(), true, 'central button starts playback');
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'central button updates its pressed state');
  assert.equal(button.getAttribute('aria-label'), 'إيقاف الفيديو');
  byId.get('clickLayer').click();
  assert.equal(room.player.isPlaying(), false, 'the site-owned video surface toggles playback without exposing iframe UI');
  assert.equal(button.getAttribute('aria-pressed'), 'false');

  room.player._fire('onStateChange', { playing: false, ended: true });
  assert.equal(byId.get('player').classList.contains('is-youtube-ended'), false,
    'non-YouTube media does not receive a YouTube end-screen mask');
  room.player.kind = 'youtube';
  room.player._fire('onStateChange', { playing: false, ended: true });
  assert.equal(byId.get('player').classList.contains('is-youtube-ended'), true,
    'the room covers YouTube end-screen recommendations after playback ends');
  button.click();
  assert.equal(byId.get('player').classList.contains('is-youtube-ended'), false,
    'the custom play button removes the local end-screen cover when replaying');

  console.log('Room player controls: custom center button, pointer/keyboard seek, shared state, and YouTube end-screen mask passed');
} finally {
  env.dispose();
}
