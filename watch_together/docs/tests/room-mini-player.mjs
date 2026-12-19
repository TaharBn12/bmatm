/* In-page mini-player and room switching must keep the active media element alive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomEnv, wait } from './harness.mjs';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const roomHtml = read('room.html');
const roomJs = read('assets/js/room.js');
const css = read('assets/css/app.css');

for (const id of ['miniPlayerDock', 'miniPlayerTitle', 'miniBrowseRoomsBtn', 'miniRestoreBtn',
  'miniBrowseActionBtn', 'roomPickerModal', 'roomPickerList', 'roomPickerSearch', 'roomPickerRefreshBtn']) {
  assert.match(roomHtml, new RegExp('id="' + id + '"'), `room markup includes ${id}`);
}
assert.match(roomHtml, /assets\/js\/rooms\.js/, 'the room page loads the shared room catalogue client');
assert.match(roomHtml, /role="dialog" aria-modal="true" aria-labelledby="roomPickerTitle"/, 'the room chooser is an accessible in-page dialog');
assert.match(css, /body\.room-mini \.mini-player-dock\s*\{[^}]*position:\s*fixed/s, 'mini-player is fixed in the current page');
assert.match(css, /body\.room-mini \.mini-player-dock\s*\{[^}]*z-index:\s*10001/s, 'the mini-player remains above the room chooser');
assert.match(roomJs, /function switchRoom\(target\)/, 'room selection switches the active room without navigation');
assert.match(roomJs, /session\.localMiniPlayback\s*=\s*keepVideo/, 'an existing video is detached from room sync rather than unloaded');
assert.doesNotMatch(roomJs, /window\.open\s*\(/, 'the room flow does not create a separate browser window');

const addressWrites = [];
const seededRooms = [
  { id: 'ABC123', title: 'الغرفة الحالية' },
  { id: 'DEF456', title: 'غرفة السهرة' }
];
const env = createRoomEnv({
  search: '?id=ABC123&local=1',
  store: { 'wt:local:rooms': JSON.stringify(seededRooms) },
  globals: {
    history: {
      state: null,
      replaceState(_state, _title, url) { addressWrites.push(String(url)); },
      pushState(_state, _title, url) { addressWrites.push(String(url)); }
    }
  }
});

try {
  await wait(180);
  const room = env.sandbox.WTRoom;
  const { byId, body, El } = env;
  assert.ok(room.session.ready, 'the test room joins before mini-player actions');
  assert.equal(room.el.mediaShell.parentNode, body, 'the media shell starts in the main room document');

  byId.get('miniBrowseActionBtn').click();
  await wait(80);
  assert.equal(body.classList.contains('room-mini'), true, 'the browse action enters mini-player mode');
  assert.equal(byId.get('miniPlayerDock').hidden, false, 'the floating player dock becomes visible');
  assert.equal(room.el.mediaShell.parentNode, byId.get('miniPlayerDock'), 'the original media DOM is moved, not recreated');
  assert.equal(byId.get('roomPickerModal').hidden, false, 'room selection opens without leaving the room');
  assert.match(byId.get('roomPickerStatus').textContent, /اختر غرفة/, 'the catalogue is ready for room selection');

  byId.get('roomPickerSearch').value = 'السهرة';
  byId.get('roomPickerSearch').dispatch('input', {});
  const filtered = byId.get('roomPickerList').querySelectorAll('[data-room-id]');
  assert.equal(filtered.length, 1, 'the chooser filters its room list by the entered title');
  assert.equal(filtered[0].getAttribute('data-room-id'), 'DEF456');

  byId.get('miniRestoreBtn').click();
  assert.equal(body.classList.contains('room-mini'), false, 'the restore action returns to the full room interface');
  assert.equal(byId.get('miniPlayerDock').hidden, true, 'the floating dock hides when the room is restored');
  assert.equal(room.el.mediaShell.parentNode, body, 'restoring the room returns the same media shell to its original slot');

  /* Emulate a ready, actively playing provider; switching to an empty room must not stop it. */
  const video = new El('video');
  video.paused = false;
  video.currentTime = 42;
  video.duration = 180;
  room.player.state = 2;
  room.player.kind = 'file';
  room.player.target = 'https://media.example/mini-player.mp4';
  room.player._video = video;
  room.state.url = room.player.target;
  room.state.kind = 'file';
  room.state.playing = true;
  room.state.pos = 42;
  room.session.videoParsed = { kind: 'file', src: room.player.target };
  room.session.videoTitle = 'الفيديو الحالي';

  byId.get('miniBrowseActionBtn').click();
  await wait(80);
  const roomButton = byId.get('roomPickerList').querySelectorAll('[data-room-id]')
    .find(button => button.getAttribute('data-room-id') === 'DEF456');
  assert.ok(roomButton, 'the destination room is selectable from the modal');
  byId.get('roomPickerList').dispatch('click', { target: roomButton });
  await wait(260);

  assert.equal(room.roomId, 'DEF456', 'the destination room is joined in the same page');
  assert.ok(room.session.ready, 'the new room transport is live');
  assert.equal(room.el.mediaShell.parentNode, byId.get('miniPlayerDock'), 'the player remains floating during room switching');
  assert.equal(room.player.isReady(), true, 'the provider player remains loaded');
  assert.equal(room.player.isPlaying(), true, 'the previous video keeps playing when the destination room is empty');
  assert.equal(room.session.localMiniPlayback, true, 'the detached video is kept local and is not written into the new room');
  assert.equal(room.state.url, '', 'the previous video URL is not copied into the destination room state');
  room.seekTo(73);
  assert.equal(room.player.getCurrentTime(), 73, 'the detached mini-player remains locally seekable');
  await room.publish({ force: true });
  assert.equal(room.state.url, '', 'local mini-player controls cannot publish the old video into the destination room');
  assert.equal(byId.get('roomPickerModal').hidden, true, 'the chooser closes after switching rooms');
  assert.equal(byId.get('miniPlayerTitle').textContent.includes('مشاهدة مستمرة'), true, 'the mini-player labels detached playback');

  const accessToken = room.session.memberToken;
  assert.ok(addressWrites.length >= 3, 'mini mode and room switching update the same-page URL');
  assert.ok(addressWrites.every(url => !/owner_?token|member_?token|ownerToken|memberToken/i.test(url)), 'identity secrets never enter the URL');
  assert.ok(addressWrites.every(url => !url.includes(accessToken)), 'the active membership token never enters the URL');

  room.setMiniMode(false);
  assert.equal(room.el.mediaShell.parentNode, body, 'the same playing player can be restored after leaving the catalogue');
  assert.equal(room.player.isPlaying(), true, 'restoring the full room does not stop the video');

  const directMini = createRoomEnv({ search: '?id=MINI12&local=1&mini=1' });
  try {
    await wait(100);
    assert.equal(directMini.sandbox.document.body.classList.contains('room-mini'), true, 'a mini-mode URL restores the floating layout after reload');
    assert.equal(directMini.byId.get('miniPlayerDock').hidden, false, 'the mini dock is mounted for a direct mini-mode entry');
    assert.equal(directMini.sandbox.WTRoom.el.mediaShell.parentNode, directMini.byId.get('miniPlayerDock'), 'direct mini mode relocates the original media shell');
  } finally { directMini.dispose(); }

  console.log('Mini-player: fixed in-page dock, accessible room picker, same-document room switching, uninterrupted playback, and secret-free URLs passed');
} finally {
  env.dispose();
}
