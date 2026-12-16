/* =========================================================
   WatchTogether — صفحة البحث (search.js)
   ---------------------------------------------------------
   • المصادر: TMDb للأفلام والمسلسلات، ديليموشن ويوتيوب وPornFlip وePorner (18+)، من سيرفر Java.
   • مصادر البالغين تتطلب إقراراً صريحاً بالعمر في كل جلسة قبل أي طلب؛ لا يُخزّن البحث في السجل.
   • ديليموشن: يستخرج السيرفر رابط التشغيل عبر yt-dlp؛ PornFlip وePorner يستخدمان المشغّل المضمّن.
   • يوتيوب: يُشغّل بمشغّله الرسمي داخل iframe (بلا مفتاح API).
   • من أي نتيجة: افتح غرفة، أو أضفها إلى قائمة انتظار غرفة
     موجودة (تُسلَّم عبر sessionStorage وتُقرأ في room.js).
   التزام: بلا مكتبات خارجية · RTL · وصولية · Midnight Gold
   ========================================================= */
(function () {
  'use strict';

  const U = window.WTUtil;
  const IC = window.WTIcons;
  const Auth = window.WTAuth;
  const Rooms = window.WTRooms;
  const Favorites = window.WTFavorites;

  const $ = id => document.getElementById(id);
  const el = {
    form: $('searchForm'), input: $('searchInput'), go: $('searchGo'), clear: $('searchClear'),
    sources: $('searchSources'), types: $('searchTypes'), tmdbTypes: $('tmdbTypes'), tmdbAttribution: $('tmdbAttribution'),
    chips: $('searchChips'), status: $('searchStatus'), note: $('serverNote'),
    noteText: $('serverNoteText'),
    results: $('results'), empty: $('empty'), emptyText: $('emptyText'),
    browseBar: $('browseBar'), browseBack: $('browseBack'), browseTitle: $('browseTitle'), browseMeta: $('browseMeta'),
    browseInfo: $('browseInfo'), browseExternal: $('browseExternal'),
    browseMore: $('browseMore'), browseLoadMore: $('browseLoadMore'),
    dialog: $('playDialog'), dTitle: $('playTitle'), dClose: $('playClose'),
    stage: $('playStage'), spinner: $('playSpinner'), spinnerText: $('playSpinnerText'),
    video: $('playVideo'), error: $('playError'),
    room: $('playRoom'), queue: $('playQueue'), favorite: $('playFavorite'), channel: $('playChannel'), copy: $('playCopy'),
    source: $('playSource'), hint: $('playHint'),
    picker: $('roomPicker'), pickerList: $('pickerList'), pickerEmpty: $('pickerEmpty'),
    pickerClose: $('pickerClose'), adultGate: $('adultGate'),
    adultGateAccept: $('adultGateAccept'), adultGateCancel: $('adultGateCancel'),
    epornerConsent: $('epornerConsent'), epornerConsentOpen: $('epornerConsentOpen'),
    epornerEntityDialog: $('epornerEntityDialog'), epornerEntityKind: $('epornerEntityKind'),
    epornerEntityTitle: $('epornerEntityTitle'), epornerEntityFacts: $('epornerEntityFacts'),
    epornerEntitySource: $('epornerEntitySource'), epornerEntitySearch: $('epornerEntitySearch'),
    epornerEntityClose: $('epornerEntityClose')
  };

  const QUICK_DM = ['وثائقيات', 'موسيقى', 'طبخ', 'رياضة', 'تقنية', 'أفلام قصيرة'];
  const QUICK_YT = ['محاضرات', 'قرآن', 'أغاني', 'برمجة', 'طبخ', 'رياضة'];
  const QUICK_TMDB = ['Dune', 'Interstellar', 'The Godfather', 'مسلسلات عربية'];
  const RECENT_KEY = 'search:recent';
  const ADULT_ACK_KEY = 'wt:search:adult-confirmed';
  const PENDING = 'pending-queue:';
  const LIMIT = 18;

  /* اقتراحات حقيقية (روابط فعلية موجودة على كل منصة) تُعرض عندما لا يعثر البحث على نتائج.
     ليست نتائج مزيفة — كل رابط يشير إلى محتوى حقيقي على المنصة الأصلية. */
  const SUGGESTED = {
    youtube: [
      { id: 'dQw4w9WgXcQ', site: 'youtube', title: 'Rick Astley - Never Gonna Give You Up (Official)', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', duration: 213, author: 'Rick Astley' }
    ],
    dailymotion: [
      { id: 'x76l7q9', site: 'dailymotion', title: 'فيديو مقترح من ديليموشن', url: 'https://www.dailymotion.com/video/x76l7q9', thumb: 'https://www.dailymotion.com/thumbnail/video/x76l7q9', duration: 0, author: 'Dailymotion' }
    ],
  };

  const state = {
    query: '', site: 'eporner', searchType: 'video', tmdbType: 'multi', items: [], viewItems: [], view: 'search', loading: false,
    browse: null, favoriteKeys: new Set(), favoriteError: null,
    adultConfirmed: false,    /* إقرار 18+ مؤقت للجلسة فقط */
    previousSite: 'dailymotion', pendingAdultAction: '', pendingAdultQuery: '',
    server: null,            /* null = لم يُختبر · true = سيرفر Java · false = استضافة ثابتة */
    reason: '',              /* سبب تعذّر الوصول إلى /api/search (نص تشخيصي) */
    epornerNextPage: '2', epornerHasMore: false, epornerProfile: null,
    token: 0,                /* رقم مسلسل للبحث الجاري — يمنع نتائج قديمة من التغطية على جديدة */
    direct: new Map(),       /* معرّف الفيديو ← رابط التشغيل */
    current: null, busyId: null
  };

  /* ============================== 1) أدوات ============================== */

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem('wt:' + key) || 'null');
      localStorage.setItem('wt:' + key, JSON.stringify(value));
    } catch (e) { /* التخزين محجوب */ }
    return null;
  }

  function recent() {
    const list = store(RECENT_KEY);
    return Array.isArray(list) ? list.filter(v => typeof v === 'string') : [];
  }

  function pushRecent(term) {
    const clean = String(term || '').trim();
    if (clean.length < 2) return;
    store(RECENT_KEY, [clean].concat(recent().filter(v => v !== clean)).slice(0, 6));
  }

  function status(message, isError) {
    el.status.textContent = message || '';
    el.status.hidden = !message;
    el.status.classList.toggle('is-error', !!isError);
  }

  function skeleton(count) {
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<div class="result-card result-card--skeleton" aria-hidden="true">' +
        '<div class="result-card__thumb"></div>' +
        '<div class="result-card__body"><div class="sk-line"></div><div class="sk-line sk-line--short"></div></div></div>';
    }
    el.results.innerHTML = html;
    el.results.setAttribute('aria-busy', 'true');
  }

  function duration(sec) {
    const n = Number(sec) || 0;
    return n > 0 ? U.fmtTime(n) : '';
  }

  /* ============================== 2) مصدر النتائج ============================== */

  function safeYouTubeProfile(raw) {
    try {
      const url = new URL(String(raw || '').trim());
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (url.protocol !== 'https:' || !['youtube.com', 'm.youtube.com'].includes(host) || url.username || url.password) return '';
      if (!/^\/(?:channel\/UC[A-Za-z0-9_-]{20,30}|@[A-Za-z0-9._-]{3,64}|c\/[A-Za-z0-9._-]{1,64}|user\/[A-Za-z0-9._-]{1,64})(?:\/.*)?$/.test(url.pathname)) return '';
      const match = url.pathname.match(/^\/(channel\/UC[A-Za-z0-9_-]{20,30}|@[A-Za-z0-9._-]{3,64}|c\/[A-Za-z0-9._-]{1,64}|user\/[A-Za-z0-9._-]{1,64})/);
      return match ? 'https://www.youtube.com/' + match[1] : '';
    } catch (_) { return ''; }
  }

  function safeWebUrl(raw, httpsOnly) {
    try {
      const url = new URL(String(raw || '').trim());
      if (!(httpsOnly ? url.protocol === 'https:' : ['http:', 'https:'].includes(url.protocol)) || url.username || url.password) return '';
      return url.href;
    } catch (_) { return ''; }
  }

  function tmdbPosterUrl(raw) {
    let path = String(raw || '').trim();
    if (/^https:\/\//i.test(path)) {
      try {
        const url = new URL(path);
        if (url.origin !== 'https://image.tmdb.org' || url.username || url.password || url.search || url.hash || url.port ||
            !url.pathname.startsWith('/t/p/w500/')) return '';
        path = url.pathname.slice('/t/p/w500'.length);
      } catch (_) { return ''; }
    }
    return /^\/[A-Za-z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp)$/i.test(path)
      ? 'https://image.tmdb.org/t/p/w500' + path : '';
  }

  function safeTmdbDetailsUrl(raw) {
    const safe = safeWebUrl(raw, true);
    if (!safe) return '';
    try {
      const url = new URL(safe);
      return url.origin === 'https://www.themoviedb.org' && /^\/(?:movie|tv)\/[1-9]\d{0,9}\/?$/.test(url.pathname) &&
        !url.search && !url.hash ? url.href : '';
    } catch (_) { return ''; }
  }

  function safePornFlipUrl(raw) {
    const safe = safeWebUrl(raw, true);
    if (!safe) return '';
    try {
      const host = new URL(safe).hostname.toLowerCase().replace(/^www\./, '');
      return host === 'pornflip.com' || host.endsWith('.pornflip.com') ? safe : '';
    } catch (_) { return ''; }
  }

  function pornFlipVideoId(raw) {
    const safe = safePornFlipUrl(raw);
    if (!safe) return '';
    try {
      const path = new URL(safe).pathname.split('/').filter(Boolean);
      const id = /^(?:v|video|videos|sv|embed)$/i.test(path[0] || '') ? path[1] : path[0];
      return /^[A-Za-z0-9_-]{8,32}$/.test(id || '') ? id : '';
    } catch (_) { return ''; }
  }

  function pornFlipEmbedUrl(item) {
    if (!item) return '';
    const url = safePornFlipUrl(item.url);
    const id = String(item.id || '').trim();
    if (!url || !/^[A-Za-z0-9_-]{8,32}$/.test(id) || pornFlipVideoId(url) !== id) return '';
    return 'https://www.pornflip.com/embed/' + encodeURIComponent(id);
  }

  function isPornFlipEmbedUrl(raw) {
    const safe = safePornFlipUrl(raw);
    if (!safe) return false;
    try {
      const url = new URL(safe);
      return url.origin === 'https://www.pornflip.com' &&
        /^\/embed\/[A-Za-z0-9_-]{8,32}\/?$/i.test(url.pathname) && !url.search && !url.hash;
    } catch (_) { return false; }
  }

  function isAdultSource(site) { return site === 'pornflip' || site === 'eporner'; }

  function safeEpornerUrl(raw) {
    const safe = safeWebUrl(raw, true);
    if (!safe) return '';
    try {
      const url = new URL(safe);
      if (url.port) return '';
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      return host === 'eporner.com' || host.endsWith('.eporner.com') ? safe : '';
    } catch (_) { return ''; }
  }

  function epornerVideoId(raw) {
    const safe = safeEpornerUrl(raw);
    if (!safe) return '';
    try {
      const path = new URL(safe).pathname;
      const match = path.match(/^\/(?:video-([A-Za-z0-9]{11})|embed\/([A-Za-z0-9]{11}))(?:\/|$)/i);
      return match ? (match[1] || match[2]) : '';
    } catch (_) { return ''; }
  }

  function safeEpornerEmbed(raw, id) {
    const safe = safeEpornerUrl(raw);
    if (!safe || !/^[A-Za-z0-9]{11}$/.test(String(id || ''))) return '';
    try {
      const url = new URL(safe);
      const match = url.pathname.match(/^\/embed\/([A-Za-z0-9]{11})\/?$/i);
      if (!match || match[1] !== id || url.search || url.hash) return '';
      return url.href;
    } catch (_) { return ''; }
  }

  function isAdultItem(item) {
    if (!item) return false;
    if (isAdultSource(String(item.site || '').toLowerCase())) return true;
    try {
      const host = new URL(String(item.url || '')).hostname.toLowerCase().replace(/^www\./, '');
      return host === 'pornflip.com' || host.endsWith('.pornflip.com') ||
        host === 'eporner.com' || host.endsWith('.eporner.com');
    } catch (_) { return false; }
  }

  function normalize(raw, site) {
    if (!raw || typeof raw !== 'object') return null;
    const source = String(raw.site || site || '').toLowerCase();
    const isYT = source === 'youtube' || source === 'yt';
    const isDM = source === 'dailymotion' || source === 'dm';
    const isPF = source === 'pornflip';
    const isEP = source === 'eporner';
    const isTMDB = source === 'tmdb';
    const rawType = String(raw.type || '').toLowerCase();
    const type = ['video', 'channel', 'playlist', 'movie', 'tv'].includes(rawType) ? rawType : 'video';
    let id = String(raw.id || '').trim();
    let url = String(raw.url || '').trim();
    if (isTMDB) {
      if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id)) return null;
      url = 'https://www.themoviedb.org/' + type + '/' + id;
    } else if (type === 'video') {
      if (isYT) {
        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) id = U.parseYouTube(url) || '';
        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
        url = 'https://www.youtube.com/watch?v=' + id;
      } else if (isDM) {
        if (!/^[A-Za-z0-9]{1,32}$/.test(id)) {
          const match = url.match(/(?:dailymotion\.com\/(?:video)\/|dai\.ly\/)([A-Za-z0-9]+)/i);
          id = match ? match[1] : '';
        }
        if (!/^[A-Za-z0-9]{1,32}$/.test(id)) return null;
        if (!url) url = 'https://www.dailymotion.com/video/' + id;
      } else if (isPF) {
        url = safePornFlipUrl(url);
        if (!url) return null;
        id = id || url;
      } else if (isEP) {
        url = safeEpornerUrl(url);
        if (!url) return null;
        const pathId = epornerVideoId(url);
        if (!/^[A-Za-z0-9]{11}$/.test(id)) id = pathId;
        if (!/^[A-Za-z0-9]{11}$/.test(id) || (pathId && pathId !== id)) return null;
      } else {
        if (!url) return null;
        id = id || url;
      }
    } else if (type === 'channel') {
      if (!isYT) return null;
      const profile = safeYouTubeProfile(url || raw.channelUrl || raw.channel_url);
      if (!profile) return null;
      url = profile;
      id = id || String(raw.channelId || raw.channel_id || profile);
    } else if (type === 'playlist') {
      if (!isYT) return null;
      const playlist = U.parseYouTubePlaylist(url) || id;
      if (!/^[A-Za-z0-9_-]{2,64}$/.test(playlist)) return null;
      id = playlist;
      url = 'https://www.youtube.com/playlist?list=' + id;
    }
    url = isPF ? safePornFlipUrl(url) : isEP ? safeEpornerUrl(url) : safeWebUrl(url, false);
    if (!url) return null;
    let thumb = isTMDB ? tmdbPosterUrl(raw.thumb || raw.posterPath || raw.poster_path || raw.thumbnail || '')
      : isPF ? safePornFlipUrl(raw.thumb || raw.thumbnail || '')
        : isEP ? safeEpornerUrl(raw.thumb || raw.thumbnail || raw.default_thumb && raw.default_thumb.src || '')
          : safeWebUrl(raw.thumb || raw.thumbnail || '', true);
    if (!thumb && isYT && type === 'video') thumb = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
    if (!thumb && isDM) thumb = 'https://www.dailymotion.com/thumbnail/video/' + id;
    const rawCategories = Array.isArray(raw.categoryRefs) ? raw.categoryRefs : raw.categories;
    const categoryRefs = isEP && Array.isArray(rawCategories) ? rawCategories.map(category => {
      const value = typeof category === 'string' ? { name: category } : category || {};
      const name = String(value.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!name) return null;
      return {
        id: value.id == null ? '' : String(value.id).slice(0, 40), name,
        slug: String(value.slug || '').trim().slice(0, 120), url: safeEpornerUrl(value.url || '')
      };
    }).filter(Boolean).slice(0, 5) : [];
    const rawPerformers = Array.isArray(raw.performerRefs) ? raw.performerRefs : raw.pornstars;
    const performerRefs = isEP && Array.isArray(rawPerformers) ? rawPerformers.map(person => {
      const value = person || {};
      const name = String(value.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!name) return null;
      return {
        id: value.id == null ? '' : String(value.id).slice(0, 40), name,
        url: safeEpornerUrl(value.url || ''), gender: value.gender === 'female' || value.gender === 'male' ? value.gender : '',
        videos: Math.max(0, Number(value.videos) || 0), photos: Math.max(0, Number(value.photos) || 0)
      };
    }).filter(Boolean).slice(0, 5) : [];
    const performers = performerRefs.map(person => person.name).join(', ');
    const categories = categoryRefs.map(category => category.name);
    const quality = isEP && raw.quality && typeof raw.quality === 'object'
      ? { max: String(raw.quality.max || '').trim(), hd: raw.quality.hd === true, vr: raw.quality.vr === true,
        fps: Number(raw.quality.fps) || 0, available: Array.isArray(raw.quality.available)
          ? raw.quality.available.map(value => String(value || '').trim()).filter(Boolean).slice(0, 7) : [] } : null;
    const translation = isEP && raw.translation && typeof raw.translation === 'object'
      ? { lang: String(raw.translation.lang || '').trim(), title: String(raw.translation.title || '').trim() } : null;
    const author = String(raw.author || raw.owner || raw.channel || performers).replace(/\s+/g, ' ').trim().slice(0, 140);
    const channelId = String(raw.channelId || raw.channel_id ||
      (isYT && type === 'channel' && /^UC[A-Za-z0-9_-]{20,30}$/.test(id) ? id : '')).trim().slice(0, 120);
    const channelUrl = isYT ? safeYouTubeProfile(raw.channelUrl || raw.channel_url ||
      (channelId.match(/^UC[A-Za-z0-9_-]{20,30}$/) ? 'https://www.youtube.com/channel/' + channelId : '')) : '';
    const title = String(raw.title || '').replace(/\s+/g, ' ').trim().slice(0, 240) || 'بدون عنوان';
    const releaseDate = isTMDB ? String(raw.releaseDate || raw.release_date || raw.first_air_date || '').trim().slice(0, 10) : '';
    const ratingValue = isTMDB ? Number(raw.rating == null ? raw.vote_average : raw.rating) : 0;
    const rating = Number.isFinite(ratingValue) && ratingValue >= 0 && ratingValue <= 10 ? ratingValue : 0;
    const originalTitle = isTMDB ? String(raw.originalTitle || raw.original_title || raw.original_name || '')
      .replace(/\s+/g, ' ').trim().slice(0, 240) : '';
    const overview = isTMDB ? String(raw.overview || '').replace(/\s+/g, ' ').trim().slice(0, 600) : '';
    return {
      id, type, site: isYT ? 'youtube' : isDM ? 'dailymotion' : isPF ? 'pornflip' : isEP ? 'eporner' : isTMDB ? 'tmdb' : (source || 'external'),
      title, url, thumb, duration: Number(raw.duration || raw.length_sec) || 0, author,
      originalTitle, releaseDate, rating, overview,
      embedUrl: isEP ? safeEpornerEmbed(raw.embed || raw.embedUrl, id) : '',
      categories, categoryRefs, performerRefs, quality, translation, channelId, channelUrl,
      count: Number(raw.count || raw.channel_follower_count || raw.views || 0) || 0
    };
  }

  function epornerInteger(raw, key, minimum, maximum) {
    const value = String(raw == null ? '' : raw).trim();
    if (!/^\d+$/.test(value)) throw new Error(key + ' يجب أن يكون عددًا صحيحًا');
    const parsed = BigInt(value);
    if (parsed < BigInt(minimum) || (maximum != null && parsed > BigInt(maximum)))
      throw new Error(key + ' يجب أن يكون بين ' + minimum + (maximum == null ? ' فأكثر' : ' و' + maximum));
    return parsed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(parsed) : parsed.toString();
  }

  function incrementEpornerPage(value) {
    const raw = String(value == null || value === '' ? '1' : value).trim();
    return /^\d+$/.test(raw) ? (BigInt(raw) + 1n).toString() : '2';
  }

  function epornerSearchParams(term, pageOverride) {
    const page = pageOverride == null ? 1 : epornerInteger(pageOverride, 'page', 1, null);
    return {
      query: String(term || '').trim() || 'all',
      per_page: 30,
      page,
      order: 'latest',
      gay: 0,
      lq: 1,
      thumbs: 'default',
      fields: 'categories,pornstars,quality',
      format: 'json'
    };
  }

  /**
   * المحاولة الأولى: سيرفر Java (yt-dlp لكل المصادر، مع واجهة ديليموشن كخيار احتياطي).
   * نفرّق بدقّة بين ثلاث حالات كانت تُظهر كلها رسالة واحدة مبهمة:
   *   1) لا سيرفر أصلاً (ملف file://، منفذ خاطئ، سيرفر قديم) → null
   *   2) السيرفر موجود لكن خدمة البحث معطّلة (5xx) → خطأ serverDown
   *   3) خطأ من عندنا (4xx) → خطأ عادي
   */
  async function fromServer(term, limit, site, type, browse) {
    if (site === 'eporner') {
      if (!state.adultConfirmed) throw new Error('تأكيد 18+ مطلوب قبل البحث في ePorner');
      if (!window.WTEpornerApi) throw new Error('عميل ePorner API غير متاح في هذه النسخة');
      const params = epornerSearchParams(term, browse && browse.page != null ? browse.page : null);
      const page = String(params.page || '1');
      let data;
      try {
        data = await window.WTEpornerApi.search(params);
      } catch (error) {
        if (error && error.status) { state.server = true; throw error; }
        state.reason = location.protocol === 'file:'
          ? 'الصفحة مفتوحة كملف (file://) لا عبر سيرفر Java'
          : 'تعذّر الاتصال بخادم ePorner على ' + (apiBaseUrl() || location.host || 'العنوان الحالي');
        return null;
      }
      state.reason = '';
      if (typeof data === 'string') return {
        items: [], raw: data, source: 'eporner-api-xml', hasMore: false, nextOffset: incrementEpornerPage(page),
        totalCount: 0, totalPages: page, format: params.format
      };
      if (!data || !Array.isArray(data.videos)) throw new Error('استجابة بحث ePorner غير مفهومة');
      const totalPagesValue = data.total_pages == null ? page : String(data.total_pages);
      let hasMore = false;
      try { hasMore = BigInt(page) < BigInt(totalPagesValue); } catch (_) { hasMore = false; }
      return {
        items: data.videos.map(item => normalize({ ...item, type: 'video', site: 'eporner' }, 'eporner')).filter(Boolean),
        source: 'eporner-api', hasMore, nextOffset: incrementEpornerPage(page),
        totalCount: Number(data.total_count) || 0, totalPages: Number(data.total_pages) || Number(page) || 1,
        format: params.format
      };
    }
    const api = (window.WTServer && window.WTServer.api) ? window.WTServer.api('api/search') : 'api/search';
    const params = new URLSearchParams({ q: term || '', limit: String(limit), site: String(site || '') });
    if (site === 'pornflip') {
      if (!state.adultConfirmed) throw new Error('تأكيد 18+ مطلوب قبل البحث في PornFlip');
      params.set('adult_confirmed', '1');
    }
    if (browse) {
      params.set('browse', browse.type);
      params.set('url', browse.url);
      params.set('offset', String(browse.offset || 0));
    } else if (site === 'youtube') {
      params.set('type', type || 'video');
    } else if (site === 'tmdb') {
      params.set('type', type || 'multi');
    }
    const url = api + '?' + params.toString();
    let response = null;
    try {
      response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    } catch (networkError) {
      state.reason = location.protocol === 'file:'
        ? 'الصفحة مفتوحة كملف (file://) لا عبر السيرفر'
        : 'تعذّر الاتصال بالسيرفر على ' + (location.host || 'العنوان الحالي');
      return null;
    }
    let text = '';
    try { text = await response.text(); } catch (e) { text = ''; }
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!response.ok) {
      const message = (data && data.error) ? data.error : 'استجابة غير متوقعة (' + response.status + ')';
      if (response.status === 426) {                            /* ليس سيرفر API أصلاً */
        state.status = 426;
        state.reason = wrongApiMessage(String(api).replace(/\/api\/search$/, ''), 426);
        return null;
      }
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        state.reason = await diagnoseMissing(response.status);   /* لا تستخدم status وحدها: هي دالة العرض */
        return null;
      }
      if (response.status >= 400 && response.status < 500) throw new Error(message);
      const error = new Error(message);              /* 5xx: السيرفر موجود لكن yt-dlp/Python معطّل */
      error.serverDown = true;
      error.status = response.status;
      throw error;
    }
    if (!data || !Array.isArray(data.items)) { state.reason = 'استجابة غير مفهومة من /api/search'; return null; }
    state.reason = '';
    return {
      items: data.items.map(item => normalize(item, site)).filter(Boolean), source: data.source || 'server',
      hasMore: !!data.hasMore, nextOffset: Number(data.nextOffset) || 0, browseType: data.browseType || '', browseUrl: data.browseUrl || ''
    };
  }

  /** هل الصفحة على جهازك أو شبكتك المحلية؟ (خلاف ذلك: استضافة عامة/ثابتة) */
  function privateHost() {
    if (window.WTServer && typeof window.WTServer.isPrivateHost === 'function') return window.WTServer.isPrivateHost();
    return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|\[::1\])/i
      .test(String(location.hostname || ''));
  }

  /**
   * عنوان السيرفر **الفعلي** الذي ستُوجَّه إليه الطلبات:
   * WTServer.apiBase() (config.js أو ?api= أو localStorage) ثم config.js.
   */
  function apiBaseUrl() {
    if (window.WTServer && typeof window.WTServer.apiBase === 'function') {
      const eff = window.WTServer.apiBase();
      if (eff) return String(eff).replace(/\/+$/, '');
    }
    const js = window.WT_CONFIG && window.WT_CONFIG.javaServer;
    return js && js.apiBase ? String(js.apiBase).replace(/\/+$/, '') : '';
  }

  /**
   * ردّ 426 Upgrade Required: العنوان يرفض طلبات HTTP العادية كلها.
   * سيرفرنا (Java) لا يردّ 426 أبداً — فمن يفعل هو غالباً خدمة WebSocket
   * لشخص آخر، أي: **العنوان المضبوط ليس سيرفر API**. نقولها صراحة بدل
   * «تعذّر الاتصال» الذي يوحي بأن السيرفر نائم أو معطّل.
   */
  function wrongApiMessage(api, status) {
    return 'السيرفر ' + (api || location.origin) + ' ردّ ' + status + ' Upgrade Required — أي أنه لا يخدم طلبات HTTP عادية ' +
      '(خدمة WebSocket فقط، أو عنوان خدمة أخرى غير خدمتك). انسخ عنوان خدمتك من لوحة Render ' +
      '(الرابط أعلى صفحة الخدمة) وجرّبه فوراً بإضافة ?api=<العنوان> للرابط.';
  }

  /**
   * /api/search غير موجود (404): هل هو سيرفر Java قديم، أم ليس سيرفر Java أصلاً؟
   * نفحص /api/healthz لأنها موجودة في كل نسخة Java حديثة.
   */
  async function diagnoseMissing(status) {
    const from = location.origin && location.origin !== 'null' ? location.origin : 'ملف محلي (file://)';
    const base = 'الصفحة مفتوحة من ' + from + '، وهذا السيرفر لا يعرض /api/search (' + status + ')';
    if (!privateHost()) {
      return base + ' — استضافة ثابتة: اضبط javaServer.apiBase بعنوان سيرفر Render في assets/js/config.js';
    }
    let java = false;
    try {
      const health = (window.WTServer && window.WTServer.api) ? window.WTServer.api('healthz') : 'healthz';
      const probe = await fetch(health, { headers: { Accept: 'text/plain' }, cache: 'no-store' });
      java = !!probe && probe.ok;
    } catch (e) { java = false; }
    return base + ' — ' + (java
      ? 'سيرفر Java يعمل لكنه نسخة قديمة: أعد build.bat ثم run.bat'
      : 'هذا ليس سيرفر Java: شغّل run.bat وافتح الصفحة من العنوان الذي تطبعه اللافتة');
  }

  /** بديل للاستضافة الثابتة: واجهة ديليموشن العامة (يوتيوب بلا مفتاح → غير متاح) */
  async function fromDailymotion(term, limit) {
    const url = 'https://api.dailymotion.com/videos?search=' + encodeURIComponent(term) +
      '&limit=' + limit + '&sort=relevance&fields=id,title,thumbnail_720_url,duration';
    const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('تعذّر الاتصال بديليموشن (HTTP ' + response.status + ')');
    const data = await response.json();
    const list = data && Array.isArray(data.list) ? data.list : [];
    return { items: list.map(item => normalize(item, 'dailymotion')).filter(Boolean), source: 'dailymotion' };
  }

  async function runSearch(term) {
    const enteredQuery = String(term || '').trim();
    if (isAdultSource(state.site) && !state.adultConfirmed) {
      requestAdultConfirmation('search', enteredQuery);
      return;
    }
    if (state.site !== 'eporner' && enteredQuery.length < 2) {
      status('اكتب كلمتين على الأقل للبحث', true);
      el.input.focus();
      return;
    }
    const query = state.site === 'eporner' && !enteredQuery ? 'all' : enteredQuery;
    const token = ++state.token;
    state.view = 'search';
    state.browse = null;
    state.loading = true;
    state.query = query;
    state.epornerNextPage = state.site === 'eporner' ? '2' : 1;
    state.epornerHasMore = false;
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    el.go.disabled = true;
    skeleton(8);
    el.empty.hidden = true;
    status('جارٍ البحث عن «' + query + '»…');
    try {
      let result = null;
      try {
        const requestType = state.site === 'youtube' ? state.searchType
          : state.site === 'tmdb' ? state.tmdbType : 'video';
        result = await fromServer(query, LIMIT, state.site, requestType);
        if (token !== state.token) return;
        state.server = result !== null;
      } catch (error) {
        if (token !== state.token) return;
        if (error && error.serverDown) {
          state.server = true;
          if (state.site !== 'dailymotion') throw error;
          try {
            result = await fromDailymotion(query, LIMIT);
            if (token !== state.token) return;
          } catch (_) { throw error; }
        } else {
          state.server = null;
          throw error;
        }
      }
      if (!result) {
        state.server = false;
        result = ['youtube', 'pornflip', 'eporner', 'tmdb'].includes(state.site)
          ? { items: [], source: 'none' }
          : await fromDailymotion(query, LIMIT);
        if (token !== state.token) return;
      }
      state.items = result.items.map(item => normalize(item, state.site)).filter(item =>
        item && (!isAdultItem(item) || (isAdultSource(state.site) && state.adultConfirmed)));
      state.viewItems = state.items;
      state.epornerHasMore = state.site === 'eporner' && !!result.hasMore;
      state.epornerNextPage = state.site === 'eporner'
        ? String(result.nextOffset || incrementEpornerPage('1')) : 1;
      el.browseMore.hidden = !state.epornerHasMore;
      updateNote();
      if (state.site === 'eporner' && typeof result.raw === 'string') {
        state.items = [];
        state.viewItems = [];
        el.results.innerHTML = '';
        el.results.setAttribute('aria-busy', 'false');
        el.empty.hidden = false;
        el.emptyText.textContent = 'أعاد ePorner ردًا غير قابل للعرض كبطاقات. أعد المحاولة لاحقًا.';
        state.epornerHasMore = false;
        el.browseMore.hidden = true;
        status('تعذّر قراءة نتائج ePorner');
        renderChips();
        return;
      }
      if (!state.items.length) {
        el.results.innerHTML = '';
        el.results.setAttribute('aria-busy', 'false');
        el.empty.hidden = false;
        if (state.site === 'youtube') {
          const requestedType = state.searchType === 'all' ? 'الفيديوهات والقنوات والقوائم' :
            ({ video: 'الفيديوهات', channel: 'القنوات', playlist: 'قوائم التشغيل' }[state.searchType] || 'النتائج');
          el.emptyText.textContent = state.server === false
            ? 'بحث يوتيوب يحتاج سيرفر Java مع yt-dlp' + (state.reason ? ' — ' + state.reason : '') +
              (privateHost()
                ? ' — افتح الصفحة من العنوان الذي تطبعه لافتة run.bat (مثل http://localhost:8081/search.html)'
                : ' — على استضافة ثابتة: اضبط javaServer.apiBase بعنوان سيرفر Render في assets/js/config.js') +
              ' — حدّث yt-dlp ثم أعد المحاولة: py -m pip install -U yt-dlp'
            : 'لم يُرجع يوتيوب ' + requestedType + ' عن «' + query + '» — حدّث yt-dlp ثم أعد المحاولة: py -m pip install -U yt-dlp';
        } else if (state.site === 'pornflip') {
          el.emptyText.textContent = state.server === false
            ? 'بحث PornFlip يحتاج خادم Java.' + (state.reason ? ' — ' + state.reason : ' شغّل الخادم أو اضبط javaServer.apiBase ثم أعد المحاولة.')
            : 'لم يُرجع PornFlip نتائج عن «' + query + '» — جرّب عبارة أخرى.';
        } else if (state.site === 'eporner') {
          el.emptyText.textContent = state.server === false
            ? 'عمليات ePorner تحتاج خادم Java.' + (state.reason ? ' — ' + state.reason : ' شغّل الخادم أو اضبط javaServer.apiBase ثم أعد المحاولة.')
            : 'لم يُرجع ePorner نتائج عن «' + query + '» — جرّب عبارة أخرى.';
        } else if (state.site === 'tmdb') {
          el.emptyText.textContent = state.server === false
            ? 'بحث TMDb يحتاج سيرفر Java مضبوطًا بمتغير TMDB_API_READ_ACCESS_TOKEN.' +
              (state.reason ? ' — ' + state.reason : ' اضبطه في بيئة الخادم ثم أعد المحاولة.')
            : 'لم يُرجع TMDb نتائج عن «' + query + '» — جرّب عبارة أخرى.';
        } else {
          el.emptyText.textContent = 'لا نتائج لـ «' + query + '» في ديليموشن — جرّب كلمة أخرى.';
        }
        status('');
        const suggested = state.searchType === 'video' ? (SUGGESTED[state.site] || []) : [];
        if (suggested.length) {
          el.empty.hidden = true;
          renderSuggested(suggested);
        }
      } else {
        const existing = el.results.parentNode.querySelector('.search-status--suggested');
        if (existing) existing.remove();
        render(state.items);
        if (!isAdultSource(state.site)) pushRecent(query);
        status(state.items.length + ' نتيجة — المصدر: ' + (
          result.source === 'pornflip-html' ? 'PornFlip (صفحة النتائج)' :
          result.source === 'eporner-api' ? 'ePorner API v2' :
          result.source === 'yt-dlp' ? 'yt-dlp على السيرفر' :
          result.source === 'dailymotion-api' ? 'واجهة ديليموشن' :
          result.source === 'tmdb' ? 'TMDb API' : 'ديليموشن مباشرة'
        ));
        loadFavoriteState(false).then(() => {
          if (token === state.token && state.view === 'search' && !state.browse) render(state.items);
        });
      }
      renderChips();
    } catch (error) {
      if (token !== state.token) return;
      el.results.innerHTML = '';
      el.results.setAttribute('aria-busy', 'false');
      el.empty.hidden = false;
      el.emptyText.textContent = error && error.serverDown
        ? state.site === 'pornflip'
          ? 'تعذّر جلب نتائج PornFlip من الخادم (' + (error.status || '5xx') + '): ' + (error.message || '')
          : state.site === 'eporner'
            ? 'تعذّر الاتصال بواجهة ePorner API (' + (error.status || '5xx') + '): ' + (error.message || '') +
              (error.retryAfter ? ' — أعد المحاولة بعد ' + error.retryAfter + ' ثانية' : '')
            : state.site === 'tmdb'
              ? 'تعذّر الاتصال بواجهة TMDb (' + (error.status || '5xx') + '): ' + (error.message || '')
              : 'خدمة البحث على السيرفر معطّلة (' + (error.status || '5xx') + '): ' + (error.message || '') +
                ' — حدّث yt-dlp: py -m pip install -U yt-dlp'
        : 'تعذّر البحث — تحقّق من الاتصال ثم أعد المحاولة';
      status(error && error.message ? error.message : 'تعذّر البحث', true);
    } finally {
      if (token === state.token) {
        state.loading = false;
        el.go.disabled = false;
      }
    }
  }

  async function loadMoreEporner() {
    if (state.site !== 'eporner' || state.view !== 'search' || state.loading || !state.epornerHasMore) return;
    const token = ++state.token;
    const page = state.epornerNextPage;
    state.loading = true;
    el.browseLoadMore.disabled = true;
    status('جارٍ تحميل الصفحة ' + page + ' من ePorner…');
    try {
      const result = await fromServer(state.query, LIMIT, 'eporner', 'video', { page });
      if (token !== state.token || state.site !== 'eporner') return;
      const seen = new Set(state.items.map(item => item.id));
      const found = result.items.filter(item => !seen.has(item.id));
      state.items = state.items.concat(found);
      state.viewItems = state.items;
      state.epornerNextPage = String(result.nextOffset || incrementEpornerPage(page));
      state.epornerHasMore = !!result.hasMore;
      render(state.items);
      el.browseMore.hidden = !state.epornerHasMore;
      status(state.items.length + ' نتيجة — ePorner API v2');
      loadFavoriteState(false).then(() => {
        if (token === state.token && state.site === 'eporner' && state.view === 'search') render(state.items);
      });
    } catch (error) {
      if (token !== state.token) return;
      status(error && error.message ? error.message : 'تعذّر تحميل نتائج ePorner الإضافية', true);
    } finally {
      if (token === state.token) {
        state.loading = false;
        el.browseLoadMore.disabled = false;
      }
    }
  }

  function updateNote() {
    const noServer = state.server === false;
    el.note.hidden = !noServer;
    if (!noServer || !el.noteText) return;
    if (state.status === 426 && state.reason) { el.noteText.textContent = state.reason; return; }
    /* التوجيه يختلف جذرياً بين «جهازك» و«استضافة ثابتة» */
    let where;
    const api = apiBaseUrl();
    if (location.protocol === 'file:') {
      where = 'أنت تفتح الصفحة كملف (file://) — لا تعمل أي نقطة /api. شغّل run.bat ثم افتح العنوان الذي تطبعه اللافتة.';
    } else if (!privateHost()) {
      where = (api
        ? 'تعذّر الوصول إلى السيرفر ' + api + (state.reason ? ' — ' + state.reason : '') +
          '. تأكد أنه يعمل (افتح ' + api + '/healthz) وأن نطاق الموقع مضاف إلى WT_ALLOWED_ORIGINS.'
        : 'هذه استضافة ثابتة (' + (location.host || '') + ') ولا تحتوي أي نقطة /api. ' +
          'اضبط javaServer.apiBase بعنوان سيرفر Render في assets/js/config.js' +
          ' — أو جرّب الآن بإضافة ?api=https://<عنوان السيرفر> للرابط.');
    } else {
      where = (state.reason || '') + ' — أغلق كل نسخة قديمة (taskkill /F /IM java.exe) ثم شغّل run.bat واقرأ المنفذ من اللافتة.';
    }
    const siteMsg = state.site === 'youtube'
      ? 'بحث يوتيوب يحتاج سيرفر Java مع yt-dlp. '
      : state.site === 'pornflip'
        ? 'بحث PornFlip يحتاج سيرفر Java، ويُشغّل عبر مشغّله المضمّن. '
        : state.site === 'eporner'
          ? 'بحث وعمليات ePorner API v2 تحتاج سيرفر Java. '
          : state.site === 'tmdb'
            ? 'بحث TMDb يحتاج سيرفر Java مع TMDB_API_READ_ACCESS_TOKEN مضبوطًا في بيئة الخادم. '
            : 'نتائج البحث تعمل، لكن استخراج رابط التشغيل المباشر يحتاج سيرفر Java مع yt-dlp. ';
    el.noteText.textContent = siteMsg + where;
  }

  /* ============================== 3) العرض ============================== */

  function favoriteKey(item) {
    try { return Favorites && Favorites.identity ? Favorites.identity(item) : ''; }
    catch (_) { return ''; }
  }

  function isFavorite(item) {
    const key = favoriteKey(item);
    return !!key && state.favoriteKeys.has(key);
  }

  async function loadFavoriteState(force) {
    if (!Favorites || typeof Favorites.list !== 'function') return null;
    try {
      const list = await Favorites.list({ force: !!force });
      state.favoriteKeys = new Set(list.map(favoriteKey).filter(Boolean));
      state.favoriteError = null;
      return list;
    } catch (error) {
      state.favoriteError = error;
      state.favoriteKeys = new Set();
      return null;
    }
  }

  function paintFavoriteButton(button, saved) {
    if (!button) return;
    const on = !!saved;
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', String(on));
    const label = on ? 'إزالة من المفضّلة' : 'إضافة إلى المفضّلة';
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
  }

  async function toggleFavorite(item) {
    if (isAdultItem(item)) throw new Error('حفظ نتائج مصادر البالغين في المفضّلة غير متاح');
    if (!Favorites || typeof Favorites.toggle !== 'function') throw new Error('خدمة المفضّلة غير متاحة');
    const result = await Favorites.toggle(item);
    const key = favoriteKey(item);
    if (key) {
      if (result.saved) state.favoriteKeys.add(key);
      else state.favoriteKeys.delete(key);
    }
    if (state.view === 'favorites' && !result.saved)
      state.items = state.items.filter(value => favoriteKey(value) !== key);
    if (state.browse) {
      render(state.browse.items);
    } else {
      state.viewItems = state.items;
      render(state.items);
      if (state.view === 'favorites' && !result.saved) {
        status(state.items.length ? state.items.length + ' فيديو في مفضّلتك' : '');
        el.empty.hidden = state.items.length > 0;
        if (!state.items.length) el.emptyText.textContent = 'لم تحفظ فيديوهات بعد — اضغط القلب على فيديو لإضافته إلى مفضّلتك';
      }
    }
    paintFavoriteButton(el.favorite, state.current && isFavorite(state.current));
    U.toast(result.saved ? 'حُفظ الفيديو في مفضّلتك الشخصية' : 'أُزيل الفيديو من مفضّلتك', 'success', 2200);
    return result;
  }

  function render(items) {
    items = Array.isArray(items) ? items : [];
    state.viewItems = items;
    el.empty.hidden = items.length > 0;
    el.results.setAttribute('aria-busy', 'false');
    el.results.innerHTML = items.map((item, index) => {
      const type = item.type || 'video';
      const isVideo = type === 'video';
      const isTMDB = item.site === 'tmdb';
      const displayTitle = item.translation && item.translation.title ? item.translation.title : item.title;
      const tmdbOriginalTitle = isTMDB && item.originalTitle && item.originalTitle !== displayTitle
        ? '<span class="result-card__translation">العنوان الأصلي · ' + U.esc(item.originalTitle) + '</span>' : '';
      const originalTitle = tmdbOriginalTitle || (displayTitle !== item.title
        ? '<span class="result-card__translation">العنوان الأصلي · ' + U.esc(item.title) + '</span>' : '');
      const badge = isVideo ? duration(item.duration) : '';
      const tag = type === 'channel' ? 'قناة' : type === 'playlist' ? 'قائمة تشغيل'
        : type === 'movie' ? 'فيلم' : type === 'tv' ? 'مسلسل' : '';
      const thumb = item.thumb
        ? '<img class="result-card__img" src="' + U.esc(item.thumb) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
        : '<span class="result-card__thumb--placeholder">' + IC.html(type === 'channel' ? 'users' : type === 'playlist' ? 'playlist' : 'film', 36) + '</span>';
      const channel = isVideo && item.channelUrl
        ? '<button class="result-card__channel" type="button" data-channel-index="' + index + '" aria-label="تصفّح قناة ' + U.esc(item.author || 'الفيديو') + '">' +
            IC.html('users', 14) + '<span>' + U.esc(item.author || 'افتح القناة') + ' · القناة</span></button>'
        : '';
      const hasPerformerProfile = item.site === 'eporner' && Array.isArray(item.performerRefs) && item.performerRefs.length > 0;
      const author = item.author && !channel && !hasPerformerProfile
        ? '<span class="result-card__author">' + U.esc(item.author) + '</span>' : '';
      const count = item.count > 0 ? '<span>' + U.esc(U.fmtCount ? U.fmtCount(item.count) : item.count) + '</span>' : '';
      const heart = isVideo && !isAdultItem(item)
        ? '<button class="result-card__favorite' + (isFavorite(item) ? ' is-on' : '') + '" type="button" data-favorite-index="' + index + '" aria-pressed="' + String(isFavorite(item)) + '" aria-label="' + (isFavorite(item) ? 'إزالة من المفضّلة' : 'إضافة إلى المفضّلة') + '" title="' + (isFavorite(item) ? 'إزالة من المفضّلة' : 'إضافة إلى المفضّلة') + '">' + IC.html('heart', 18) + '</button>'
        : '';
      const epornerTags = [];
      if (item.site === 'eporner') {
        if (item.quality && item.quality.max) epornerTags.push(item.quality.max);
        else if (item.quality && item.quality.hd) epornerTags.push('HD');
        if (item.quality && item.quality.available && item.quality.available.length)
          epornerTags.push(item.quality.available.join(' / '));
        if (item.quality && item.quality.vr) epornerTags.push('VR');
        if (item.quality && item.quality.fps > 0) epornerTags.push(item.quality.fps + ' fps');
      }
      const tmdbTags = [];
      if (isTMDB) {
        const year = String(item.releaseDate || '').match(/^\d{4}/);
        if (year) tmdbTags.push(year[0]);
        if (item.rating > 0) tmdbTags.push('★ ' + item.rating.toFixed(1) + '/10');
      }
      const cardTags = isTMDB ? tmdbTags : epornerTags;
      const extra = cardTags.length ? '<span class="result-card__api-tags">' + cardTags.map(tag =>
        '<span>' + U.esc(tag) + '</span>').join('') + '</span>' : '';
      const overview = isTMDB && item.overview
        ? '<span class="result-card__overview">' + U.esc(item.overview) + '</span>' : '';
      const entityActions = item.site === 'eporner' && ((item.categoryRefs || []).length || (item.performerRefs || []).length)
        ? '<div class="result-card__entity-actions">' +
        (item.categoryRefs || []).slice(0, 2).map((category, entityIndex) =>
          '<button class="result-card__entity-chip" type="button" data-eporner-entity="category" data-video-index="' + index + '" data-entity-index="' + entityIndex + '" aria-label="معلومات الفئة ' + U.esc(category.name) + '"><span>فئة</span><strong>' + U.esc(category.name) + '</strong></button>').join('') +
        (item.performerRefs || []).slice(0, 2).map((person, entityIndex) =>
          '<button class="result-card__entity-chip result-card__entity-chip--performer" type="button" data-eporner-entity="performer" data-video-index="' + index + '" data-entity-index="' + entityIndex + '" aria-label="فتح ملف المؤدّي ' + U.esc(person.name) + '"><span>مؤدٍ</span><strong>' + U.esc(person.name) + '</strong></button>').join('') +
        '</div>' : '';
      const tmdbHref = isTMDB ? safeTmdbDetailsUrl(item.url) : '';
      const action = isTMDB ? 'افتح تفاصيل TMDb' : isVideo ? 'تشغيل' : 'تصفّح';
      const mainOpen = tmdbHref
        ? '<a class="result-card__main result-card__main--external" href="' + U.esc(tmdbHref) + '" target="_blank" rel="noopener noreferrer" aria-label="' + action + ': ' + U.esc(displayTitle) + '">'
        : '<button class="result-card__main" type="button" data-index="' + index + '" aria-label="' + action + ': ' + U.esc(displayTitle) + '">';
      const mainClose = tmdbHref ? '</a>' : '</button>';
      return '<article class="result-card result-card--' + U.esc(type) + '">' +
        mainOpen +
          '<span class="result-card__thumb">' + thumb +
            (badge ? '<span class="result-card__badge">' + badge + '</span>' : '') +
            (tag ? '<span class="result-card__type">' + tag + '</span>' : '') +
            (isVideo ? '<span class="result-card__play"><span>' + IC.html('play', 22) + '</span></span>' : '') +
          '</span>' +
          '<span class="result-card__body">' +
            '<span class="result-card__title">' + U.esc(displayTitle) + '</span>' +
            originalTitle + extra + overview +
            '<span class="result-card__meta">' + author + count + '</span>' +
          '</span>' +
        mainClose + channel + entityActions + heart +
      '</article>';
    }).join('');
  }

  /* عرض اقتراحات حقيقية من المنصة عندما يكون البحث فارغاً — البطاقات تفتح الرابط الحقيقي في تبويب جديد */
  function renderSuggested(items) {
    /* إزالة أي توضيح سابق من بحث سابق */
    const existing = el.results.parentNode.querySelector('.search-status--suggested');
    if (existing) existing.remove();
    el.results.setAttribute('aria-busy', 'false');
    el.results.innerHTML = items.map((item, index) => {
      const badge = duration(item.duration);
      const author = item.author ? '<span class="result-card__author">' + U.esc(item.author) + '</span>' : '';
      const hasThumb = item.thumb ? '<img class="result-card__img" src="' + U.esc(item.thumb) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '<span class="result-card__thumb--empty">' + IC.html('film', 64) + '</span>';
      return '' +
        '<a class="result-card result-card--suggested" href="' + U.esc(item.url) + '" target="_blank" rel="noopener noreferrer" aria-label="افتح: ' + U.esc(item.title) + '">' +
          '<span class="result-card__thumb">' +
            hasThumb +
            (badge ? '<span class="result-card__badge">' + badge + '</span>' : '') +
            '<span class="result-card__open"><span>' + IC.html('link', 18) + '</span></span>' +
          '</span>' +
          '<span class="result-card__body">' +
            '<span class="result-card__title">' + U.esc(item.title) + '</span>' +
            '<span class="result-card__meta">' + author + '</span>' +
          '</span>' +
        '</a>';
    }).join('');
    /* رسالة توضيحية فوق الاقتراحات */
    const hint = document.createElement('p');
    hint.className = 'search-status search-status--suggested';
    hint.textContent = 'لا نتائج — مقترحات من ' + { youtube: 'يوتيوب', dailymotion: 'ديليموشن' }[state.site] || state.site;
    el.results.parentNode.insertBefore(hint, el.results);
  }

  function renderChips() {
    const list = isAdultSource(state.site) ? [] : recent();
    const quick = state.site === 'youtube' ? QUICK_YT
      : state.site === 'tmdb' ? QUICK_TMDB
        : isAdultSource(state.site) ? [] : QUICK_DM;
    const terms = list.concat(quick.filter(v => list.indexOf(v) < 0)).slice(0, 8);
    el.chips.innerHTML = terms.map(term => {
      const isRecent = list.indexOf(term) >= 0;
      return '<button class="chip' + (term === state.query ? ' is-active' : '') + '" type="button" data-term="' + U.esc(term) + '">' +
        '<span>' + U.esc(term) + '</span>' +
        (isRecent ? '<span class="chip__x" data-remove="' + U.esc(term) + '" role="button" tabindex="0" aria-label="حذف من الأخيرة">×</span>' : '') +
        '</button>';
    }).join('');
  }

  function renderTabs() {
    if (el.sources) el.sources.querySelectorAll('[data-site]').forEach(tab => {
      const on = tab.getAttribute('data-site') === state.site;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    if (el.types) {
      el.types.hidden = state.site === 'eporner' || state.site === 'tmdb';
      el.types.querySelectorAll('[data-search-type]').forEach(tab => {
        const on = state.view === 'search' && tab.getAttribute('data-search-type') === state.searchType;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
        if (['channel', 'playlist'].includes(tab.getAttribute('data-search-type')))
          tab.hidden = state.site !== 'youtube';
      });
      el.types.querySelectorAll('[data-search-view]').forEach(tab => {
        const on = state.view === 'favorites';
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
      });
    }
    if (el.tmdbTypes) {
      el.tmdbTypes.hidden = state.site !== 'tmdb';
      el.tmdbTypes.querySelectorAll('[data-tmdb-type]').forEach(tab => {
        const on = tab.getAttribute('data-tmdb-type') === state.tmdbType;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
      });
    }
  }

  const SITE_LABEL_AR = { youtube: 'يوتيوب', dailymotion: 'ديليموشن', pornflip: 'PornFlip · 18+', eporner: 'ePorner · 18+', tmdb: 'TMDb · أفلام ومسلسلات' };
  const TYPE_LABEL_AR = { all: 'الكل', video: 'فيديوهات', channel: 'قنوات', playlist: 'قوائم التشغيل', movie: 'أفلام', tv: 'مسلسلات', multi: 'الكل' };
  function updateSearchPresentation() {
    const active = state.site === 'eporner';
    if (el.form) el.form.classList.toggle('eporner-search-form', active);
    if (el.input) el.input.placeholder = active
      ? 'ابحث عن فيديو أو فئة أو مؤدٍ…'
      : state.site === 'youtube' ? 'ابحث في يوتيوب…'
        : state.site === 'pornflip' ? 'ابحث في PornFlip…'
          : state.site === 'tmdb' ? 'ابحث عن فيلم أو مسلسل في TMDb…' : 'ابحث في ديليموشن…';
    if (el.epornerConsent) el.epornerConsent.hidden = !active || state.adultConfirmed;
    if (el.tmdbAttribution) el.tmdbAttribution.hidden = state.site !== 'tmdb';
    if (el.types) el.types.hidden = active || state.site === 'tmdb';
    if (!active && el.epornerEntityDialog) {
      if (typeof el.epornerEntityDialog.close === 'function') el.epornerEntityDialog.close();
      else el.epornerEntityDialog.removeAttribute('open');
      state.epornerProfile = null;
    }
  }

  function openEpornerEntityProfile(type, entity) {
    if (state.site !== 'eporner' || !state.adultConfirmed || !entity || !entity.name) return;
    const isCategory = type === 'category';
    state.epornerProfile = { type: isCategory ? 'category' : 'performer', ...entity };
    if (el.epornerEntityKind) el.epornerEntityKind.textContent = isCategory ? 'معلومات الفئة' : 'ملف المؤدّي';
    if (el.epornerEntityTitle) el.epornerEntityTitle.textContent = entity.name;
    const facts = [['الاسم', entity.name]];
    if (entity.id) facts.push(['المعرّف', entity.id]);
    if (isCategory && entity.slug) facts.push(['المسار', entity.slug]);
    if (!isCategory && entity.gender) facts.push(['النوع', entity.gender === 'female' ? 'أنثى' : 'ذكر']);
    if (!isCategory && Number(entity.videos) > 0) facts.push(['الفيديوهات', Number(entity.videos).toLocaleString()]);
    if (!isCategory && Number(entity.photos) > 0) facts.push(['الصور', Number(entity.photos).toLocaleString()]);
    if (el.epornerEntityFacts) el.epornerEntityFacts.innerHTML = facts.map(([label, value]) =>
      '<div><dt>' + U.esc(label) + '</dt><dd>' + U.esc(value) + '</dd></div>').join('');
    const profileUrl = safeEpornerUrl(entity.url || '');
    if (el.epornerEntitySource) {
      el.epornerEntitySource.hidden = !profileUrl;
      if (profileUrl) el.epornerEntitySource.href = profileUrl;
      else el.epornerEntitySource.removeAttribute('href');
    }
    if (el.epornerEntityDialog) {
      if (typeof el.epornerEntityDialog.showModal === 'function') el.epornerEntityDialog.showModal();
      else el.epornerEntityDialog.setAttribute('open', '');
    }
  }

  function closeEpornerEntityProfile() {
    if (!el.epornerEntityDialog) return;
    if (typeof el.epornerEntityDialog.close === 'function') el.epornerEntityDialog.close();
    else el.epornerEntityDialog.removeAttribute('open');
    state.epornerProfile = null;
  }

  function searchEpornerEntityProfile() {
    const profile = state.epornerProfile;
    if (!profile || !profile.name) return;
    const name = profile.name;
    closeEpornerEntityProfile();
    el.input.value = name;
    el.clear.hidden = false;
    runSearch(name);
    el.input.focus();
  }

  function updateSourceBadge() {
    const badge = $('searchSourceBadge');
    if (badge) badge.textContent = SITE_LABEL_AR[state.site] || SITE_LABEL_AR.dailymotion;
  }

  function adultGateIsOpen() {
    return !!(el.adultGate && el.adultGate.getAttribute('open') !== null);
  }

  function closeAdultGate() {
    if (!el.adultGate) return;
    if (typeof el.adultGate.close === 'function') el.adultGate.close();
    else el.adultGate.removeAttribute('open');
  }

  function clearSearchResults(message) {
    state.items = [];
    state.viewItems = [];
    el.results.innerHTML = '';
    el.results.setAttribute('aria-busy', 'false');
    el.empty.hidden = false;
    el.emptyText.textContent = message || 'ابحث عن فيديو لتبدأ';
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    status('');
  }

  function requestAdultConfirmation(action, query) {
    if (state.adultConfirmed) return false;
    if (action) {
      state.pendingAdultAction = action;
      state.pendingAdultQuery = String(query || '').trim();
    } else if (!adultGateIsOpen()) {
      state.pendingAdultAction = '';
      state.pendingAdultQuery = '';
    }
    status('يتطلب ' + (SITE_LABEL_AR[state.site] || 'المصدر المخصص للبالغين') + ' إقرارًا صريحًا بأن عمرك 18 عامًا أو أكثر.');
    if (el.adultGateTitle) el.adultGateTitle.textContent = (SITE_LABEL_AR[state.site] || 'مصدر بالغين') + ' — تأكيد العمر';
    if (!el.adultGate) return true;
    if (!adultGateIsOpen()) {
      if (typeof el.adultGate.showModal === 'function') el.adultGate.showModal();
      else el.adultGate.setAttribute('open', '');
      if (el.adultGateAccept && typeof el.adultGateAccept.focus === 'function') el.adultGateAccept.focus();
    }
    return true;
  }

  function acceptAdultConfirmation() {
    state.adultConfirmed = true;
    try { window.sessionStorage.setItem(ADULT_ACK_KEY, 'yes'); } catch (_) { /* يبقى التأكيد في ذاكرة الصفحة */ }
    updateSearchPresentation();
    const action = state.pendingAdultAction;
    const query = state.pendingAdultQuery;
    state.pendingAdultAction = '';
    state.pendingAdultQuery = '';
    closeAdultGate();
    status('');
    if (action === 'search') runSearch(query);
    else if (action === 'favorites') showFavorites();
    else {
      el.empty.hidden = false;
      el.emptyText.textContent = state.site === 'eporner'
        ? 'ابحث عن فيديو، أو اختر فئة أو مؤدّيًا من الدليل.'
        : 'اكتب عبارة للبحث في ' + (SITE_LABEL_AR[state.site] || 'المصدر') + ' بعد إقرار 18+.';
      status('');
    }
  }

  function cancelAdultConfirmation() {
    closeAdultGate();
    state.pendingAdultAction = '';
    state.pendingAdultQuery = '';
    const fallback = ['youtube', 'dailymotion'].includes(state.previousSite) ? state.previousSite : 'dailymotion';
    state.site = fallback;
    state.previousSite = fallback;
    state.view = 'search';
    state.browse = null;
    state.loading = false;
    state.token++;
    state.query = '';
    el.input.value = '';
    el.clear.hidden = true;
    el.go.disabled = false;
    updateSourceBadge();
    renderTabs();
    renderChips();
    updateNote();
    updateSearchPresentation();
    clearSearchResults('لم يتم تأكيد العمر؛ لم يُرسل أي طلب إلى مصدر البالغين.');
    status('لم يتم تأكيد 18+؛ لم يُرسل أي طلب إلى مصدر البالغين.');
  }

  function setSite(site, run) {
    const nextSite = ['youtube', 'dailymotion', 'pornflip', 'eporner', 'tmdb'].includes(site) ? site : 'dailymotion';
    if (nextSite === state.site && !(isAdultSource(nextSite) && !state.adultConfirmed)) return;
    if (isAdultSource(nextSite) && !state.adultConfirmed) {
      if (!isAdultSource(state.site)) state.previousSite = state.site;
      state.site = nextSite;
      if (['channel', 'playlist'].includes(state.searchType)) state.searchType = 'video';
      state.view = 'search';
      state.browse = null;
      state.loading = false;
      state.token++;
      el.go.disabled = false;
      updateSourceBadge();
      renderTabs();
      renderChips();
      updateSearchPresentation();
      clearSearchResults('تأكيد 18+ مطلوب قبل تحميل نتائج ' + (SITE_LABEL_AR[state.site] || 'المصدر') + '.');
      requestAdultConfirmation(run && state.query.length >= 2 ? 'search' : '', run ? state.query : '');
      return;
    }
    const leavingAdult = isAdultSource(state.site) && !isAdultSource(nextSite);
    if (leavingAdult) {
      state.loading = false;
      state.token++;
      state.query = '';
      el.input.value = '';
      el.clear.hidden = true;
      el.go.disabled = false;
      run = false; /* لا ترسل عبارة بحث للبالغين إلى منصة أخرى */
      clearSearchResults('ابحث عن فيديو لتبدأ');
    }
    const previousSource = state.site;
    state.site = nextSite;
    if (state.site === 'youtube' && previousSource !== 'youtube') state.searchType = 'all';
    else if (state.site !== 'youtube' && ['channel', 'playlist'].includes(state.searchType)) state.searchType = 'video';
    state.view = 'search';
    state.browse = null;
    updateSourceBadge();
    renderTabs();
    renderChips();
    updateNote();
    updateSearchPresentation();
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    if (run && state.query) runSearch(state.query);
  }

  function setSearchType(type, run) {
    state.searchType = ['all', 'video', 'channel', 'playlist'].includes(type) ? type : 'all';
    state.view = 'search';
    state.browse = null;
    renderTabs();
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    if (run && state.query.length >= 2) runSearch(state.query);
    else {
      el.results.innerHTML = '';
      el.empty.hidden = false;
      el.emptyText.textContent = 'اكتب عبارة للبحث عن ' + (TYPE_LABEL_AR[state.searchType] || 'محتوى يوتيوب');
      status('');
    }
  }

  function setTmdbType(type, run) {
    state.tmdbType = ['multi', 'movie', 'tv'].includes(type) ? type : 'multi';
    state.view = 'search';
    state.browse = null;
    state.token++;
    state.loading = false;
    el.go.disabled = false;
    renderTabs();
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    if (run && state.query.length >= 2) { runSearch(state.query); return; }
    state.items = [];
    state.viewItems = [];
    el.results.innerHTML = '';
    el.results.setAttribute('aria-busy', 'false');
    el.empty.hidden = false;
    el.emptyText.textContent = 'اكتب عبارة للبحث عن ' + (TYPE_LABEL_AR[state.tmdbType] || 'فيلم أو مسلسل');
    status('');
  }

  async function showFavorites() {
    const token = ++state.token;
    state.view = 'favorites';
    state.browse = null;
    state.loading = true;
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    renderTabs();
    el.empty.hidden = true;
    skeleton(6);
    status('جارٍ تحميل مفضّلتك…');
    try {
      if (!Favorites || typeof Favorites.list !== 'function') throw new Error('خدمة المفضّلة غير متاحة');
      const saved = await Favorites.list({ force: true });
      if (token !== state.token) return;
      state.favoriteKeys = new Set(saved.map(favoriteKey).filter(Boolean));
      state.favoriteError = null;
      const hiddenAdultFavorites = !state.adultConfirmed && saved.some(isAdultItem);
      state.items = saved.filter(item => state.adultConfirmed || !isAdultItem(item))
        .map(item => normalize(item, item.site)).filter(Boolean);
      state.viewItems = state.items;
      if (state.items.length) {
        render(state.items);
        status(state.items.length + ' فيديو في مفضّلتك الشخصية');
      } else {
        el.results.innerHTML = '';
        el.results.setAttribute('aria-busy', 'false');
        el.empty.hidden = false;
        el.emptyText.textContent = hiddenAdultFavorites
          ? 'بعض المفضّلات مخفية حتى تأكيد 18+ في تبويب مصدر بالغين.'
          : 'لم تحفظ فيديوهات بعد — اضغط القلب على فيديو لإضافته إلى مفضّلتك';
        status('');
      }
    } catch (error) {
      if (token !== state.token) return;
      state.items = [];
      state.viewItems = [];
      el.results.innerHTML = '';
      el.results.setAttribute('aria-busy', 'false');
      el.empty.hidden = false;
      el.emptyText.textContent = error && error.message ? error.message : 'تعذّر تحميل المفضّلة';
      status(error && error.message ? error.message : 'تعذّر تحميل المفضّلة', true);
    } finally {
      if (token === state.token) state.loading = false;
    }
  }

  function openBrowse(type, rawUrl, title, profile) {
    type = type === 'playlist' ? 'playlist' : 'channel';
    let url = '';
    if (type === 'channel') url = safeYouTubeProfile(rawUrl);
    else {
      const id = U.parseYouTubePlaylist(rawUrl) || String(rawUrl || '').trim();
      if (/^[A-Za-z0-9_-]{2,64}$/.test(id)) url = 'https://www.youtube.com/playlist?list=' + id;
      else if (U.parseYouTubePlaylist(rawUrl)) url = 'https://www.youtube.com/playlist?list=' + U.parseYouTubePlaylist(rawUrl);
    }
    if (!url) { U.toast('رابط القناة أو القائمة غير صالح', 'error'); return; }
    state.browse = { type, url, title: String(title || (type === 'channel' ? 'قناة يوتيوب' : 'قائمة تشغيل')).trim(),
      profile: profile || null, offset: 0, nextOffset: 0, hasMore: true, items: [], loading: false };
    state.viewItems = [];
    el.browseTitle.textContent = state.browse.title;
    el.browseMeta.textContent = type === 'channel' ? 'فيديوهات القناة' : 'فيديوهات قائمة التشغيل';
    const channelId = type === 'channel' && profile ? String(profile.channelId || '').trim() : '';
    const followers = type === 'channel' && profile && profile.type === 'channel' && Number(profile.count) > 0
      ? (U.fmtCount ? U.fmtCount(profile.count) : String(profile.count)) : '';
    const info = [channelId ? 'المعرّف · ' + channelId : '', followers ? 'المتابعون · ' + followers : '']
      .filter(Boolean).join(' — ');
    if (el.browseInfo) el.browseInfo.textContent = info;
    if (el.browseExternal) {
      el.browseExternal.href = url;
      el.browseExternal.hidden = false;
      el.browseExternal.textContent = type === 'channel' ? 'فتح القناة' : 'فتح القائمة';
    }
    el.browseBar.hidden = false;
    el.browseMore.hidden = true;
    loadBrowsePage(false);
  }

  async function loadBrowsePage(append) {
    const browse = state.browse;
    if (!browse || browse.loading || (!browse.hasMore && append)) return;
    const token = ++state.token;
    browse.loading = true;
    const offset = append ? browse.nextOffset : 0;
    if (append) el.browseLoadMore.disabled = true;
    else {
      el.empty.hidden = true;
      skeleton(6);
      status('جارٍ تحميل فيديوهات ' + (browse.type === 'channel' ? 'القناة' : 'القائمة') + '…');
    }
    try {
      const result = await fromServer(browse.title, LIMIT, 'youtube', 'video', { type: browse.type, url: browse.url, offset });
      if (token !== state.token || state.browse !== browse) return;
      if (!result) throw new Error(state.reason || 'التصفّح يحتاج سيرفر Java مع yt-dlp');
      state.server = true;
      const found = result.items.map(item => normalize(item, 'youtube')).filter(item => item && item.type === 'video');
      const combined = append ? browse.items.concat(found) : found;
      const seen = new Set();
      browse.items = combined.filter(item => {
        const key = item.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      browse.nextOffset = Number(result.nextOffset) || offset + found.length;
      browse.hasMore = !!result.hasMore;
      state.viewItems = browse.items;
      render(browse.items);
      el.browseMore.hidden = !browse.hasMore;
      if (!browse.items.length) {
        el.empty.hidden = false;
        el.emptyText.textContent = 'لا توجد فيديوهات متاحة هنا — قد تكون القناة أو القائمة خاصة أو فارغة';
        status('');
      } else {
        status(browse.items.length + ' فيديو — ' + (browse.type === 'channel' ? 'القناة' : 'قائمة التشغيل'));
      }
      loadFavoriteState(false).then(() => {
        if (token === state.token && state.browse === browse) render(browse.items);
      });
    } catch (error) {
      if (token !== state.token || state.browse !== browse) return;
      el.results.innerHTML = '';
      el.results.setAttribute('aria-busy', 'false');
      el.empty.hidden = false;
      el.emptyText.textContent = error && error.message ? error.message : 'تعذّر تصفّح المحتوى';
      status(error && error.message ? error.message : 'تعذّر التصفّح', true);
      el.browseMore.hidden = true;
    } finally {
      if (token === state.token) {
        browse.loading = false;
        if (append) el.browseLoadMore.disabled = false;
      }
    }
  }

  function backFromBrowse() {
    if (!state.browse) return;
    state.browse = null;
    el.browseBar.hidden = true;
    el.browseMore.hidden = true;
    renderTabs();
    if (state.view === 'favorites') {
      render(state.items);
      status(state.items.length ? state.items.length + ' فيديو في مفضّلتك الشخصية' : '');
      el.empty.hidden = state.items.length > 0;
      if (!state.items.length) el.emptyText.textContent = 'لم تحفظ فيديوهات بعد — اضغط القلب على فيديو لإضافته إلى مفضّلتك';
    } else {
      render(state.items);
      status(state.items.length ? state.items.length + ' نتيجة' : '');
      el.empty.hidden = state.items.length > 0;
    }
  }

  /* ============================== 4) التشغيل ============================== */

  function frame() {
    if (!el.frame) {
      const f = document.createElement('iframe');
      f.className = 'play-frame';
      f.title = 'مشغّل الفيديو';
      f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
      f.setAttribute('allowfullscreen', '');
      f.setAttribute('referrerpolicy', 'no-referrer');
      el.stage.appendChild(f);
      el.frame = f;
    }
    return el.frame;
  }

  function openDialog(item) {
    state.current = item;
    el.dTitle.textContent = item.title;
    el.error.hidden = true;
    el.video.hidden = true;
    el.video.removeAttribute('src');
    el.video.poster = item.thumb || '';
    if (el.frame) { el.frame.hidden = true; el.frame.removeAttribute('src'); }
    el.spinner.hidden = false;
    el.spinnerText.textContent = item.site === 'youtube'
      ? 'جارٍ تجهيز المشغّل…'
      : item.site === 'pornflip' ? 'جارٍ فتح مشغّل PornFlip…'
        : item.site === 'eporner' ? 'جارٍ تجهيز مشغّل ePorner عبر API v2…' : 'جارٍ استخراج رابط التشغيل المباشر…';
    el.room.disabled = true;
    el.queue.disabled = true;
    el.copy.disabled = true;
    el.favorite.hidden = isAdultItem(item);
    el.favorite.disabled = isAdultItem(item);
    paintFavoriteButton(el.favorite, isFavorite(item));
    el.channel.hidden = !item.channelUrl;
    el.channel.disabled = !item.channelUrl;
    el.source.href = item.url;
    el.source.hidden = true;
    el.hint.hidden = true;
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  }

  function showError(message) {
    el.spinner.hidden = true;
    el.video.hidden = true;
    if (el.frame) el.frame.hidden = true;
    el.error.hidden = false;
    el.error.textContent = message;
    el.hint.hidden = false;
    el.hint.textContent = state.server === false
      ? 'شغّل الموقع من سيرفر Java (run.bat) لتفعيل استخراج الروابط عبر yt-dlp.'
      : 'يمكنك فتح الفيديو على موقعه الأصلي من الزر بالأسفل.';
  }

  function directKey(item) { return String(item.site || '') + ':' + String(item.id || ''); }

  function ready(url, hint) {
    el.spinner.hidden = true;
    el.error.hidden = true;
    el.room.disabled = false;
    el.queue.disabled = false;
    el.copy.disabled = false;
    el.hint.hidden = false;
    el.hint.textContent = hint;
    if (state.current.site === 'pornflip' && isPornFlipEmbedUrl(url)) {
      const f = frame();
      f.src = url;
      f.hidden = false;
      try { el.video.pause(); } catch (_) { }
      el.video.removeAttribute('src');
      el.video.hidden = true;
      el.source.href = state.current.url;
      el.source.hidden = false;
      el.source.textContent = 'افتح على PornFlip';
    } else if (state.current.site === 'eporner' && safeEpornerEmbed(url, state.current.id)) {
      const f = frame();
      f.src = url;
      f.hidden = false;
      try { el.video.pause(); } catch (_) { }
      el.video.removeAttribute('src');
      el.video.hidden = true;
      el.source.href = state.current.url;
      el.source.hidden = false;
      el.source.textContent = 'افتح على ePorner';
    } else if (state.current.site === 'youtube') {
      const f = frame();
      f.src = 'https://www.youtube.com/embed/' + state.current.id + '?rel=0&autoplay=1';
      f.hidden = false;
      el.video.hidden = true;
      el.source.hidden = true;
    } else {
      el.video.hidden = false;
      el.video.src = url;
      if (el.frame) el.frame.hidden = true;
      el.source.hidden = true;
      const played = el.video.play();
      if (played && typeof played.catch === 'function') played.catch(() => { /* يمنع المتصفح التشغيل التلقائي */ });
    }
  }

  async function play(item) {
    if (!item) return;
    if (item.type === 'channel' || item.type === 'playlist') {
      openBrowse(item.type, item.url, item.title, item);
      return;
    }
    openDialog(item);
    /* يوتيوب لا يحتاج استخراجاً: مشغّله الرسمي يعمل داخل iframe */
    if (item.site === 'youtube') {
      state.direct.set(directKey(item), item.url);
      ready(item.url, 'يُشغَّل يوتيوب بمشغّله الرسمي — لا حاجة لاستخراج رابط مباشر.');
      return;
    }
    if (item.site === 'pornflip') {
      /* PornFlip يقدّم DASH؛ استخدم مشغّل الموقع المضمّن بدلاً من تمرير MPD إلى <video>. */
      const embedUrl = pornFlipEmbedUrl(item);
      if (!embedUrl) {
        showError('تعذّر التحقق من رابط PornFlip.');
        el.hint.textContent = 'يمكنك فتح الرابط الأصلي على PornFlip من الزر بالأسفل.';
        el.source.href = item.url;
        el.source.hidden = false;
        el.source.textContent = 'افتح على PornFlip';
        return;
      }
      state.direct.set(directKey(item), embedUrl);
      ready(embedUrl, 'يُشغَّل الفيديو بمشغّل PornFlip المضمّن. إذا منع المتصفح التضمين، استخدم زر «افتح على PornFlip».');
      return;
    }
    if (item.site === 'eporner') {
      const embedUrl = safeEpornerEmbed(item.embedUrl, item.id);
      if (!embedUrl) {
        showError('لم تُرجع واجهة ePorner رابط مشغّل صالحاً لهذا الفيديو.');
        el.hint.textContent = 'يمكنك فتح الرابط الأصلي على ePorner من الزر بالأسفل.';
        el.source.href = item.url;
        el.source.hidden = false;
        el.source.textContent = 'افتح على ePorner';
        return;
      }
      state.direct.set(directKey(item), embedUrl);
      ready(embedUrl, 'يُشغَّل الفيديو بمشغّل ePorner المضمّن حسب بيانات API v2. إذا منع المتصفح التضمين، استخدم زر «افتح على ePorner».');
      return;
    }
    /* تيك توك/كيك/تويتش/ديليموشن: نحاول استخراج رابط التشغيل عبر السيرفر (yt-dlp).
       إن تعذّر الاستخراج (لا سيرفر، أو المنصة غير مدعومة)، نعرض زر «افتح على موقعها الأصلي». */
    const cached = state.direct.get(directKey(item));
    if (cached) {
      ready(cached, item.site === 'dailymotion'
        ? 'الرابط المباشر مؤقّت (توقيع من ديليموشن) — صالح للتشغيل الآن فقط.'
        : 'الرابط المباشر مؤقّت — صالح للتشغيل الآن فقط.');
      return;
    }
    try {
      if (!window.WTResolve) throw new Error('خدمة الاستخراج غير متاحة في هذه النسخة');
      const media = await window.WTResolve(item.url);
      const src = media && media.parsed && media.parsed.src;
      if (!src) throw new Error('لم يرجع السيرفر رابط تشغيل');
      state.direct.set(directKey(item), src);
      ready(src, item.site === 'dailymotion'
        ? 'الرابط المباشر مؤقّت (توقيع من ديليموشن) — صالح للتشغيل الآن فقط.'
        : 'الرابط المباشر مؤقّت — صالح للتشغيل الآن فقط.');
    } catch (error) {
      showError(item.site === 'youtube'
        ? 'تعذّر تجهيز مشغّل يوتيوب.'
        : 'تعذّر استخراج رابط التشغيل — يمكنك فتح الفيديو على موقعها الأصلي من الزر بالأسفل.');
      el.source.href = item.url;
      el.source.hidden = false;
      el.source.textContent = 'افتح على ' + {
        dailymotion: 'ديليموشن', pornflip: 'PornFlip'
      }[item.site] || 'الموقع الأصلي';
    }
  }

  /* ============================== 5) الغرفة وقائمة الانتظار ============================== */

  function playableUrl() {
    const item = state.current;
    if (!item) return '';
    return state.direct.get(directKey(item)) || (item.site === 'youtube' ? item.url : '');
  }

  async function copyLink() {
    const src = playableUrl();
    if (!src) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(src);
      else throw new Error('no-clipboard');
      U.toast('نُسخ الرابط', 'success', 2000);
    } catch (e) {
      const box = document.createElement('textarea');
      box.value = src;
      box.setAttribute('readonly', '');
      box.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(box);
      box.select();
      try { document.execCommand('copy'); U.toast('نُسخ الرابط', 'success', 2000); }
      catch (err) { U.toast('تعذّر النسخ — انسخ الرابط يدوياً', 'error', 2400); }
      box.remove();
    }
  }

  function account() {
    const user = Auth && Auth.accountUser ? Auth.accountUser() : null;
    const session = Auth && Auth.getSession ? Auth.getSession() : null;
    if (!user || !session || !session.access_token || user.guest) return null;
    if (session.expires_at && session.expires_at <= Date.now()) return null;
    return user;
  }

  async function createRoom() {
    const src = playableUrl();
    const item = state.current;
    if (!item || !src) return;
    const user = account();
    if (!user) {
      location.replace('auth.html?next=' + encodeURIComponent(location.pathname + location.search || 'search.html'));
      return;
    }
    el.room.disabled = true;
    const label = el.room.innerHTML;
    el.room.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> جارٍ إنشاء الغرفة…';
    try {
      const room = await Rooms.create({ title: item.title.slice(0, 40), videoUrl: src, hostName: user.name || user.email || '' });
      location.href = Rooms.href(room);
    } catch (error) {
      el.room.disabled = false;
      el.room.innerHTML = label;
      U.toast(error && error.message ? error.message : 'تعذّر إنشاء الغرفة', 'error', 2600);
    }
  }

  /** اختيار غرفة لإضافة الفيديو إلى قائمة انتظارها */
  async function openPicker() {
    const src = playableUrl();
    if (!src) return;
    el.pickerList.innerHTML = '<p class="picker-empty">جارٍ تحميل الغرف…</p>';
    el.pickerEmpty.hidden = true;
    if (typeof el.picker.showModal === 'function') el.picker.showModal();
    else el.picker.setAttribute('open', '');
    let rooms = [];
    try {
      const result = Rooms && Rooms.list ? await Rooms.list() : null;
      rooms = (result && Array.isArray(result.rooms) ? result.rooms : []);
    } catch (e) { rooms = []; }
    if (!rooms.length) {
      el.pickerList.innerHTML = '';
      el.pickerEmpty.hidden = false;
      return;
    }
    el.pickerList.innerHTML = rooms.slice(0, 30).map(room => {
      const mode = room.mode === 'local' ? 'محلية' : room.mode === 'java' ? 'سيرفر Java' : 'سحابية';
      const count = Number(room.queueCount) || 0;
      return '<button class="picker-room" type="button" role="listitem" data-room="' + U.esc(room.id) + '">' +
        '<span class="picker-room__body">' +
          '<span class="picker-room__title">' + U.esc(room.title || room.id) + '</span>' +
          '<span class="picker-room__meta">' + U.esc(mode) + ' · ' + count + ' في الانتظار</span>' +
        '</span>' +
        '<span class="picker-room__badge">أضف</span>' +
      '</button>';
    }).join('');
  }

  function addToRoom(roomId) {
    const src = playableUrl();
    const item = state.current;
    if (!item || !src) return;
    try {
      sessionStorage.setItem('wt:' + PENDING + roomId, JSON.stringify([{ url: src, title: item.title }]));
    } catch (e) { /* التخزين محجوب */ }
    const room = { id: roomId, mode: window.WTRooms && window.WTRooms.localMode && window.WTRooms.localMode() ? 'local' : '' };
    location.href = (Rooms && Rooms.href) ? Rooms.href(room) : 'room.html?id=' + encodeURIComponent(roomId);
  }

  /* ============================== 6) الأحداث ============================== */

  el.form.addEventListener('submit', event => { event.preventDefault(); runSearch(el.input.value); });

  el.input.addEventListener('input', () => { el.clear.hidden = !el.input.value; });

  let typeTimer;
  el.input.addEventListener('keydown', () => {
    clearTimeout(typeTimer);
    typeTimer = setTimeout(() => {
      const value = el.input.value.trim();
      if (value.length >= 3 && value !== state.query) runSearch(value);
    }, 700);
  });

  el.clear.addEventListener('click', () => {
    el.input.value = '';
    el.clear.hidden = true;
    el.input.focus();
  });

  if (el.adultGateAccept) el.adultGateAccept.addEventListener('click', acceptAdultConfirmation);
  if (el.adultGateCancel) el.adultGateCancel.addEventListener('click', cancelAdultConfirmation);
  if (el.epornerConsentOpen) el.epornerConsentOpen.addEventListener('click', () => requestAdultConfirmation('', ''));
  if (el.adultGate) el.adultGate.addEventListener('cancel', event => {
    event.preventDefault();
    cancelAdultConfirmation();
  });

  el.sources.addEventListener('click', event => {
    const tab = event.target.closest('[data-site]');
    if (!tab) return;
    const site = tab.getAttribute('data-site');
    if (site === state.site && !(isAdultSource(site) && !state.adultConfirmed)) return;
    setSite(site, state.query.length >= 2);
  });

  el.types.addEventListener('click', event => {
    const favoriteTab = event.target.closest('[data-search-view]');
    if (favoriteTab) { showFavorites(); return; }
    const tab = event.target.closest('[data-search-type]');
    if (!tab) return;
    const type = tab.getAttribute('data-search-type');
    if (type === state.searchType && state.view === 'search') return;
    setSearchType(type, state.query.length >= 2);
  });

  if (el.tmdbTypes) el.tmdbTypes.addEventListener('click', event => {
    const tab = event.target.closest('[data-tmdb-type]');
    if (!tab) return;
    const type = tab.getAttribute('data-tmdb-type');
    if (type === state.tmdbType && state.view === 'search') return;
    setTmdbType(type, state.query.length >= 2);
  });

  el.browseBack.addEventListener('click', backFromBrowse);
  el.browseLoadMore.addEventListener('click', () => {
    if (state.site === 'eporner' && !state.browse) loadMoreEporner();
    else loadBrowsePage(true);
  });
  if (el.epornerEntityClose) el.epornerEntityClose.addEventListener('click', closeEpornerEntityProfile);
  if (el.epornerEntitySearch) el.epornerEntitySearch.addEventListener('click', searchEpornerEntityProfile);
  if (el.epornerEntityDialog) el.epornerEntityDialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeEpornerEntityProfile();
  });

  el.chips.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove]');
    if (remove) {
      const term = remove.getAttribute('data-remove');
      store(RECENT_KEY, recent().filter(v => v !== term));
      renderChips();
      return;
    }
    const chip = event.target.closest('[data-term]');
    if (!chip) return;
    el.input.value = chip.getAttribute('data-term');
    el.clear.hidden = false;
    runSearch(el.input.value);
  });

  el.results.addEventListener('click', event => {
    const entityButton = event.target.closest('[data-eporner-entity]');
    if (entityButton) {
      event.preventDefault();
      event.stopPropagation();
      const item = state.viewItems[Number(entityButton.getAttribute('data-video-index'))];
      const type = entityButton.getAttribute('data-eporner-entity');
      const entities = type === 'category' ? item && item.categoryRefs : item && item.performerRefs;
      const entity = entities && entities[Number(entityButton.getAttribute('data-entity-index'))];
      if (item && item.site === 'eporner' && entity) openEpornerEntityProfile(type, entity);
      return;
    }
    const favorite = event.target.closest('[data-favorite-index]');
    if (favorite) {
      event.preventDefault();
      event.stopPropagation();
      const item = state.viewItems[Number(favorite.getAttribute('data-favorite-index'))];
      if (!item || favorite.disabled) return;
      favorite.disabled = true;
      toggleFavorite(item).catch(error => U.toast(error && error.message ? error.message : 'تعذّر حفظ المفضّلة', 'error', 3000))
        .finally(() => { favorite.disabled = false; });
      return;
    }
    const channel = event.target.closest('[data-channel-index]');
    if (channel) {
      event.preventDefault();
      event.stopPropagation();
      const item = state.viewItems[Number(channel.getAttribute('data-channel-index'))];
      if (item && item.channelUrl) openBrowse('channel', item.channelUrl, item.author || 'قناة يوتيوب', item);
      return;
    }
    const card = event.target.closest('[data-index]');
    if (!card) return;
    const item = state.viewItems[Number(card.getAttribute('data-index'))];
    if (!item || state.busyId) return;
    const busyKey = item.type + ':' + item.site + ':' + item.id;
    state.busyId = busyKey;
    card.classList.add('is-busy');
    play(item).finally(() => {
      state.busyId = null;
      card.classList.remove('is-busy');
    });
  });

  el.dClose.addEventListener('click', () => {
    try { el.video.pause(); } catch (e) { /* لا مشغل */ }
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else el.dialog.removeAttribute('open');
  });

  el.dialog.addEventListener('close', () => {
    try { el.video.pause(); } catch (e) { /* لا مشغل */ }
    if (el.frame) { el.frame.hidden = true; el.frame.removeAttribute('src'); }
  });

  el.video.addEventListener('error', () => {
    if (!el.video.hidden && el.video.src) {
      showError('تعذّر تشغيل الرابط المباشر في هذا المتصفح — قد يكون منتهي الصلاحية أو محجوباً');
    }
  });

  el.copy.addEventListener('click', copyLink);
  el.room.addEventListener('click', createRoom);
  el.queue.addEventListener('click', openPicker);
  el.favorite.addEventListener('click', async () => {
    if (!state.current || isAdultItem(state.current) || el.favorite.disabled) return;
    el.favorite.disabled = true;
    try { await toggleFavorite(state.current); }
    catch (error) { U.toast(error && error.message ? error.message : 'تعذّر حفظ المفضّلة', 'error', 3000); }
    finally {
      el.favorite.disabled = false;
      paintFavoriteButton(el.favorite, state.current && isFavorite(state.current));
    }
  });
  el.channel.addEventListener('click', () => {
    const item = state.current;
    if (!item || !item.channelUrl) return;
    try { el.video.pause(); } catch (_) { }
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else el.dialog.removeAttribute('open');
    openBrowse('channel', item.channelUrl, item.author || 'قناة يوتيوب', item);
  });

  el.pickerClose.addEventListener('click', () => {
    if (typeof el.picker.close === 'function') el.picker.close();
    else el.picker.removeAttribute('open');
  });

  el.pickerList.addEventListener('click', event => {
    const button = event.target.closest('[data-room]');
    if (!button) return;
    addToRoom(button.getAttribute('data-room'));
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && el.picker && el.picker.open) {
      event.preventDefault();
      el.pickerClose.click();
    }
  });

  /* ============================== 7) البداية ============================== */

  try { state.adultConfirmed = window.sessionStorage.getItem(ADULT_ACK_KEY) === 'yes'; }
  catch (_) { state.adultConfirmed = false; }
  renderTabs();
  renderChips();

  const params = new URLSearchParams(location.search);
  const requestedSite = params.get('site');
  if (['youtube', 'dailymotion', 'pornflip', 'eporner', 'tmdb'].includes(requestedSite)) {
    if (isAdultSource(requestedSite) && !isAdultSource(state.site)) state.previousSite = state.site;
    state.site = requestedSite;
  }
  if (state.site === 'tmdb' && ['multi', 'movie', 'tv'].includes(params.get('type'))) state.tmdbType = params.get('type');
  else if (['all', 'video', 'channel', 'playlist'].includes(params.get('type'))) state.searchType = params.get('type');
  else if (state.site === 'youtube') state.searchType = 'all';
  if (state.site !== 'youtube' && ['channel', 'playlist'].includes(state.searchType)) state.searchType = 'video';
  updateSourceBadge();
  renderTabs();
  renderChips();
  updateSearchPresentation();
  const initial = params.get('q');
  if (initial) {
    el.input.value = initial;
    el.clear.hidden = false;
    runSearch(initial);
  } else if (state.site === 'eporner' && !state.adultConfirmed) {
    if (el.epornerConsent) el.epornerConsent.hidden = false;
    el.empty.hidden = false;
    el.emptyText.textContent = 'أكّد 18+ أولًا لفتح البحث والدليلين. لن يُرسل أي طلب قبل موافقتك.';
  } else if (isAdultSource(state.site) && !state.adultConfirmed) {
    requestAdultConfirmation('', '');
  } else if (state.site === 'eporner') {
    el.empty.hidden = false;
    el.emptyText.textContent = 'ابحث عن فيديو، أو اختر فئة أو مؤدّيًا من الدليل.';
  } else if (state.site === 'tmdb') {
    el.empty.hidden = false;
    el.emptyText.textContent = 'ابحث عن فيلم أو مسلسل لتبدأ.';
  }
})();
