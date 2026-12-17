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
let iosEnv = null;
let iosYoutubeEnv = null;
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
  assert.equal(room.player._video.controls, false, 'desktop uses the site-owned player controls');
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
  assert.equal(room.player.isPlaying(), true, 'the first tap on the video surface only reveals controls; it does not pause playback');
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'the play state is unchanged by the reveal tap');
  assert.equal(playerElement.classList.contains('is-ui-hidden'), false, 'pressing the video surface reveals the custom action again');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'pressing the video surface also reveals navigation and fullscreen controls');
  byId.get('clickLayer').click();
  assert.equal(room.player.isPlaying(), true, 'additional taps on the video surface do not pause playback');
  button.click();
  assert.equal(room.player.isPlaying(), false, 'playback pauses only when the user taps the visible pause control');
  button.click();
  assert.equal(room.player.isPlaying(), true, 'the visible play control resumes playback');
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
  byId.get('clickLayer').click();
  assert.equal(room.player.isPlaying(), true, 'the first tap after auto-hide reveals controls without stopping playback');
  assert.equal(stageElement.classList.contains('is-ui-hidden'), false, 'clicking the video surface reveals its controls');
  button.click();
  assert.equal(room.player.isPlaying(), false, 'the revealed pause control stops playback only when selected');
  button.click();
  assert.equal(room.player.isPlaying(), true, 'the revealed play control resumes playback when selected');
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

  iosEnv = createRoomEnv({
    search: '?id=ROOMIOS&host=1&v=' + encodeURIComponent(videoUrl),
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  });
  iosEnv.sandbox.WT_CONFIG.javaServer.enabled = false;
  iosEnv.sandbox.WT_CONFIG.supabase.ready = false;
  await wait(280);
  const iosRoom = iosEnv.sandbox.WTRoom;
  const iosVideo = iosRoom.player._video;
  assert.ok(iosRoom.session.ready && iosRoom.canControl(), 'the iPhone test room is joined');
  assert.ok(iosVideo, 'the iPhone native video element is mounted');
  assert.equal(iosVideo.controls, true, 'iPhone uses Safari/iOS native controls inline');
  assert.equal(iosVideo.getAttribute('controls'), '', 'the native controls attribute stays present outside fullscreen');
  assert.equal(iosVideo.playsInline, true, 'native controls can remain inline until the user chooses fullscreen');
  assert.equal(iosVideo.getAttribute('playsinline'), '', 'the standard inline playback attribute is preserved');
  assert.equal(iosVideo.getAttribute('webkit-playsinline'), '', 'Safari is explicitly allowed to keep the video inline');
  assert.equal(iosEnv.byId.get('player').classList.contains('is-native-player'), true,
    'the iPhone player is marked to pass taps directly to the native controls');
  assert.equal(iosEnv.byId.get('playPauseBtn').hidden, true, 'the custom center button is replaced by iOS controls');
  assert.equal(iosEnv.byId.get('ctrlbar').hidden, true, 'the custom seek bar is replaced by the native seek controls');
  assert.equal(iosEnv.byId.get('videoFullscreenBtn').hidden, true,
    'iOS uses the native fullscreen control on the video instead of the site button');

  const qualityRequests = [];
  let selectedQuality = 'hd720';
  let youtubeCurrentTime = 0;
  let youtubeState = -1;
  let youtubeConfig = null;
  iosYoutubeEnv = createRoomEnv({
    search: '?id=ROOMYTIOS&host=1&v=' + encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    globals: {
      YT: {
        Player: function (_holder, config) {
          youtubeConfig = config;
          this.getIframe = () => ({ setAttribute() { } });
          this.getAvailableQualityLevels = () => ['hd1080', 'hd720', 'large'];
          this.getPlaybackQuality = () => selectedQuality;
          this.setPlaybackQuality = quality => { qualityRequests.push(quality); selectedQuality = quality; };
          this.getDuration = () => 100;
          this.getCurrentTime = () => youtubeCurrentTime;
          this.getVideoLoadedFraction = () => 0.5;
          this.getPlayerState = () => youtubeState;
          this.seekTo = seconds => { youtubeCurrentTime = seconds; };
          this.playVideo = () => { youtubeState = 1; config.events.onStateChange({ data: 1 }); };
          this.pauseVideo = () => { youtubeState = 2; config.events.onStateChange({ data: 2 }); };
          this.mute = () => { };
          this.unMute = () => { };
          this.setVolume = () => { };
          this.destroy = () => { };
          setTimeout(() => config.events.onReady(), 0);
        }
      }
    }
  });
  iosYoutubeEnv.sandbox.WT_CONFIG.javaServer.enabled = false;
  iosYoutubeEnv.sandbox.WT_CONFIG.supabase.ready = false;
  await wait(320);
  const youtubeRoom = iosYoutubeEnv.sandbox.WTRoom;
  const qualityControl = iosYoutubeEnv.byId.get('youtubeQualityControl');
  const qualitySelect = iosYoutubeEnv.byId.get('youtubeQualitySelect');
  assert.ok(youtubeRoom.session.ready && youtubeRoom.canControl(), 'the iPhone YouTube room is joined');
  assert.equal(youtubeRoom.player.isReady(), true, 'the official YouTube player is ready');
  assert.equal(youtubeRoom.player._video, null, 'YouTube continues through its official iframe player');
  assert.equal(youtubeConfig.playerVars.controls, 0, 'YouTube’s full toolbar is hidden on iPhone');
  assert.equal(youtubeConfig.playerVars.fs, 0, 'the iPhone YouTube view omits its fullscreen toolbar action');
  assert.equal(youtubeConfig.playerVars.playsinline, 1, 'YouTube remains inline behind the room controls');
  assert.equal(iosYoutubeEnv.byId.get('ctrlbar').hidden, false, 'the room navigation bar remains visible for iPhone YouTube');
  assert.equal(iosYoutubeEnv.byId.get('playPauseBtn').hidden, false, 'the room pause/play button remains visible for iPhone YouTube');
  assert.equal(iosYoutubeEnv.byId.get('videoFullscreenBtn').hidden, false, 'the room fullscreen button remains available for iPhone YouTube');
  assert.equal(qualityControl.hidden, false, 'the quality selector appears when YouTube reports available levels');
  assert.equal(qualitySelect.disabled, false, 'joined participants can change local playback quality');
  assert.equal(qualitySelect.value, 'hd720', 'the selector reflects YouTube’s current quality');
  qualitySelect.value = 'hd1080';
  qualitySelect.dispatch('change', {});
  assert.deepEqual(qualityRequests, ['hd1080'], 'the quality selector requests the chosen level through YouTube');
  iosYoutubeEnv.byId.get('progressBar').dispatch('pointerdown', { clientX: 45, pointerId: 4, button: 0 });
  iosYoutubeEnv.byId.get('progressBar').dispatch('pointerup', { clientX: 45, pointerId: 4 });
  assert.equal(youtubeRoom.player.getCurrentTime(), 45, 'the room navigation bar seeks within YouTube playback');
  iosYoutubeEnv.byId.get('playPauseBtn').click();
  assert.equal(youtubeRoom.player.isPlaying(), true, 'the room play/pause button starts YouTube');
  iosYoutubeEnv.byId.get('playPauseBtn').click();
  assert.equal(youtubeRoom.player.isPlaying(), false, 'the room play/pause button pauses YouTube');

  const youtubeStage = iosYoutubeEnv.byId.get('stage');
  const youtubeFullscreenButton = iosYoutubeEnv.byId.get('videoFullscreenBtn');
  let youtubeStageFullscreenRequests = 0;
  youtubeStage.requestFullscreen = options => {
    youtubeStageFullscreenRequests++;
    iosYoutubeEnv.documentStub.fullscreenElement = youtubeStage;
    iosYoutubeEnv.documentStub.dispatch('fullscreenchange', {});
    return Promise.resolve(options);
  };
  iosYoutubeEnv.documentStub.exitFullscreen = () => {
    iosYoutubeEnv.documentStub.fullscreenElement = null;
    iosYoutubeEnv.documentStub.dispatch('fullscreenchange', {});
    return Promise.resolve();
  };
  youtubeFullscreenButton.click();
  await wait(20);
  assert.equal(youtubeStageFullscreenRequests, 1, 'iPhone YouTube fullscreen expands the room stage, not the inaccessible iframe alone');
  assert.equal(iosYoutubeEnv.documentStub.fullscreenElement, youtubeStage, 'the stage enters native fullscreen');
  assert.equal(qualityControl.hidden, false, 'quality selection remains part of the fullscreen stage');
  youtubeFullscreenButton.click();
  await wait(20);
  assert.equal(iosYoutubeEnv.documentStub.fullscreenElement, null, 'the room fullscreen button exits the expanded YouTube stage');

  console.log('Room player controls: iPhone YouTube seek/pause/quality/fullscreen, Safari native controls for direct video, and auto-hide passed');
} finally {
  if (fakeClock) fakeClock.restore();
  if (iosEnv) iosEnv.dispose();
  if (iosYoutubeEnv) iosYoutubeEnv.dispose();
  env.dispose();
}
