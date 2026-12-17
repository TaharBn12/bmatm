/* Room UI contract: site-owned play/pause and seek bar, plus quality selection for iPhone YouTube. */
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
const centerPlay = elementRange(html, 'playPauseBtn');
const bar = elementRange(html, 'ctrlbar');
assert.ok(stage && player && centerPlay && bar);
assert.ok(stage.start < player.start && player.end <= stage.end, 'player is inside the fullscreen stage');
assert.ok(player.start < centerPlay.start && centerPlay.end < player.end, 'custom play/pause sits over the video');
assert.ok(player.end <= bar.start && bar.end <= stage.end, 'the site-owned seek bar is below the video, inside the stage');
const barHtml = html.slice(bar.start, bar.end);
assert.match(barHtml, /id="progressBar"[^>]*role="slider"/);
assert.match(barHtml, /id="progressFill"/);
assert.match(barHtml, /id="progressBuffer"/);
assert.match(barHtml, /id="progressKnob"/);
assert.match(barHtml, /id="progressTip"/);
assert.doesNotMatch(barHtml, /<button\b/, 'the seek strip is a slider, not an extra YouTube-style toolbar');
assert.match(html.slice(centerPlay.start, centerPlay.end), /aria-pressed="false"/);
for (const id of ['playPauseBtn', 'videoFullscreenBtn', 'clickLayer', 'progressBar', 'progressFill', 'progressBuffer', 'progressKnob', 'progressTip']) {
  assert.ok(html.includes(`id="${id}"`), `${id} exists`);
}
for (const id of ['centerPlayBtn', 'volRange', 'muteBtn', 'curTime', 'durTime', 'skipBackBtn', 'skipFwdBtn']) {
  assert.ok(!html.includes(`id="${id}"`), `${id} is not part of the room UI`);
}
assert.match(js, /if \(el\.playPause\) el\.playPause\.addEventListener\('click', togglePlay\)/);
assert.doesNotMatch(js, /el\.stage\.addEventListener\('pointer(?:move|down)'|el\.stage\.addEventListener\('focusin'/,
  'pointer movement, pointer-down, and keyboard focus alone do not reveal controls');
assert.match(js, /el\.clickLayer\.addEventListener\('click',\s*\(\) => \{[\s\S]*?pokeVideoUI\(\);\s*\}\)/,
  'clicking the video surface only reveals the controls');
assert.doesNotMatch(js.match(/el\.clickLayer\.addEventListener\('click',[\s\S]*?\n\s*\}\);/)?.[0] || '', /togglePlay\(\)/,
  'playback toggles only through the visible play/pause button');
assert.match(js, /if \(progressDragging\) \{[\s\S]*?pokeVideoUI\(\)/,
  'pointer movement only keeps controls visible during an active seek drag');
assert.match(js, /if \(el\.clickLayer\)\s*\{[\s\S]*?el\.clickLayer\.addEventListener\('click'/);
assert.match(js, /const PLAYER_UI_HIDE_DELAY_MS = 3000/);
assert.match(js, /setPlayerUIHidden\(true\)/,
  'all room-owned playback controls hide together after the delay');
assert.match(js, /d\.type === 'buffering'[\s\S]*?showVideoUI\(\)/);
assert.match(js, /function correctPlaybackDrift\(\)/);
assert.match(js, /hardSeekCooldownMs/);
assert.match(js, /const maxAdjustment = 0\.06/);
assert.doesNotMatch(js, /nudge\(drift/);
assert.match(js, /applyState\(st, \{ initial: true \}\)/);
assert.match(js, /el\.playPause\.setAttribute\('aria-pressed', playing \? 'true' : 'false'\)/);
assert.match(js, /el\.progressBar\.addEventListener\('pointerdown', onProgressPointerDown\)/);
assert.match(js, /el\.progressBar\.addEventListener\('pointerup'/);
assert.match(js, /el\.progressBar\.addEventListener\('keydown', onProgressKeyDown\)/);
assert.match(js, /function seekToPosition\(sec\)/);
assert.match(js, /seekTo\(sec\) \{ return seekToPosition\(sec\); \}/);
assert.match(js, /if \(el\.videoFullscreen\) el\.videoFullscreen\.addEventListener/);
assert.match(js, /isIOSDevice\(\)[\s\S]*?enterNativeFullscreen/);
assert.match(js, /document\.exitFullscreen/);
assert.match(js, /nativeIOSPlayer = isIOSDevice\(\) && \['file', 'hls'\]\.includes\(parsed\.kind\)/,
  'iPhone uses Safari native controls for direct video and HLS sources');
assert.match(js, /iosYoutubeControls = isIOSDevice\(\) && parsed\.kind === 'youtube'/,
  'iPhone YouTube uses a minimal room-owned control set instead of inaccessible iframe controls');
assert.match(js, /el\.ctrlbar\.hidden = hideSiteControls/);
assert.match(js, /el\.playPause\.hidden = parsed\.kind === 'embed' \|\| nativeIOSPlayer/);
assert.match(js, /el\.videoFullscreen\.hidden = nativeIOSPlayer/);
assert.match(js, /const preferNativeVideoFullscreen = !iosYoutubeControls && \(isIOSDevice\(\) \|\|/,
  'iPhone YouTube fullscreen targets the room stage so its custom controls stay available');
assert.match(js, /if \(iosYoutubeControls\) \{\s*setAppFullscreen\(true\)/,
  'CSS fullscreen remains a zoom fallback for YouTube when the browser rejects stage fullscreen');
assert.match(js, /player\.load\(parsed, \{ autoplay: false, controls: nativeIOSPlayer \}\)/);
assert.match(js, /player\.setPlaybackQuality\(quality\)/,
  'the iPhone YouTube selector requests the selected quality from the official iframe player');
assert.match(js, /youtubeQualityControl: \$\('youtubeQualityControl'\), youtubeQualitySelect: \$\('youtubeQualitySelect'\)/);
assert.match(html, /assets\/js\/config\.js\?v=3\.8\.6/,
  'expose the updated room build');
assert.match(html, /assets\/js\/player\.js\?v=3\.2\.2/,
  'cache-bust the YouTube quality API methods');
assert.match(html, /assets\/js\/room\.js\?v=3\.8\.18/,
  'cache-bust the iPhone YouTube fullscreen control');
assert.match(html, /assets\/css\/app\.css\?v=4\.14\.3/,
  'cache-bust the YouTube quality control styles');
assert.match(html, /id="youtubeQualityControl"[^>]*hidden[\s\S]*?id="youtubeQualitySelect"[^>]*aria-label="جودة فيديو يوتيوب"/,
  'the optional accessible quality selector exists beside the seek bar');
assert.match(js, /videoFullscreenActive[\s\S]*?webkitDisplayingFullscreen === true/,
  'room access updates preserve native controls while iOS fullscreen is active');
assert.match(js, /const nativeControlsEnabled = !locked && nativeIOSPlayer/);
assert.match(js, /player\._video\.controls = nativeControlsEnabled/);
assert.match(js, /player\._video\.setAttribute\('controls', ''\)/);
assert.match(js, /if \(d\.ended\) el\.player\.classList\.add\('is-youtube-ended'\)/);
assert.match(js, /progressDragging[\s\S]*?progressPreview[\s\S]*?seekToPosition/);
assert.doesNotMatch(js, /function skip\(/, 'seeking is handled by the custom accessible progress slider');
assert.match(playerJs, /controls: opts\.controls === false \? 0 : 1/);
assert.match(playerJs, /fs: opts\.controls === false \? 0 : 1/);
assert.match(playerJs, /UnifiedPlayer\.prototype\.getAvailableQualityLevels/);
assert.match(playerJs, /UnifiedPlayer\.prototype\.setPlaybackQuality/,
  'quality changes are requested through the official YouTube IFrame API');
assert.match(playerJs, /YOUTUBE_QUALITY_LEVELS\.has\(requested\)/,
  'quality requests are restricted to known YouTube quality levels');
assert.match(playerJs, /v\.setAttribute\('webkit-playsinline', ''\)/,
  'iOS keeps direct video inline while showing Safari controls');
assert.match(playerJs, /if \(v\.controls\) v\.setAttribute\('controls', ''\)/,
  'Safari receives an explicit native controls attribute on inline video');
assert.match(playerJs, /disablekb: 1/);
assert.match(playerJs, /rel: 0/);
assert.match(playerJs, /addEventListener\('waiting',[^\n]*type: 'buffering'/);
assert.match(playerJs, /addEventListener\('stalled',[^\n]*type: 'stalled'/);
assert.match(playerJs, /enterNativeFullscreen/);
assert.match(css, /\.room-body \.player \.vcenter\s*\{[^}]*left:\s*50%[^}]*top:\s*50%/s,
  'the site-owned play/pause button is centered on the video');
assert.match(css, /\.room-body \.player\.is-ui-hidden \.vcenter\s*\{[^}]*opacity:\s*0[^}]*visibility:\s*hidden[^}]*pointer-events:\s*none/s,
  'the central control is fully hidden and cannot intercept taps while playback continues');
assert.match(css, /\.room-body \.player\.is-ui-hidden \.video-fullscreen\s*,[\s\S]*?\.room-body \.stage\.is-ui-hidden \.ctrlbar\.vcontrols\s*\{[^}]*opacity:\s*0[^}]*visibility:\s*hidden[^}]*pointer-events:\s*none/s,
  'fullscreen and seeking controls hide together without intercepting pointer input');
assert.match(css, /\.room-body \.vc__progress \.progress__bar\s*\{[^}]*direction:\s*ltr/);
assert.match(css, /\.room-body \.youtube-quality select\s*\{[^}]*min-width:/s,
  'the quality chooser fits alongside the seek bar on a phone');
assert.match(css, /\.room-body \.youtube-quality\[hidden\] \{ display: none !important; \}/);
assert.match(css, /\.progress__bar\s*\{[^}]*touch-action:\s*none/s, 'touch scrubbing does not scroll the page');
assert.match(css, /\.player\.is-embed \.vclicklayer,[\s\S]*?\.room-body \.player\.is-native-player \.vclicklayer \{ display: none; \}/,
  'native iOS and external players receive taps directly instead of the room overlay');
assert.match(css, /\.room-body \.player\.is-native-player \.vcenter,[\s\S]*?\.video-fullscreen \{ display: none !important; \}/,
  'iOS native controls replace the room-owned play and fullscreen buttons');
assert.match(css, /\.room-body \.player\.is-youtube-ended::after[\s\S]*?background:\s*#000/,
  'a local opaque end card covers YouTube end-screen recommendations');
assert.match(css, /\.room-body \.player \.vcenter\[hidden\] \{ display: none !important; \}/);
assert.match(css, /\[hidden\] \{ display: none !important; \}/, 'hidden controls do not intercept clicks');
assert.match(css, /\.room-body \.stage \{[^}]*flex-direction: column/);
assert.match(css, /width: min\(100%, max\(320px, 54vh\)\)/);
assert.match(css, /\.room-main > #chat \.chat__body \{[^}]*height: 154px;[^}]*padding: 0;[^}]*overflow-y: auto/s,
  'four short messages fit in a fixed-height, padding-free scroll area');
assert.match(css, /\.room-main > #chat \.chat__body > \.msg \{[^}]*min-height: 34px/);
assert.match(css, /body\.chat-focus \.room-main > #chat \.chat__body \{[^}]*flex: 1 1 auto/,
  'chat focus can use the available screen height');
assert.doesNotMatch(js, /sizeChatWindow|chatBody\.style\.height/, 'message content must not resize the chat box');
console.log('Player control regression checks passed (custom center control, seek bar, hidden YouTube UI, and fullscreen)');
