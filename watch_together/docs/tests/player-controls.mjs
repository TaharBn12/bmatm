/* Current UI contract: one play/pause button, a separate fullscreen action, and fixed chat sizing. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = file => readFile(new URL('../../' + file, import.meta.url), 'utf8');
const [html, js, playerJs, css] = await Promise.all([
  read('room.html'), read('assets/js/room.js'), read('assets/js/player.js'), read('assets/css/app.css')
]);

function elementRange(source, id) {
  const open = source.search(new RegExp(`<([a-zA-Z][\\w-]*)\\b[^>]*\\bid="${id}"`));
  if (open < 0) return null;
  const tag = /^<([a-zA-Z][\w-]*)/.exec(source.slice(open))[1];
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
  re.lastIndex = open;
  let depth = 0, m;
  while ((m = re.exec(source))) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return { start: open, end: m.index + m[0].length };
  }
  return null;
}
const stage = elementRange(html, 'stage');
const player = elementRange(html, 'player');
const bar = elementRange(html, 'ctrlbar');
assert.ok(stage && player && bar);
assert.ok(stage.start < player.start && player.end <= stage.end, 'player inside stage');
assert.ok(player.end <= bar.start && bar.end <= stage.end, 'one-button control bar below the video, inside stage');
const barHtml = html.slice(bar.start, bar.end);
assert.equal((barHtml.match(/<button\b/g) || []).length, 1, 'the control bar contains exactly one button');
assert.match(barHtml, /id="playPauseBtn"[^>]*aria-pressed="false"/);
for (const id of ['playPauseBtn', 'videoFullscreenBtn', 'clickLayer']) {
  assert.ok(html.includes(`id="${id}"`), `${id} exists`);
}
for (const id of ['centerPlayBtn', 'progressBar', 'progressFill', 'progressBuffer', 'progressKnob', 'progressTip',
  'volRange', 'muteBtn', 'curTime', 'durTime', 'skipBackBtn', 'skipFwdBtn']) {
  assert.ok(!html.includes(`id="${id}"`), `${id} is removed from the room UI`);
  assert.ok(!js.includes(`'${id}'`), `${id} is not dereferenced by room.js`);
}
assert.match(js, /if \(el\.playPause\) el\.playPause\.addEventListener\('click', togglePlay\)/);
assert.match(js, /el\.playPause\.setAttribute\('aria-pressed', playing \? 'true' : 'false'\)/);
assert.match(js, /if \(el\.videoFullscreen\) el\.videoFullscreen\.addEventListener/);
assert.match(js, /isIOSDevice\(\)[\s\S]*?enterNativeFullscreen/);
assert.match(js, /document\.exitFullscreen/);
assert.match(css, /#stage:fullscreen \.player\s*\{[^}]*max-height:\s*none/s,
  'fullscreen player is not capped by the room layout height');
assert.match(css, /#stage:fullscreen \.ctrlbar\s*\{[^}]*flex:\s*0 0 auto/s,
  'fullscreen controls stay pinned to the bottom without leaving a gap');
assert.match(js, /el\.player\.addEventListener\('click'/);
assert.match(js, /player\.load\(parsed, \{ autoplay: !!opts\.autoplay, controls: false \}\)/);
assert.match(js, /el\.ctrlbar\.hidden = parsed\.kind === 'embed'/);
assert.match(js, /player\._video\.controls = false/);
assert.doesNotMatch(js, /skip\(/, 'there are no keyboard or pointer seek controls in the room UI');
assert.doesNotMatch(js, /progressBar|progressFill|progressBuffer|progressKnob|progressTip/);
assert.match(playerJs, /controls: opts\.controls === false \? 0 : 1/);
assert.match(playerJs, /disablekb: 1/);
assert.match(playerJs, /fs: 1/);
assert.match(playerJs, /enterNativeFullscreen/);
assert.match(css, /\.room-body \.ctrlbar\.vcontrols \{[^}]*justify-content:\s*center/s);
assert.match(css, /\.vcontrols \.vc__play\s*\{[^}]*width:\s*48px[^}]*height:\s*48px/s);
assert.match(css, /\.player\.is-embed \.vclicklayer \{ display: none; \}/, 'external embeds receive their own pointer input');
assert.match(css, /\[hidden\] \{ display: none !important; \}/, 'hidden overlays/buttons do not intercept clicks');
assert.match(css, /\.room-body \.stage \{[^}]*flex-direction: column/);
assert.match(css, /width: min\(100%, max\(320px, 54vh\)\)/);
assert.match(css, /\.room-main > #chat \.chat__body \{[^}]*height: 154px;[^}]*padding: 0;[^}]*overflow-y: auto/s,
  'four short messages fit in a fixed-height, padding-free scroll area');
assert.match(css, /\.room-main > #chat \.chat__body > \.msg \{[^}]*min-height: 34px/);
assert.match(css, /body\.chat-focus \.room-main > #chat \.chat__body \{[^}]*flex: 1 1 auto/,
  'chat focus can use the available screen height');
assert.doesNotMatch(js, /sizeChatWindow|chatBody\.style\.height/, 'message content must not resize the chat box');
console.log('Player control regression checks passed (single play/pause button and iPhone-native fullscreen request)');
