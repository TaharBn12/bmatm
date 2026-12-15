/* Runtime regressions for smooth drift correction and single-pass late-join sync. */
import assert from 'node:assert/strict';
import { createRoomEnv, wait } from './harness.mjs';

const env = createRoomEnv({ search: '?id=SYNCFIX&host=1' });
try {
  env.sandbox.WT_CONFIG.javaServer.enabled = false;
  env.sandbox.WT_CONFIG.supabase.ready = false;
  await wait(300);

  const room = env.sandbox.WTRoom;
  assert.ok(room.session.ready, 'room is ready before sync regression checks');
  const seekCalls = [];
  const playerCalls = [];
  const originalSeek = room.player.seek.bind(room.player);
  const originalPlay = room.player.play.bind(room.player);
  room.player.seek = position => {
    seekCalls.push(Number(position));
    playerCalls.push('seek');
    return originalSeek(position);
  };
  room.player.play = (...args) => {
    playerCalls.push('play');
    return originalPlay(...args);
  };

  const firstUrl = 'https://media.example/sync-first.mp4';
  assert.equal(room.setVideo(firstUrl), true, 'first test source loads');
  await wait(20);
  let video = room.player._video;
  video.duration = 120;
  video.dispatch('loadedmetadata');
  await wait(25);
  assert.equal(room.player.isReady(), true, 'first test source is ready');
  assert.equal(seekCalls.length, 1, 'the initial room position is applied once');

  const secondUrl = 'https://media.example/sync-late-join.mp4';
  const remoteState = (rev, position, overrides = {}) => ({
    url: secondUrl, kind: 'file', playing: true, pos: position, t: Date.now(),
    rev, updatedBy: 'sync-peer', updatedByName: 'sync-peer', ...overrides
  });
  const beforeRemoteLoad = seekCalls.length;
  const beforeRemoteCalls = playerCalls.length;
  room.onRemoteState(remoteState(100, 40));
  video = room.player._video;
  video.duration = 120;
  video.dispatch('loadedmetadata');
  await wait(30);
  assert.equal(room.player.isReady(), true, 'late-join source is ready');
  assert.equal(seekCalls.length, beforeRemoteLoad + 1,
    'a newly loaded source is positioned once, avoiding a second startup seek');
  assert.ok(Math.abs(seekCalls.at(-1) - 40) < 0.5, 'late join seeks to the timestamp-adjusted shared position');
  assert.deepEqual(playerCalls.slice(beforeRemoteCalls, beforeRemoteCalls + 2), ['seek', 'play'],
    'late-join playback starts only after one synchronized seek');
  assert.equal(room.player.isPlaying(), true, 'late join starts playback after positioning');

  const afterInitialPositioning = seekCalls.length;
  video.currentTime = 39;
  room.onRemoteState(remoteState(101, 40));
  assert.equal(seekCalls.length, afterInitialPositioning, 'one-second drift is corrected without a disruptive seek');
  assert.ok(video.playbackRate > 1 && video.playbackRate <= 1.06,
    'small drift receives a gentle bounded speed correction');

  video.currentTime = 40;
  room.onRemoteState(remoteState(102, 40));
  assert.equal(video.playbackRate, 1, 'playback returns to normal speed inside the sync deadband');

  video.currentTime = 39;
  video.dispatch('waiting');
  assert.equal(video.playbackRate, 1, 'buffering cancels rate correction rather than compounding stalls');
  room.onRemoteState(remoteState(103, 40));
  assert.equal(video.playbackRate, 1, 'shared updates do not adjust speed while the media is buffering');
  await wait(270);
  video.dispatch('playing');
  assert.ok(video.playbackRate > 1, 'sync is recalculated smoothly after buffering clears');

  env.sandbox.WT_CONFIG.sync.hardSeekCooldownMs = 1;
  video.currentTime = 0;
  room.onRemoteState(remoteState(104, 40));
  const afterLargeDrift = seekCalls.length;
  assert.equal(afterLargeDrift, afterInitialPositioning + 1, 'a large drift receives one hard resynchronization');

  env.sandbox.WT_CONFIG.sync.hardSeekCooldownMs = 8000;
  video.currentTime = 0;
  room.onRemoteState(remoteState(105, 40));
  assert.equal(seekCalls.length, afterLargeDrift, 'the cooldown prevents repeated hard seeks during recovery');

  console.log('Room playback sync: single startup seek, gentle drift correction, buffering recovery, and hard-seek cooldown passed');
} finally {
  env.dispose();
}
