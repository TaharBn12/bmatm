/* Runtime coverage for the room-owned center button and seek slider. */
import assert from 'node:assert/strict';
import { createRoomEnv, wait } from './harness.mjs';

function createFakeClock(target) {
  const nativeSetTimeout = target.setTimeout;
  const nativeClearTimeout = target.clearTimeout;
  const timers = new Map();
  let now = 0;
  let sequence = 0;
  target.setTimeout = (callback, delay = 0, ...args) => {
    const id = { testTimer: ++sequence };
    timers.set(id, { at: now + Math.max(0, Number(delay) || 0), callback: () => callback(...args) });
    return id;
  };
  target.clearTimeout = id => {
    if (!timers.delete(id)) nativeClearTimeout(id);
  };
  return {
    advanceBy(ms) {
      const end = now + ms;
      while (true) {
        let nextId = null;
        let nextTimer = null;
        for (const [id, timer] of timers) {
          if (timer.at <= end && (!nextTimer || timer.at < nextTimer.at)) {
            nextId = id;
            nextTimer = timer;
          }
        }
        if (!nextTimer) break;
        timers.delete(nextId);
        now = nextTimer.at;
        nextTimer.callback();
      }
      now = end;
    },
    restore() {
      timers.clear();
      target.setTimeout = nativeSetTimeout;
      target.clearTimeout = nativeClearTimeout;
    }
  };
}

const videoUrl = 'https://media.example/controls.mp4';
const env = createRoomEnv({ search: '?id=ROOMCTL&host=1&v=' + encodeURIComponent(videoUrl) });
let fakeClock = null;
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

  fakeClock = createFakeClock(env.sandbox);
  const playerElement = byId.get('player');
  const stageElement = byId.get('stage');
  const fullscreenButton = byId.get('videoFullscreenBtn');
  const video = room.player._video;
  button.click();
  assert.equal(room.player.isPlaying(), true, 'central button starts playback');
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'central button updates its pressed state');
  assert.equal(button.getAttribute('aria-label'), 'إيقاف الفيديو');
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'the custom action remains visible as playback starts');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'seek and fullscreen controls remain visible during the grace period');
  fakeClock.advanceBy(2999);
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'the custom action stays visible for the full three-second grace period');
  fakeClock.advanceBy(1);
  assert.equal(playerElement.classList.contains('is-ui-hidden'), true, 'the custom action hides after three seconds of playback');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'the seek bar hides with the central control');

  byId.get('clickLayer').click();
  assert.equal(room.player.isPlaying(), false, 'the site-owned video surface toggles playback without exposing iframe UI');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'pressing the video surface reveals the custom action again');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'pressing the video surface also reveals navigation and fullscreen controls');

  button.click();
  assert.equal(room.player.isPlaying(), true, 'the central button resumes playback');
  video.dispatch('stalled');
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'a stalled network request reveals the control');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'a network stall reveals the seek and fullscreen controls');
  fakeClock.advanceBy(4000);
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'controls stay visible while the network remains stalled');
  video.dispatch('playing');
  fakeClock.advanceBy(3000);
  assert.equal(playerElement.classList.contains('is-ui-hidden'), true, 'the control hides again after playback recovers');
  video.dispatch('waiting');
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'buffering reveals the control and cancels its hide timer');
  video.dispatch('playing');
  fakeClock.advanceBy(3000);
  assert.equal(playerElement.classList.contains('is-ui-hidden'), true, 'recovered playback starts a fresh three-second timer');

  stageElement.dispatch('pointermove', { clientX: 20 });
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'pointer movement alone does not reveal hidden controls');
  stageElement.dispatch('pointerdown', { clientX: 80 });
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'a pointer press without a click does not reveal controls');
  stageElement.dispatch('focusin', {});
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'keyboard focus alone does not reveal hidden controls');
  await wait(330); // pass the intentional double-click debounce on the player surface
  byId.get('clickLayer').click();
  assert.equal(room.player.isPlaying(), false, 'clicking the video surface toggles playback');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'clicking the video surface reveals its controls');
  button.click();
  assert.equal(room.player.isPlaying(), true, 'the revealed play button resumes playback');
  bar.dispatch('pointerdown', { clientX: 25, pointerId: 8, button: 0 });
  bar.dispatch('pointermove', { clientX: 45, pointerId: 8 });
  bar.dispatch('pointerup', { clientX: 45, pointerId: 8 });
  assert.equal(room.player.getCurrentTime(), 45, 'seeking from the revealed progress bar still works');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'scrubbing the progress bar keeps controls visible');
  fakeClock.advanceBy(3000);
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'controls auto-hide after a seek completes');
  bar.dispatch('pointermove', { clientX: 60 });
  assert.equal(stageElement.classList.contains('is-ui-hidden'), true, 'hovering over the seek strip does not reveal controls');
  fullscreenButton.click();
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'using the fullscreen button reveals the player controls');
  video.pause();
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'an automatic media pause reveals the control immediately');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'an automatic media pause reveals all player controls');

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
  if (fakeClock) fakeClock.restore();
  env.dispose();
}
