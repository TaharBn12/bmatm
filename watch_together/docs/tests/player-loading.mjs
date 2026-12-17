/* Regression: real readiness, deadlines, retries, cancellation, native HLS and autoplay. */
import assert from 'node:assert/strict';
import { createRoomEnv, wait } from './harness.mjs';

const envs = [];
function make() {
  const env = createRoomEnv({ scripts: ['assets/js/config.js', 'assets/js/util.js', 'assets/js/player.js'] });
  envs.push(env);
  const events = [], ready = [];
  const container = new env.El('div');
  env.body.appendChild(container);
  const player = new env.sandbox.WTPlayer.UnifiedPlayer(container, {
    onReady: event => ready.push(event), onEvent: event => events.push(event),
    onStateChange: event => events.push({ type: 'state', ...event })
  });
  return { ...env, container, player, events, ready, S: env.sandbox.WTPlayer.STATE };
}
const file = name => ({ kind: 'file', src: `https://example.com/${name}.mp4` });
let checks = 0;
try {
  const e = make();
  const pending = e.player.load(file('first'));
  assert.equal(e.player.state, e.S.LOADING);
  assert.equal(e.player.load(file('first')), pending, 'same loading source shares its pending promise');
  assert.notEqual(e.player._video.crossOrigin, 'anonymous', 'plain media playback must not require CORS');
  e.player._video.dispatch('loadedmetadata');
  await pending;
  assert.equal(e.ready.length, 1);
  assert.equal(e.player.isReady(), true);
  checks++;

  let nativeVideoFullscreenCalls = 0;
  const nativeVideo = e.player._video;
  let standardVideoFullscreenCalls = 0;
  nativeVideo.requestFullscreen = () => { standardVideoFullscreenCalls++; return Promise.resolve(); };
  nativeVideo.webkitRequestFullscreen = undefined;
  nativeVideo.controls = false; // The room deliberately hides inline browser controls.
  let nativeControlsAtEntry = false;
  nativeVideo.webkitEnterFullscreen = () => {
    nativeVideoFullscreenCalls++;
    nativeControlsAtEntry = nativeVideo.controls;
    nativeVideo.dispatch('webkitbeginfullscreen');
  };
  assert.equal(await e.player.enterNativeFullscreen(), true,
    'the dedicated WebKit video fullscreen API is used when available');
  assert.equal(nativeVideoFullscreenCalls, 1);
  assert.equal(standardVideoFullscreenCalls, 0, 'WebKit opens the iOS system player before generic element fullscreen');
  assert.equal(nativeControlsAtEntry, true, 'iOS native controls are enabled before entering video fullscreen');
  assert.equal(nativeVideo.controls, true, 'native controls stay visible while the iPhone player is active');
  nativeVideo.dispatch('webkitendfullscreen');
  assert.equal(nativeVideo.controls, false, 'custom room controls are restored after leaving native fullscreen');
  assert.equal(e.player._nativeFullscreenVideo, null, 'native fullscreen state is cleared on exit');
  checks++;

  const standardFullscreen = make();
  const standardLoad = standardFullscreen.player.load(file('standard-fullscreen'), { controls: false });
  standardFullscreen.player._video.dispatch('loadedmetadata');
  await standardLoad;
  const standardVideo = standardFullscreen.player._video;
  standardVideo.controls = false;
  let standardRequests = 0;
  standardVideo.webkitEnterFullscreen = undefined;
  standardVideo.webkitRequestFullscreen = undefined;
  standardVideo.requestFullscreen = () => {
    standardRequests++;
    standardFullscreen.documentStub.fullscreenElement = standardVideo;
    standardFullscreen.documentStub.dispatch('fullscreenchange', {});
    return Promise.resolve();
  };
  assert.equal(await standardFullscreen.player.enterNativeFullscreen(), true,
    'the standard fullscreen API remains a fallback when the dedicated WebKit method is absent');
  assert.equal(standardRequests, 1);
  assert.equal(standardVideo.controls, true, 'native controls stay visible during standard fullscreen');
  standardFullscreen.documentStub.fullscreenElement = null;
  standardFullscreen.documentStub.dispatch('fullscreenchange', {});
  assert.equal(standardVideo.controls, false, 'standard fullscreen exit restores room-owned controls');
  assert.equal(standardFullscreen.player._nativeFullscreenVideo, null);
  checks++;

  const delayedNative = make();
  const delayedLoad = delayedNative.player.load(file('delayed-native'), { controls: false });
  delayedNative.player._video.dispatch('loadedmetadata');
  await delayedLoad;
  delayedNative.player._video.requestFullscreen = undefined;
  delayedNative.player._video.webkitRequestFullscreen = undefined;
  delayedNative.player._video.webkitEnterFullscreen = () => {
    setTimeout(() => delayedNative.player._video.dispatch('webkitbeginfullscreen'), 1350);
  };
  assert.equal(await delayedNative.player.enterNativeFullscreen(), true,
    'a delayed iOS beginfullscreen event is allowed to arrive after the tap');
  delayedNative.player._video.dispatch('webkitendfullscreen');
  assert.equal(delayedNative.player._video.controls, false);
  checks++;

  const nativeFailure = make();
  const nativeFailureLoad = nativeFailure.player.load(file('native-failure'), { controls: false });
  nativeFailure.player._video.dispatch('loadedmetadata');
  await nativeFailureLoad;
  nativeFailure.player._video.requestFullscreen = undefined;
  nativeFailure.player._video.webkitRequestFullscreen = undefined;
  nativeFailure.player._video.webkitEnterFullscreen = () => { throw new Error('fullscreen denied'); };
  assert.equal(await nativeFailure.player.enterNativeFullscreen(), false,
    'a synchronously rejected native fullscreen request reports failure so the room can use its fallback');
  assert.equal(nativeFailure.player._video.controls, false, 'failed native entry restores the room control mode');
  checks++;

  const timeout = make();
  await assert.rejects(timeout.player.load(file('slow'), { timeoutMs: 25 }), /مهلة/);
  assert.equal(timeout.player.state, timeout.S.ERROR);
  assert.equal(timeout.ready.length, 0, 'timeout is not fake readiness');
  assert.equal(timeout.container.querySelector('.spinner').hidden, true);
  assert.equal(timeout.container.querySelector('.player__retry').hidden, false);
  const retry = timeout.player.load(file('slow'));
  timeout.player._video.dispatch('loadedmetadata');
  await retry;
  assert.equal(timeout.player.isReady(), true, 'same source is retryable after error');
  assert.equal(timeout.container.querySelectorAll('.player__frame').length, 1, 'no stale wrappers');
  checks++;

  const cancelled = make();
  const old = cancelled.player.load(file('old')).catch(err => err);
  const oldVideo = cancelled.player._video;
  const next = cancelled.player.load(file('new'));
  assert.equal((await old).code, 'load-cancelled');
  oldVideo.dispatch('loadedmetadata');
  oldVideo.dispatch('error');
  oldVideo.dispatch('play');
  assert.equal(cancelled.player.state, cancelled.S.LOADING, 'old callbacks cannot complete/error the new source');
  assert.equal(cancelled.events.length, 0, 'old media state events are ignored');
  cancelled.player._video.dispatch('loadedmetadata');
  await next;
  assert.equal(cancelled.ready.length, 1);
  assert.equal(cancelled.container.querySelectorAll('.player__frame').length, 1);
  checks++;

  /* Listeners must be attached before load(), even if a cached source responds synchronously. */
  const cached = make();
  const create = cached.documentStub.createElement;
  cached.documentStub.createElement = tag => {
    const el = create(tag);
    if (tag === 'video') el.load = () => el.dispatch('loadedmetadata');
    return el;
  };
  await cached.player.load(file('cached'));
  assert.equal(cached.player.isReady(), true);
  checks++;

  const yt = make();
  const firstApi = yt.sandbox.WTPlayer.loadYouTubeApi();
  yt.documentStub.head.children[0].onerror();
  await assert.rejects(firstApi, /يوتيوب/);
  const secondApi = yt.sandbox.WTPlayer.loadYouTubeApi();
  assert.notEqual(firstApi, secondApi, 'YouTube API rejection must not be cached forever');
  yt.sandbox.YT = { Player: function () {} };
  yt.sandbox.onYouTubeIframeAPIReady();
  await secondApi;
  checks++;

  const switching = make();
  const waitingYT = switching.player.load({ kind: 'youtube', id: 'abcdefghijk' }).catch(err => err);
  const loadedFile = switching.player.load(file('after-youtube'));
  let youtubePlayers = 0;
  switching.sandbox.YT = { Player: function () { youtubePlayers++; } };
  switching.sandbox.onYouTubeIframeAPIReady();
  await wait(1);
  assert.equal(youtubePlayers, 0, 'a late API must not mount a cancelled YouTube player');
  assert.equal((await waitingYT).code, 'load-cancelled');
  switching.player._video.dispatch('loadedmetadata');
  await loadedFile;
  checks++;

  const blockedEmbed = make();
  blockedEmbed.sandbox.YT = {
    Player: function (_holder, config) {
      config.events.onError({ data: 150 });
      return { destroy() {} };
    }
  };
  const blockedVideo = blockedEmbed.player.load({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
  await assert.rejects(blockedVideo, error => error.retryable === false && /يمنع تضمين هذا الفيديو/.test(error.message));
  const blockedLink = blockedEmbed.container.querySelector('.player__open-youtube');
  assert.equal(blockedLink.hidden, false, 'embedding-blocked videos offer an official YouTube link');
  assert.equal(blockedLink.getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.match(blockedEmbed.container.querySelector('.player__overlay--loading').innerHTML,
    /target="_blank" rel="noopener noreferrer"/, 'the fallback link opens safely in a new tab');
  assert.equal(blockedEmbed.container.querySelector('.player__retry').hidden, true,
    'retry is hidden for an embedding restriction that cannot be fixed by reloading');
  assert.match(blockedEmbed.container.querySelector('.player__overlay-text').textContent, /رمز 150/);
  checks++;

  const ytFullscreen = make();
  let ytConfig = null, iframeFullscreenCalls = 0, ytIframe = null, requestedQuality = '';
  ytFullscreen.sandbox.YT = {
    Player: function (_holder, config) {
      ytConfig = config;
      ytIframe = new ytFullscreen.El('iframe');
      ytIframe.requestFullscreen = () => { iframeFullscreenCalls++; return Promise.resolve(); };
      this.getIframe = () => ytIframe;
      this.getAvailableQualityLevels = () => ['hd1080', 'hd720', 'large', 'not-a-quality'];
      this.getPlaybackQuality = () => requestedQuality || 'hd720';
      this.setPlaybackQuality = quality => { requestedQuality = quality; };
      this.mute = () => {};
      this.unMute = () => {};
      this.destroy = () => {};
      setTimeout(() => config.events.onReady(), 0);
      return this;
    }
  };
  await ytFullscreen.player.load({ kind: 'youtube', id: 'dQw4w9WgXcQ' }, { controls: false });
  assert.equal(ytConfig.playerVars.controls, 0, 'YouTube interface stays hidden in the room');
  assert.equal(ytConfig.playerVars.disablekb, 1, 'YouTube keyboard shortcuts stay disabled in the room');
  assert.equal(ytConfig.playerVars.rel, 0, 'YouTube end recommendations are restricted and covered by the room UI');
  assert.equal(ytConfig.playerVars.fs, 0, 'the room disables YouTube’s own fullscreen button');
  assert.deepEqual(Array.from(ytFullscreen.player.getAvailableQualityLevels()), ['hd1080', 'hd720', 'large'],
    'the wrapper exposes only supported quality levels from YouTube');
  assert.equal(ytFullscreen.player.getPlaybackQuality(), 'hd720');
  assert.equal(ytFullscreen.player.setPlaybackQuality('hd1080'), true);
  assert.equal(requestedQuality, 'hd1080', 'quality selection is forwarded to the official player');
  assert.equal(ytFullscreen.player.setPlaybackQuality('not-a-quality'), false,
    'unrecognized quality strings cannot be sent to the player');
  assert.equal(await ytFullscreen.player.enterNativeFullscreen(), true,
    'YouTube iframe receives a native fullscreen request');
  assert.equal(iframeFullscreenCalls, 1);
  assert.equal(ytIframe.getAttribute('allowfullscreen'), 'true');
  assert.match(ytIframe.getAttribute('allow'), /fullscreen/);
  checks++;

  const youtubeDefaults = make();
  let defaultsConfig = null;
  youtubeDefaults.sandbox.YT = {
    Player: function (_holder, config) {
      defaultsConfig = config;
      this.getIframe = () => new youtubeDefaults.El('iframe');
      this.mute = () => {};
      this.unMute = () => {};
      this.destroy = () => {};
      setTimeout(() => config.events.onReady(), 0);
      return this;
    }
  };
  await youtubeDefaults.player.load({ kind: 'youtube', id: 'abcdefghijk' });
  assert.equal(defaultsConfig.playerVars.controls, 1, 'the default player retains native controls outside the room');
  assert.equal(defaultsConfig.playerVars.fs, 1, 'the default player retains its native fullscreen action outside the room');
  checks++;

  const hls = make();
  const callbacks = {};
  hls.sandbox.Hls = class {
    static isSupported() { return true; }
    static Events = { ERROR: 'error' };
    on(name, callback) { callbacks[name] = callback; }
    attachMedia() {}
    loadSource() {}
    destroy() {}
  };
  const loadingHls = hls.player.load({ kind: 'hls', src: 'https://example.com/live.m3u8' });
  assert.equal(hls.player.state, hls.S.LOADING);
  callbacks.error('error', { fatal: true, details: 'manifestLoadError' });
  await assert.rejects(loadingHls, /manifestLoadError/);
  assert.doesNotMatch(hls.container.querySelector('.player__overlay-text').textContent, /لا يدعم/, 'network failure is not an unsupported-browser error');
  checks++;

  const native = make();
  const nativeCreate = native.documentStub.createElement;
  native.documentStub.createElement = tag => {
    const el = nativeCreate(tag);
    if (tag === 'video') el.canPlayType = () => 'probably';
    return el;
  };
  native.sandbox.Hls = class { constructor() { throw new Error('native HLS should not instantiate hls.js'); } };
  const loadingNative = native.player.load({ kind: 'hls', src: 'https://example.com/native.m3u8' });
  assert.equal(native.container.querySelectorAll('video').length, 1);
  native.player._video.dispatch('loadedmetadata');
  await loadingNative;
  assert.equal(native.player.canSync(), true);
  checks++;

  const blocked = make();
  const load = blocked.player.load(file('blocked'));
  blocked.player._video.dispatch('loadedmetadata');
  await load;
  blocked.player._video.play = () => Promise.reject(Object.assign(new Error('gesture required'), { name: 'NotAllowedError' }));
  assert.equal(await blocked.player.play(), false);
  assert.ok(blocked.events.some(event => event.type === 'autoplay-blocked'), 'autoplay failure must reach the room UI');
  checks++;

  const duplicatePlay = make();
  const duplicateLoad = duplicatePlay.player.load(file('duplicate-play'));
  duplicatePlay.player._video.dispatch('loadedmetadata');
  await duplicateLoad;
  let playCalls = 0;
  duplicatePlay.player._video.play = () => {
    playCalls++;
    duplicatePlay.player._video.paused = false;
    return Promise.resolve();
  };
  const playResults = await Promise.all([duplicatePlay.player.play(), duplicatePlay.player.play()]);
  assert.deepEqual(playResults, [true, true]);
  assert.equal(playCalls, 1, 'parallel room sync requests reuse an already-started video');
  checks++;

  const interrupted = make();
  const interruptedLoad = interrupted.player.load(file('interrupted'));
  interrupted.player._video.dispatch('loadedmetadata');
  await interruptedLoad;
  interrupted.player._video.play = () => Promise.reject(Object.assign(
    new Error('The play() request was interrupted by a call to pause.'), { name: 'AbortError' }
  ));
  assert.equal(await interrupted.player.play(), false);
  assert.equal(interrupted.events.length, 0, 'an interrupted play request is not shown as a playback error');
  checks++;

  console.log(`Player loading: ${checks} regression scenarios passed`);
} finally { envs.forEach(env => env.dispose()); }
