/* Search UI regressions: YouTube browsing, ePorner discovery/OpenAPI forms, adult gating and privacy. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRoomEnv, wait } from './harness.mjs';

function prepareSearchDom(env) {
  const { documentStub, byId, El } = env;
  const html = fs.readFileSync(new URL('../../search.html', import.meta.url), 'utf8');
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)\bid="([A-Za-z0-9_-]+)"([^>]*)>/g)) {
    const [, tag, before, id, after] = match;
    if (byId.has(id)) continue;
    const node = new El(tag);
    node.id = id;
    const attrs = before + ' ' + after;
    const classMatch = attrs.match(/\bclass="([^"]*)"/);
    if (classMatch) node.className = classMatch[1];
    for (const attr of attrs.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) node.setAttribute(attr[1], attr[2]);
    if (/\shidden(?:\s|$)/.test(attrs)) node.hidden = true;
    byId.set(id, node);
    documentStub.body.appendChild(node);
  }
  byId.get('searchSources').innerHTML = '<button data-site="dailymotion"></button><button data-site="youtube"></button>' +
    '<button data-site="pornflip"></button><button data-site="eporner"></button><button data-site="tmdb"></button>';
  byId.get('searchTypes').innerHTML = '<button data-search-type="all"></button><button data-search-type="video"></button>' +
    '<button data-search-type="channel"></button><button data-search-type="playlist"></button><button data-search-view="favorites"></button>';
  byId.get('tmdbTypes').innerHTML = '<button data-tmdb-type="multi"></button><button data-tmdb-type="movie"></button><button data-tmdb-type="tv"></button>';
  return html;
}

function loadSearchScripts(env) {
  const { sandbox } = env;
  for (const path of ['assets/js/config.js', 'assets/js/util.js', 'assets/js/icons.js', 'assets/js/eporner.js']) {
    vm.runInContext(fs.readFileSync(new URL('../../' + path, import.meta.url), 'utf8'), sandbox, { filename: path });
  }
  vm.runInContext(fs.readFileSync(new URL('../../assets/js/search.js', import.meta.url), 'utf8'), sandbox, { filename: 'search.js' });
}

const env = createRoomEnv({ search: '?site=youtube', scripts: [] });
const { sandbox, byId, store } = env;
const calls = [];
const video = {
  type: 'video', site: 'youtube', id: 'dQw4w9WgXcQ', title: 'فيديو اختبار',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  author: 'قناة الاختبار', channelId: 'UCabcdefghijklmnopqrstuv',
  channelUrl: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', duration: 123
};
const channel = {
  type: 'channel', site: 'youtube', id: 'UCabcdefghijklmnopqrstuv', title: 'قناة الاختبار',
  url: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  author: 'قناة الاختبار'
};
const playlist = {
  type: 'playlist', site: 'youtube', id: 'PL123456789abcdefghijk', title: 'قائمة اختبار',
  url: 'https://www.youtube.com/playlist?list=PL123456789abcdefghijk', thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
};
const pageOne = { ...video, title: 'فيديو القناة الأول' };
const pageTwo = { ...video, id: '9bZkp7q19f0', title: 'فيديو القناة الثاني', url: 'https://www.youtube.com/watch?v=9bZkp7q19f0' };
const adultVideo = {
  type: 'video', site: 'pornflip', id: 'adult-test-123', title: 'نتيجة اختبار للبالغين',
  url: 'https://www.pornflip.com/v/adult-test-123', thumb: 'https://www.pornflip.com/thumbs/adult-test-123.jpg', duration: 91
};
const epornerVideo = {
  id: 'AbCdEfGhIjK', title: 'نتيجة ePorner للاختبار',
  url: 'https://www.eporner.com/video-AbCdEfGhIjK/sample-title/',
  embed: 'https://www.eporner.com/embed/AbCdEfGhIjK/',
  default_thumb: { src: 'https://static-ca-cdn.eporner.com/thumbs/sample.jpg' },
  length_sec: 72, views: 1234,
  categories: [{ id: 1, name: 'Amateur', slug: 'amateur', url: 'https://www.eporner.com/cat/amateur/' }],
  pornstars: [{ id: 11, name: 'Riley Lane', url: 'https://www.eporner.com/pornstar/riley-lane/' }],
  quality: { max: '1080p', available: ['480p', '720p', '1080p'], hd: true, fps: 30, vr: false },
  translation: { lang: 'fr', title: 'Titre traduit' }
};
const epornerVideoTwo = {
  id: 'LmNoPqRsTuV', title: 'نتيجة ePorner للصفحة التالية',
  url: 'https://www.eporner.com/video-LmNoPqRsTuV/another-title/',
  embed: 'https://www.eporner.com/embed/LmNoPqRsTuV/',
  default_thumb: { src: 'https://static-ca-cdn.eporner.com/thumbs/sample-2.jpg' },
  length_sec: 88, views: 4321
};
const tmdbMovie = {
  id: 123, type: 'movie', site: 'tmdb', title: 'Dune & Part Two', originalTitle: 'Dune: Part Two',
  url: 'https://attacker.example/movie/123', thumb: '/1abc123.jpg', releaseDate: '2024-03-01',
  rating: 8.2, overview: 'A <desert> story & more.'
};
const tmdbTv = {
  id: 456, type: 'tv', site: 'tmdb', title: 'مسلسل الاختبار', originalTitle: 'Test Series',
  url: 'https://attacker.example/tv/456', thumb: '/tv-cover.webp', releaseDate: '2022-10-10',
  rating: 7.4, overview: 'وصف المسلسل.'
};
const tmdbPerson = { id: 789, type: 'person', site: 'tmdb', title: 'شخص اختبار', url: 'https://attacker.example/person/789' };
const jsonResponse = value => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });
const fetch = async input => {
  const url = new URL(input, sandbox.location.origin);
  calls.push(url);
  if (url.pathname.startsWith('/api/eporner/')) {
    const operation = url.pathname.slice('/api/eporner/'.length);
    if (operation === 'video/search/') {
      const page = Number(url.searchParams.get('page')) || 1;
      return jsonResponse({ videos: [page > 1 ? epornerVideoTwo : epornerVideo], total_count: 2, total_pages: 2 });
    }
    throw new Error('Unexpected ePorner operation ' + operation);
  }
  if (url.pathname.endsWith('/api/search') && url.searchParams.has('browse')) {
    const offset = Number(url.searchParams.get('offset')) || 0;
    const items = offset ? [pageTwo] : [pageOne];
    return jsonResponse({ items, source: 'yt-dlp', browseType: url.searchParams.get('browse'),
      browseUrl: url.searchParams.get('url'), offset, nextOffset: offset ? 19 : 18, hasMore: offset === 0 });
  }
  if (url.pathname.endsWith('/api/search')) {
    const site = url.searchParams.get('site');
    if (site === 'pornflip') return jsonResponse({ items: [adultVideo], source: 'pornflip-html', count: 1 });
    if (site === 'tmdb') {
      const type = url.searchParams.get('type') || 'multi';
      const items = type === 'movie' ? [tmdbMovie] : type === 'tv' ? [tmdbTv] : [tmdbMovie, tmdbTv, tmdbPerson];
      return jsonResponse({ items, source: 'tmdb', count: items.length });
    }
    const type = url.searchParams.get('type') || 'all';
    const items = type === 'playlist' ? [playlist] : type === 'channel' ? [channel] : [video, channel, playlist];
    return jsonResponse({ items, source: 'yt-dlp', count: items.length });
  }
  throw new Error('Unexpected fetch ' + url.href);
};

const saved = [];
const keyFor = item => item.site + ':video:' + item.id;
const favorites = {
  identity: keyFor,
  list: async () => saved.map(item => ({ ...item })),
  toggle: async item => {
    const key = keyFor(item);
    const index = saved.findIndex(value => keyFor(value) === key);
    if (index >= 0) { saved.splice(index, 1); return { saved: false, item }; }
    saved.push({ ...item });
    return { saved: true, item };
  }
};
Object.assign(sandbox, { fetch, WTFavorites: favorites });
prepareSearchDom(env);
loadSearchScripts(env);
assert.ok(byId.has('searchHeading'), 'the simplified search page has one compact heading');
assert.ok(byId.has('epornerEntityDialog'), 'profile details open only when a result entity is selected');
const typeTabs = byId.get('searchTypes');

const click = (parent, selector) => {
  const target = parent.querySelector(selector);
  assert.ok(target, 'missing target ' + selector);
  parent.dispatch('click', { target, preventDefault() { }, stopPropagation() { } });
  return target;
};

const searchMarkup = fs.readFileSync(new URL('../../search.html', import.meta.url), 'utf8');
const searchIds = [...searchMarkup.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map(match => match[1]);
assert.equal(new Set(searchIds).size, searchIds.length, 'the redesigned search page has no duplicate DOM ids');
assert.ok(searchMarkup.indexOf('data-site="eporner"') < searchMarkup.indexOf('data-site="pornflip"'),
  'ePorner leads the source switcher');
assert.doesNotMatch(searchMarkup, /id="eporner(?:SearchFilters|Order|PerPage|Page|Gay|Lq|MinDuration|MaxDuration|AddedAfter|AddedBefore|Thumbsize|Thumbs|Lang|Format|Field|Discovery|Tools|Operation|Category|Pornstar|Params)/,
  'the cluttered API fields, operation form, and preloaded directories are absent from the search page');

const landingEnv = createRoomEnv({ search: '', scripts: [] });
const landingCalls = [];
landingEnv.sandbox.fetch = async input => {
  const url = new URL(input, landingEnv.sandbox.location.origin);
  landingCalls.push(url);
  if (url.pathname === '/api/eporner/video/search/')
    return jsonResponse({ videos: [epornerVideo], total_count: 1, total_pages: 1 });
  throw new Error('Unexpected landing request ' + url.href);
};
prepareSearchDom(landingEnv);
loadSearchScripts(landingEnv);
try {
  await wait(10);
  assert.equal(landingEnv.byId.get('searchSources').querySelector('[data-site="eporner"]').classList.contains('is-active'), true,
    'ePorner is the default source on a fresh visit');
  assert.equal(landingEnv.byId.get('epornerConsent').hidden, false, 'the page shows a compact consent notice');
  assert.equal(landingEnv.byId.get('adultGate').getAttribute('open'), null, 'the age modal waits for an explicit user action');
  assert.equal(landingCalls.length, 0, 'opening the search page makes no ePorner requests');
  landingEnv.byId.get('epornerConsentOpen').dispatch('click', {});
  assert.notEqual(landingEnv.byId.get('adultGate').getAttribute('open'), null, 'the consent notice opens the explicit age gate');
  assert.equal(landingCalls.length, 0, 'opening the age gate alone does not request adult data');
  landingEnv.byId.get('adultGateAccept').dispatch('click', {});
  await wait(10);
  assert.equal(landingEnv.byId.get('epornerConsent').hidden, true, 'the notice disappears after confirmation');
  assert.equal(landingCalls.length, 0, 'consent alone does not preload categories or performer directories');
  landingEnv.byId.get('searchForm').dispatch('submit', { preventDefault() { } });
  await wait(20);
  const search = landingCalls.find(url => url.pathname === '/api/eporner/video/search/');
  assert.ok(search && search.searchParams.get('query') === 'all', 'an empty search uses the documented all-videos query');
  assert.equal(search.searchParams.get('fields'), 'categories,pornstars,quality', 'one search returns the metadata needed for entity profiles');
  assert.equal(search.searchParams.get('adult_confirmed'), '1', 'the search request includes its 18+ attestation');
  assert.match(landingEnv.byId.get('results').innerHTML, /data-eporner-entity="category"/);
  assert.match(landingEnv.byId.get('results').innerHTML, /data-eporner-entity="performer"/);
} finally { landingEnv.dispose(); }

try {
  const input = byId.get('searchInput');
  input.value = 'music';
  byId.get('searchForm').dispatch('submit', { preventDefault() { } });
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('site') === 'youtube' && url.searchParams.get('type') === 'all'),
    'default YouTube search requests mixed video/channel/playlist results');
  assert.match(byId.get('results').innerHTML, /result-card--channel/);
  assert.match(byId.get('results').innerHTML, /result-card--playlist/);

  click(byId.get('results'), '[data-channel-index="0"]');
  await wait(25);
  const channelCall = calls.find(url => url.searchParams.get('browse') === 'channel');
  assert.ok(channelCall && channelCall.searchParams.get('url') === video.channelUrl, 'video channel button opens safe channel browse');
  assert.equal(byId.get('browseTitle').textContent, video.author);
  assert.equal(byId.get('browseBar').hidden, false);
  assert.match(byId.get('browseInfo').textContent, /UCabcdefghijklmnopqrstuv/, 'opening a channel shows its profile identifier');
  assert.equal(byId.get('browseExternal').href, video.channelUrl, 'the channel profile links to its validated YouTube page');
  assert.equal(byId.get('browseExternal').hidden, false);
  assert.equal(byId.get('browseMore').hidden, false, 'first browse page exposes load-more when the server reports another page');
  byId.get('browseLoadMore').dispatch('click', {});
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('browse') === 'channel' && url.searchParams.get('offset') === '18'),
    'channel browse requests the next offset');
  assert.match(byId.get('results').innerHTML, /فيديو القناة الثاني/);
  byId.get('browseBack').dispatch('click', {});
  assert.equal(byId.get('browseBar').hidden, true);

  click(byId.get('results'), '[data-favorite-index="0"]');
  await wait(25);
  assert.equal(saved.length, 1, 'result heart saves the selected video');
  assert.match(byId.get('results').innerHTML, /data-favorite-index="0"[^>]*aria-pressed="true"/);
  click(typeTabs, '[data-search-view="favorites"]');
  await wait(25);
  assert.match(byId.get('results').innerHTML, /فيديو اختبار/);
  assert.equal(byId.get('searchStatus').textContent, '1 فيديو في مفضّلتك الشخصية');

  // The in-player channel action is wired as well, not just the card's channel link.
  click(byId.get('results'), '[data-index="0"]');
  assert.equal(byId.get('playChannel').hidden, false);
  byId.get('playChannel').dispatch('click', {});
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('browse') === 'channel'), 'player channel button opens browse');
  byId.get('browseBack').dispatch('click', {});

  // Type-filtered playlists are returned and their card opens playlist contents, not a video player.
  click(typeTabs, '[data-search-type="playlist"]');
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('type') === 'playlist'), 'playlist tab requests playlist results');
  assert.match(byId.get('results').innerHTML, /result-card--playlist/);
  click(byId.get('results'), '[data-index="0"]');
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('browse') === 'playlist' &&
    url.searchParams.get('url') === playlist.url), 'playlist result opens its contents');
  assert.equal(byId.get('browseBar').hidden, false);

  // TMDb cards are metadata links, not playable videos; their detail URLs are reconstructed on the official host.
  click(byId.get('searchSources'), '[data-site="tmdb"]');
  await wait(25);
  assert.equal(byId.get('tmdbTypes').hidden, false, 'TMDb exposes its movie/TV type filters');
  assert.equal(byId.get('searchTypes').hidden, true, 'video-only filters and favorites are hidden for TMDb metadata');
  assert.equal(byId.get('tmdbAttribution').hidden, false, 'TMDb attribution is visible only for this source');
  input.value = 'Dune';
  byId.get('searchForm').dispatch('submit', { preventDefault() { } });
  await wait(25);
  const tmdbCall = calls.filter(url => url.searchParams.get('site') === 'tmdb').at(-1);
  assert.ok(tmdbCall && tmdbCall.searchParams.get('q') === 'Dune' && tmdbCall.searchParams.get('type') === 'multi',
    'the default TMDb search requests mixed film and television results');
  let tmdbMarkup = byId.get('results').innerHTML;
  assert.match(tmdbMarkup, /result-card--movie/);
  assert.match(tmdbMarkup, /result-card--tv/);
  assert.match(tmdbMarkup, /https:\/\/www\.themoviedb\.org\/movie\/123/,
    'the movie detail URL is rebuilt on the official TMDb domain rather than trusting upstream URLs');
  assert.match(tmdbMarkup, /https:\/\/www\.themoviedb\.org\/tv\/456/);
  assert.match(tmdbMarkup, /image\.tmdb\.org\/t\/p\/w500\/1abc123\.jpg/);
  assert.match(tmdbMarkup, /Dune: Part Two/);
  assert.match(tmdbMarkup, /2024/);
  assert.match(tmdbMarkup, /8\.2/);
  assert.match(tmdbMarkup, /A &lt;desert&gt; story &amp; more\./, 'TMDb overviews are escaped before rendering');
  assert.match(tmdbMarkup, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(tmdbMarkup, /attacker\.example|data-favorite-index|data-index=/,
    'TMDb cards neither accept unsafe URLs nor pretend to be playable/favoritable videos');
  assert.equal(byId.get('searchStatus').textContent.includes('TMDb API'), true);

  click(byId.get('tmdbTypes'), '[data-tmdb-type="movie"]');
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('site') === 'tmdb' && url.searchParams.get('type') === 'movie'),
    'the movies filter sends the movie search type to the proxy');
  tmdbMarkup = byId.get('results').innerHTML;
  assert.match(tmdbMarkup, /Dune &amp; Part Two/);
  assert.doesNotMatch(tmdbMarkup, /result-card--tv/);

  click(byId.get('tmdbTypes'), '[data-tmdb-type="tv"]');
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('site') === 'tmdb' && url.searchParams.get('type') === 'tv'),
    'the television filter sends the TV search type to the proxy');
  assert.match(byId.get('results').innerHTML, /مسلسل الاختبار/);
  assert.doesNotMatch(byId.get('results').innerHTML, /result-card--movie/);

  // PornFlip must not make a request or load thumbnails until the user explicitly confirms 18+.
  click(byId.get('searchSources'), '[data-site="pornflip"]');
  assert.notEqual(byId.get('adultGate').getAttribute('open'), null, 'selecting PornFlip opens the age gate');
  assert.equal(calls.some(url => url.searchParams.get('site') === 'pornflip'), false,
    'selecting the adult source does not query the server before confirmation');
  byId.get('adultGateAccept').dispatch('click', {});
  await wait(25);
  const adultCall = calls.find(url => url.searchParams.get('site') === 'pornflip');
  assert.ok(adultCall, 'confirmation resumes the pending PornFlip search');
  assert.equal(adultCall.searchParams.get('adult_confirmed'), '1', 'client marks its explicit self-attestation for the server');
  assert.match(byId.get('results').innerHTML, /result-card--video/);
  assert.match(byId.get('results').innerHTML, /pornflip\.com\/thumbs\//, 'adult results load only after confirmation');
  assert.match(byId.get('searchStatus').textContent, /PornFlip \(صفحة النتائج\)/,
    'the interface labels PornFlip HTML-page search accurately');
  assert.doesNotMatch(byId.get('results').innerHTML, /data-favorite-index/, 'PornFlip results are not added to favorites');

  click(byId.get('results'), '[data-index="0"]');
  await wait(10);
  const adultFrame = byId.get('playStage').querySelector('.play-frame');
  assert.ok(adultFrame, "PornFlip opens the site's embedded player rather than failing direct MPD extraction");
  assert.equal(adultFrame.src, 'https://www.pornflip.com/embed/adult-test-123');
  assert.equal(sandbox.WTUtil.parseWatchUrl(adultFrame.src).kind, 'embed',
    'the generated player URL can also be embedded by the room player');
  assert.equal(byId.get('playVideo').hidden, true, 'the DASH page is not assigned to an HTML video element');
  assert.equal(byId.get('playSource').hidden, false, 'the original PornFlip page remains available as a fallback');
  assert.equal(calls.some(url => String(url).includes('/api/resolve')), false,
    'PornFlip playback does not request an unsupported single-file extraction');
  byId.get('playClose').dispatch('click', {});

  const adultQuery = 'private-adult-query';
  input.value = adultQuery;
  byId.get('searchForm').dispatch('submit', { preventDefault() { } });
  await wait(25);
  assert.ok(calls.some(url => url.searchParams.get('site') === 'pornflip' && url.searchParams.get('q') === adultQuery),
    'confirmed users can search PornFlip');
  assert.equal((store['wt:search:recent'] || []).includes(adultQuery), false,
    'adult search terms are not written to shared search history');

  // ePorner keeps one search field. Search results expose category and performer profiles on demand.
  click(byId.get('searchSources'), '[data-site="eporner"]');
  await wait(25);
  const epornerSearch = calls.find(url => url.pathname === '/api/eporner/video/search/' && url.searchParams.get('query') === adultQuery);
  assert.ok(epornerSearch, 'ePorner search calls the documented video/search operation');
  assert.equal(epornerSearch.searchParams.get('adult_confirmed'), '1', 'ePorner API requests carry the server-side age attestation');
  assert.equal(epornerSearch.searchParams.get('per_page'), '30');
  assert.equal(epornerSearch.searchParams.get('page'), '1');
  assert.equal(epornerSearch.searchParams.get('fields'), 'categories,pornstars,quality');
  assert.equal(epornerSearch.searchParams.get('thumbs'), 'default');
  assert.equal(epornerSearch.searchParams.get('format'), 'json');
  assert.equal(epornerSearch.searchParams.has('category_id'), false, 'the UI does not invent an undocumented category filter');
  assert.equal(epornerSearch.searchParams.has('pornstar_id'), false, 'the UI does not invent an undocumented performer filter');
  assert.match(byId.get('results').innerHTML, /Amateur/, 'category names appear on matching video results');
  assert.match(byId.get('results').innerHTML, /Riley Lane/, 'performer names appear on matching video results');
  assert.match(byId.get('results').innerHTML, /1080p/, 'quality remains a compact result badge');
  assert.match(byId.get('results').innerHTML, /Titre traduit/, 'a translated title is shown when the API provides one');
  assert.equal(calls.some(url => url.pathname === '/api/eporner/categories/' || url.pathname === '/api/eporner/pornstars/'), false,
    'the page does not fetch separate directories while searching');
  assert.equal(byId.has('epornerOperationForm'), false, 'the API operation form is not part of the search page');
  assert.match(byId.get('searchStatus').textContent, /ePorner API v2/);
  assert.equal(byId.get('browseMore').hidden, false, 'search results expose the next page when available');
  byId.get('browseLoadMore').dispatch('click', {});
  await wait(25);
  assert.ok(calls.some(url => url.pathname === '/api/eporner/video/search/' && url.searchParams.get('page') === '2'),
    'ePorner pagination requests the next documented page number');
  assert.match(byId.get('results').innerHTML, /نتيجة ePorner للصفحة التالية/);
  assert.match(byId.get('results').innerHTML, /static-ca-cdn\.eporner\.com\/thumbs\/sample\.jpg/);
  assert.doesNotMatch(byId.get('results').innerHTML, /data-favorite-index/, 'ePorner results are not added to favorites');
  click(byId.get('results'), '[data-index="0"]');
  await wait(10);
  const epornerFrame = byId.get('playStage').querySelector('.play-frame');
  assert.ok(epornerFrame, 'ePorner results open in an embedded player');
  assert.equal(epornerFrame.src, epornerVideo.embed, 'playback uses the API-provided safe embed URL');
  assert.equal(sandbox.WTUtil.parseWatchUrl(epornerFrame.src).provider, 'ePorner', 'the room recognizes the embed as ePorner');
  assert.equal(byId.get('playVideo').hidden, true, 'the embedded player is not assigned to an HTML video element');
  assert.equal(calls.some(url => String(url).includes('/api/resolve')), false, 'ePorner playback uses its documented embed rather than yt-dlp');
  byId.get('playClose').dispatch('click', {});

  input.value = adultQuery;
  byId.get('searchForm').dispatch('submit', { preventDefault() { } });
  await wait(25);
  click(byId.get('results'), '[data-eporner-entity="category"]');
  assert.notEqual(byId.get('epornerEntityDialog').getAttribute('open'), null, 'clicking a category opens its profile details');
  assert.equal(byId.get('epornerEntityKind').textContent, 'معلومات الفئة');
  assert.equal(byId.get('epornerEntityTitle').textContent, 'Amateur');
  assert.match(byId.get('epornerEntityFacts').innerHTML, /amateur/);
  assert.equal(byId.get('epornerEntitySource').href, epornerVideo.categories[0].url, 'category profile links are restricted to the official ePorner URL');
  byId.get('epornerEntitySearch').dispatch('click', {});
  await wait(25);
  assert.ok(calls.some(url => url.pathname === '/api/eporner/video/search/' && url.searchParams.get('query') === 'Amateur'),
    'the category detail action searches related videos by its documented query name');

  click(byId.get('results'), '[data-eporner-entity="performer"]');
  assert.notEqual(byId.get('epornerEntityDialog').getAttribute('open'), null, 'clicking a performer opens the profile details');
  assert.equal(byId.get('epornerEntityKind').textContent, 'ملف المؤدّي');
  assert.equal(byId.get('epornerEntityTitle').textContent, 'Riley Lane');
  assert.match(byId.get('epornerEntityFacts').innerHTML, /11/);
  assert.equal(byId.get('epornerEntitySource').href, epornerVideo.pornstars[0].url, 'performer profiles retain the safe source URL');
  byId.get('epornerEntitySearch').dispatch('click', {});
  await wait(25);
  assert.ok(calls.some(url => url.pathname === '/api/eporner/video/search/' && url.searchParams.get('query') === 'Riley Lane'),
    'performer profiles search related videos without a fabricated ID filter');
  assert.equal((store['wt:search:recent'] || []).includes(adultQuery), false,
    'ePorner search terms are not written to shared search history');

  // A direct ePorner URL also remains gated; cancelling restores a safe source and hides old adult favorites.
  const guardedEnv = createRoomEnv({ search: '?site=eporner&q=must-not-send', scripts: [] });
  const guardedCalls = [];
  guardedEnv.sandbox.fetch = async input => { guardedCalls.push(input); throw new Error('adult request should remain blocked'); };
  guardedEnv.sandbox.WTFavorites = {
    identity: item => String(item.site || 'external') + ':video:' + String(item.id || item.url),
    list: async () => [{ type: 'video', site: 'external', id: 'legacy-pf', title: 'مفضّلة قديمة',
      url: 'https://www.pornflip.com/v/legacy-pf', thumb: 'https://www.pornflip.com/thumbs/legacy-pf.jpg' }],
    toggle: async item => ({ saved: true, item })
  };
  prepareSearchDom(guardedEnv);
  loadSearchScripts(guardedEnv);
  await wait(10);
  assert.notEqual(guardedEnv.byId.get('adultGate').getAttribute('open'), null,
    'an ePorner deep link asks for confirmation before sending its query');
  assert.equal(guardedCalls.length, 0, 'deep-link query is not fetched before confirmation');
  assert.equal(guardedEnv.byId.get('epornerConsent').hidden, false, 'the compact consent notice is visible before confirmation');
  guardedEnv.byId.get('adultGateCancel').dispatch('click', {});
  assert.equal(guardedCalls.length, 0, 'cancelling leaves the server untouched');
  assert.equal(guardedEnv.byId.get('adultGate').getAttribute('open'), null, 'cancel closes the gate');
  assert.equal(guardedEnv.byId.get('searchSources').querySelector('[data-site="dailymotion"]').classList.contains('is-active'), true,
    'cancel restores the previous non-adult source');
  click(guardedEnv.byId.get('searchTypes'), '[data-search-view="favorites"]');
  await wait(15);
  assert.match(guardedEnv.byId.get('emptyText').textContent, /مخفية حتى تأكيد 18\+/,
    'saved PornFlip links stay hidden from favorites without confirmation');
  assert.doesNotMatch(guardedEnv.byId.get('results').innerHTML, /pornflip|legacy-pf/i,
    'unconfirmed adult favorites do not render links or thumbnails');
  guardedEnv.dispose();

  const javaSearch = fs.readFileSync(new URL('../../java-server/src/com/watchtogether/SearchResolver.java', import.meta.url), 'utf8');
  assert.ok(javaSearch.includes('TMDB_API_ROOT = "https://api.themoviedb.org/3"'),
    'TMDb searches use a fixed official API host');
  assert.match(javaSearch, /System\.getenv\("TMDB_API_READ_ACCESS_TOKEN"\)/,
    'the API Read Access Token is read only from the Java server environment');
  assert.match(javaSearch, /setRequestProperty\("Authorization", "Bearer " \+ token\)/,
    'the token is sent using the authorization header, never a query parameter');
  assert.match(javaSearch, /include_adult=false&language=ar-SA/,
    'TMDb requests exclude adult results and request Arabic metadata');
  assert.match(javaSearch, /Arrays\.asList\("multi", "movie", "tv"\)/,
    'only the supported movie, TV, and mixed search types are accepted');
  assert.match(javaSearch, /!"movie"\.equals\(mediaType\) && !"tv"\.equals\(mediaType\)/,
    'mixed search results exclude person results');
  const renderYaml = fs.readFileSync(new URL('../../../render.yaml', import.meta.url), 'utf8');
  assert.match(renderYaml, /key: TMDB_API_READ_ACCESS_TOKEN[\s\S]*?sync: false/,
    'Render asks for the optional token without storing it in source control');
  const deploymentGuide = fs.readFileSync(new URL('../../docs/tmdb-search.md', import.meta.url), 'utf8');
  assert.match(deploymentGuide, /\/3\/account[\s\S]*\/3\/search\/multi/,
    'documentation clarifies that account details and movie search use different API endpoints');
  const credentialsGuide = fs.readFileSync(new URL('../../docs/credentials.md', import.meta.url), 'utf8');
  assert.match(credentialsGuide, /TMDB_API_READ_ACCESS_TOKEN[\s\S]*?بيئة خادم Java/,
    'credential documentation keeps the TMDb token on the Java server');
  const frontendConfig = fs.readFileSync(new URL('../../assets/js/config.js', import.meta.url), 'utf8');
  assert.doesNotMatch(frontendConfig, /TMDB_API_READ_ACCESS_TOKEN/,
    'the TMDb access token is not exposed in the public frontend config');
  assert.match(javaSearch, /pornflip && !"1"\.equals\(query\.get\("adult_confirmed"\)\)/,
    'Java API also requires explicit adult confirmation before fetching results');
  assert.ok(javaSearch.includes('items = viaPornFlipSearch(term, limit);'),
    'PornFlip search uses its HTML listing parser instead of treating a search page as a video');
  assert.ok(javaSearch.includes('item.put("url", PF_BASE + "/v/" + id);'),
    'PornFlip results use a video URL path supported by yt-dlp');
  assert.match(javaSearch, /PF_VIDEO_CARD = Pattern\.compile/,
    'the Java server parses result cards from the PornFlip search page');
  const cardDeclaration = javaSearch.match(/PF_VIDEO_CARD\s*=\s*Pattern\.compile\(\s*([\s\S]*?),\s*Pattern\.CASE_INSENSITIVE/);
  assert.ok(cardDeclaration, 'PornFlip result-card pattern is declared');
  const cardPattern = new RegExp([...cardDeclaration[1].matchAll(/"((?:\\.|[^"\\])*)"/g)]
    .map(([, value]) => JSON.parse('"' + value + '"')).join(''), 'is');
  const sampleCard = '<div class="card thumbs_rotate itemVideo"><a href="/dzv9Mtw1qj2/sv/sample-title">' +
    '<img class="card-img-top" src="/thumbs/sample.jpg" alt="Fallback"></a><span class="duration">7:56</span>' +
    '<h5 class="card-title"><a href="/dzv9Mtw1qj2/sv/sample-title">Title &amp; More</a></h5></div>';
  const parsedCard = cardPattern.exec(sampleCard);
  assert.ok(parsedCard, 'PornFlip result-card parser recognizes the current card markup');
  assert.equal(parsedCard[1], '/dzv9Mtw1qj2/sv/sample-title');
  assert.equal(parsedCard[2], '/thumbs/sample.jpg');
  assert.equal(parsedCard[4], '7:56');
  assert.equal(parsedCard[5], 'Title &amp; More');
  assert.doesNotMatch(javaSearch, /PF_WATCH/,
    'search results do not construct the invalid /video/ID URL');
  console.log('Search features passed (YouTube channels, ePorner category/performer profiles and search, PornFlip playback, 18+ gating, privacy and server contract)');
} finally {
  env.dispose();
}
