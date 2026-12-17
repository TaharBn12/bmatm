/* =========================================================
   WatchTogether — مشغّل موحّد (player.js)
   يدعم: YouTube • ملفات MP4/WebM • بث HLS (.m3u8) • روابط مضمَّنة (iframe)
   واجهة واحدة لكل الأنواع حتى تعمل المزامنة بنفس الطريقة.
   ========================================================= */
(function (global) {
  'use strict';

  const U = global.WTUtil;
  let ytApiPromise = null;

  function loadYouTubeApi() {
    if (global.YT && global.YT.Player) return Promise.resolve(global.YT);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      const prev = global.onYouTubeIframeAPIReady;
      const s = document.createElement('script');
      let timer;
      const finish = (err) => {
        clearTimeout(timer);
        if (global.onYouTubeIframeAPIReady === ready) global.onYouTubeIframeAPIReady = prev;
        s.onerror = null;
        if (err) { s.remove(); reject(err); }
        else resolve(global.YT);
      };
      const ready = () => {
        try { prev && prev(); } catch (e) { }
        if (global.YT && global.YT.Player) finish();
      };
      global.onYouTubeIframeAPIReady = ready;
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => finish(new Error('تعذّر تحميل مشغّل يوتيوب (تحقق من الاتصال)'));
      timer = setTimeout(() => {
        finish(global.YT && global.YT.Player ? null : new Error('انتهت مهلة تحميل يوتيوب — أعد المحاولة'));
      }, 12000);
      document.head.appendChild(s);
    }).catch((err) => {
      ytApiPromise = null;       /* الفشل المؤقت لا يمنع المحاولة التالية */
      throw err;
    });
    return ytApiPromise;
  }

  const S = { IDLE: 0, LOADING: 1, READY: 2, ERROR: 3 };
  const YOUTUBE_QUALITY_LEVELS = new Set([
    'default', 'tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160', 'hd2880', 'hd4320', 'highres'
  ]);

  /** @param {object} opts { onReady, onStateChange, onTime, onEvent(type) } */
  function UnifiedPlayer(container, opts) {
    this.el = container;
    this.opts = opts || {};
    this.kind = null;
    this.target = null;
    this.state = S.IDLE;
    this._yt = null;
    this._video = null;
    this._hls = null;
    this._iframe = null;
    this._muted = false;
    this._loadVersion = 0;
    this._pendingLoad = null;
    this._cancelLoad = null;
    this._nativeFullscreenVideo = null;
    this._nativeFullscreenCleanup = null;
    this._nativeControlsFallbackVideo = null;
    this._nativeControlsFallbackPrevious = false;
  }

  UnifiedPlayer.prototype.isReady = function () { return this.state === S.READY; };
  UnifiedPlayer.prototype.canSync = function () {
    return this.kind === 'youtube' || this.kind === 'html5' || this.kind === 'file' || this.kind === 'hls';
  };

  UnifiedPlayer.prototype._fire = function (name, data) {
    const fn = this.opts[name];
    if (fn) { try { fn(data); } catch (e) { console.error(e); } }
  };

  UnifiedPlayer.prototype._setLoading = function (show, text, error, details) {
    /* منفصلة عن طبقة السماح بالتشغيل التلقائي التي تنشئها صفحة الغرفة. */
    let ov = this.el.querySelector('.player__overlay--loading');
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'player__overlay player__overlay--loading';
      ov.innerHTML = '<div class="player__overlay-box"><span class="spinner"></span>' +
        '<p class="player__overlay-text" role="status"></p>' +
        '<div class="player__overlay-actions">' +
          '<button type="button" class="btn btn--primary player__retry" hidden>إعادة المحاولة</button>' +
          '<a class="btn btn--ghost player__open-youtube" target="_blank" rel="noopener noreferrer" hidden>فتح على يوتيوب</a>' +
        '</div></div>';
      ov.querySelector('.player__retry').addEventListener('click', (e) => {
        e.stopPropagation();
        this._fire('onEvent', { type: 'retry', source: 'player' });
      });
      this.el.appendChild(ov);
    }
    const retry = ov.querySelector('.player__retry');
    const openYouTube = ov.querySelector('.player__open-youtube');
    const retryable = !details || details.retryable !== false;
    const youtubeUrl = details && typeof details.youtubeUrl === 'string' &&
      /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(details.youtubeUrl)
      ? details.youtubeUrl : '';
    ov.querySelector('.player__overlay-text').textContent = text || '';
    ov.querySelector('.spinner').hidden = !!error;
    retry.hidden = !error || !retryable;
    openYouTube.hidden = !error || !youtubeUrl;
    if (youtubeUrl) openYouTube.setAttribute('href', youtubeUrl);
    else openYouTube.removeAttribute('href');
    ov.classList.toggle('is-hidden', !show);
  };

  UnifiedPlayer.prototype._clear = function () {
    this._loadVersion++;
    if (this._cancelLoad) this._cancelLoad();
    this._pendingLoad = null;
    if (this._nativeFullscreenCleanup) this._nativeFullscreenCleanup();
    if (this._nativeControlsFallbackVideo) {
      try { this._nativeControlsFallbackVideo.controls = this._nativeControlsFallbackPrevious; } catch (e) { }
      this._nativeControlsFallbackVideo = null;
      this._nativeControlsFallbackPrevious = false;
    }
    const video = this._video;
    this._video = null;          /* تجاهل أحداث pause/error المتأخرة للمصدر السابق */
    try { this._hls && this._hls.destroy(); } catch (e) { }
    this._hls = null;
    try { this._yt && this._yt.destroy && this._yt.destroy(); } catch (e) { }
    this._yt = null;
    if (video) {
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) { }
    }
    this._iframe = null;
    this.el.querySelectorAll('.player__frame, .player__placeholder').forEach(n => n.remove());
    this.state = S.IDLE;
  };

  /** تحميل واحد مشترك للمصدر نفسه؛ كل محاولة لها مهلة وتجاهل لأحداث المصدر السابق. */
  UnifiedPlayer.prototype.load = function (parsed, opts) {
    opts = opts || {};
    if (!parsed) return Promise.reject(new Error('رابط غير صالح'));
    const target = parsed.kind === 'youtube' ? parsed.id : parsed.src;
    if (this.kind === parsed.kind && this.target === target) {
      if (this.state === S.READY) return Promise.resolve(this);
      if (this.state === S.LOADING && this._pendingLoad) return this._pendingLoad;
    }

    this._clear();
    this.kind = parsed.kind;
    this.target = target;
    this.state = S.LOADING;
    this._setLoading(true, 'جارٍ تحميل المشغّل…');
    const version = this._loadVersion;
    const current = () => version === this._loadVersion;

    this._pendingLoad = new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const cleanup = () => { clearTimeout(timer); this._cancelLoad = null; };
      this._cancelLoad = () => {
        if (settled) return;
        settled = true;
        cleanup();
        const err = new Error('تم تغيير مصدر الفيديو');
        err.code = 'load-cancelled';
        reject(err);
      };
      const ready = () => {
        if (!current() || settled) return;
        settled = true;
        cleanup();
        this.state = S.READY;
        this._setLoading(false);
        this._fire('onReady', { kind: this.kind });
        resolve(this);
      };
      const fail = (err) => {
        if (!current() || this.state === S.ERROR) return;
        this.state = S.ERROR;
        this._setLoading(true, err.message || 'تعذّر تحميل الفيديو', true, err);
        this._fire('onEvent', { type: 'error', source: 'player', message: err.message });
        if (!settled) { settled = true; cleanup(); reject(err); }
      };
      timer = setTimeout(() => fail(new Error('انتهت مهلة تحميل الفيديو — تحقق من الرابط أو أعد المحاولة')), opts.timeoutMs || 15000);
      const load = { current, ready, fail };
      try {
        if (parsed.kind === 'youtube') this._loadYouTube(parsed, opts, load);
        else if (parsed.kind === 'file') this._buildVideo(parsed.src, opts, load);
        else if (parsed.kind === 'hls') this._loadHls(parsed, opts, load);
        else this._loadEmbed(parsed, load);
      } catch (err) { fail(err); }
    });
    return this._pendingLoad;
  };

  /* ---------- YouTube ---------- */
  UnifiedPlayer.prototype._loadYouTube = function (parsed, opts, load) {
    loadYouTubeApi().then((YT) => {
      if (!load.current() || this.state !== S.LOADING) return;
      const holder = document.createElement('div');
      holder.className = 'player__frame';
      this.el.appendChild(holder);
      this._yt = new YT.Player(holder, {
        videoId: parsed.id,
        /* واجهة يوتيوب مخفية؛ أدوات التشغيل والتنقّل كلها تابعة للموقع. */
        playerVars: {
          autoplay: opts.autoplay ? 1 : 0,
          controls: opts.controls === false ? 0 : 1,
          disablekb: 1,          /* لا اختصارات لوحة مفاتيح من يوتيوب */
          fs: opts.controls === false ? 0 : 1, /* إخفاء زر يوتيوب في الغرفة؛ تبقى واجهات الصفحات الأخرى كما هي */
          rel: 0,                /* الحدّ المتاح: توصيات من القناة نفسها فقط؛ شاشة النهاية تُغطّى محلياً */
          modestbranding: 1,     /* خيار قديم/مهمّش؛ لا نعتمد عليه لإزالة العلامة المائية */
          playsinline: 1,
          iv_load_policy: 3,     /* لا طبقات إعلانية/تفاعلية فوق الفيديو */
          cc_load_policy: 0,
          origin: location.origin, enablejsapi: 1
        },
        events: {
          onReady: () => {
            if (!load.current()) return;
            const iframe = this._yt && this._yt.getIframe && this._yt.getIframe();
            if (iframe) {
              this._iframe = iframe;
              iframe.allowFullscreen = true;
              if (iframe.setAttribute) {
                iframe.setAttribute('allowfullscreen', 'true');
                iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
              }
            }
            this.setMuted(this._muted);
            load.ready();
          },
          onStateChange: (e) => {
            if (!load.current() || !this.isReady()) return;
            const map = { '-1': 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };
            this._fire('onEvent', { type: map[e.data] || 'unknown', source: 'player' });
            if (e.data === 1) this._fire('onStateChange', { playing: true });
            if (e.data === 2) this._fire('onStateChange', { playing: false });
            if (e.data === 0) this._fire('onStateChange', { playing: false, ended: true });
          },
          onAutoplayBlocked: () => {
            if (load.current()) this._fire('onEvent', { type: 'autoplay-blocked', source: 'player' });
          },
          onError: (e) => {
            const code = Number(e && e.data);
            const blocked = code === 101 || code === 150;
            const unavailable = code === 100;
            const message = blocked
              ? 'يوتيوب يمنع تضمين هذا الفيديو في مواقع أخرى (رمز ' + code + '). افتحه على يوتيوب أو اختر فيديو يسمح مالكه بالتضمين.'
              : unavailable
                ? 'فيديو يوتيوب غير متاح أو خاص أو محذوف (رمز 100).'
                : code === 2
                  ? 'معرّف فيديو يوتيوب غير صالح (رمز 2).'
                  : 'تعذّر تشغيل فيديو يوتيوب (رمز ' + (Number.isFinite(code) ? code : 'غير معروف') + '). تحقق من الاتصال ثم أعد المحاولة.';
            const error = new Error(message);
            error.code = 'youtube-' + (Number.isFinite(code) ? code : 'unknown');
            error.youtubeCode = Number.isFinite(code) ? code : null;
            error.youtubeUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(parsed.id);
            error.retryable = !(blocked || unavailable || code === 2);
            load.fail(error);
          }
        }
      });
    }).catch(load.fail);
  };

  /* ---------- HTML5 (MP4/WebM) ---------- */
  UnifiedPlayer.prototype._makeVideoEl = function (opts) {
    const wrap = document.createElement('div');
    wrap.className = 'player__frame';
    const v = document.createElement('video');
    v.className = 'player__video';
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    /* Keep iPhone playback inline and expose Safari's native control surface there too. */
    v.setAttribute('webkit-playsinline', '');
    v.controls = opts.controls !== false;
    if (v.controls) v.setAttribute('controls', '');
    else v.removeAttribute('controls');
    v.muted = this._muted;
    /* تشغيل ملف بعيد لا يحتاج CORS. فرض crossOrigin=anonymous كان يمنع
       ملفات MP4 صالحة؛ CORS مطلوب فقط لطلبات HLS عبر hls.js. */
    wrap.appendChild(v);
    this.el.appendChild(wrap);
    this._video = v;
    this._wireVideo(v);
    return v;
  };

  UnifiedPlayer.prototype._watchVideo = function (video, load) {
    video.addEventListener('loadedmetadata', load.ready, { once: true });
    video.addEventListener('error', () => load.fail(new Error('تعذّر تحميل ملف الفيديو — تحقق من الرابط وصيغة الفيديو')), { once: true });
  };

  UnifiedPlayer.prototype._buildVideo = function (src, opts, load) {
    const v = this._makeVideoEl(opts);
    this._watchVideo(v, load);       /* اربط الأحداث قبل src/load حتى للملفات المخزنة */
    v.src = src;
    v.load();
  };

  /* ---------- HLS ---------- */
  UnifiedPlayer.prototype._loadHls = function (parsed, opts, load) {
    const video = this._makeVideoEl(opts);
    this._watchVideo(video, load);
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = parsed.src;         /* Safari: مشغّل أصلي، عنصر فيديو واحد فقط */
      video.load();
      return;
    }
    const Hls = global.Hls;
    if (!Hls || !Hls.isSupported || !Hls.isSupported()) {
      load.fail(new Error('متصفحك لا يدعم بث HLS — جرّب متصفحاً حديثاً'));
      return;
    }
    const hls = new Hls({ lowLatencyMode: true, backBufferLength: 60 });
    this._hls = hls;
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (data && data.fatal) load.fail(new Error('تعذّر تحميل البث — تحقق من الرابط وسماح الخادم بـ CORS (' + (data.details || data.type) + ')'));
    });
    hls.attachMedia(video);
    hls.loadSource(parsed.src);
  };

  UnifiedPlayer.prototype._wireVideo = function (v) {
    const fire = (name, data) => { if (this._video === v) this._fire(name, data); };
    v.addEventListener('play', () => fire('onStateChange', { playing: true }));
    v.addEventListener('playing', () => fire('onEvent', { type: 'playing', source: 'player' }));
    v.addEventListener('pause', () => { if (!v.ended) fire('onStateChange', { playing: false }); });
    v.addEventListener('ended', () => fire('onStateChange', { playing: false, ended: true }));
    v.addEventListener('waiting', () => fire('onEvent', { type: 'buffering', source: 'player' }));
    v.addEventListener('stalled', () => fire('onEvent', { type: 'stalled', source: 'player' }));
    v.addEventListener('seeked', () => fire('onEvent', { type: 'seeked', source: 'player' }));
    v.addEventListener('timeupdate', () => fire('onTime', { t: v.currentTime }));
  };

  /* ---------- iframe ---------- */
  UnifiedPlayer.prototype._loadEmbed = function (parsed, load) {
    const wrap = document.createElement('div');
    wrap.className = 'player__frame';
    const f = document.createElement('iframe');
    f.className = 'player__iframe';
    f.title = 'مشغّل الفيديو المضمّن';
    f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.addEventListener('load', load.ready, { once: true });
    f.addEventListener('error', () => load.fail(new Error('تعذّر تحميل المشغّل المضمّن — قد يمنع الموقع التضمين')), { once: true });
    f.src = parsed.src;
    wrap.appendChild(f);
    this.el.appendChild(wrap);
    this._iframe = f;
  };

  /*
   * Use the video element's native fullscreen path on iPhone/iPad. Prefer
   * WebKit's dedicated video-player entry point when present: on iOS this opens
   * the system media player, while requestFullscreen may only fullscreen the
   * inline element. Keep the standard API as a fallback for newer WebKit shells
   * where the dedicated entry point is absent. Restore room controls on exit.
   */
  UnifiedPlayer.prototype.enterNativeFullscreen = function () {
    const video = this._video;
    if (video) {
      const method = typeof video.webkitEnterFullscreen === 'function' ? 'webkitEnterFullscreen'
        : typeof video.requestFullscreen === 'function' ? 'requestFullscreen'
          : typeof video.webkitRequestFullscreen === 'function' ? 'webkitRequestFullscreen' : '';
      if (method) {
        const self = this;
        const previousControls = video.controls;
        return new Promise((resolve) => {
          let settled = false;
          let entered = false;
          let timer = null;
          const isFullscreen = () => {
            try {
              return document.fullscreenElement === video || document.webkitFullscreenElement === video ||
                video.webkitDisplayingFullscreen === true;
            } catch (e) { return video.webkitDisplayingFullscreen === true; }
          };
          const restore = () => {
            if (timer !== null) clearTimeout(timer);
            timer = null;
            video.removeEventListener('webkitbeginfullscreen', onBegin);
            video.removeEventListener('webkitendfullscreen', onEnd);
            if (document.removeEventListener) {
              document.removeEventListener('fullscreenchange', onFullscreenChange);
              document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
            }
            video.controls = previousControls;
            if (self._nativeFullscreenVideo === video) self._nativeFullscreenVideo = null;
            if (self._nativeFullscreenCleanup === restore) self._nativeFullscreenCleanup = null;
          };
          const finish = (active) => {
            if (settled) return;
            settled = true;
            if (active) {
              entered = true;
              if (timer !== null) clearTimeout(timer);
              timer = null;
              video.removeEventListener('webkitbeginfullscreen', onBegin);
            } else restore();
            resolve(!!active);
          };
          const onBegin = () => finish(true);
          const onEnd = () => {
            if (entered) restore();
            else finish(false);
          };
          const onFullscreenChange = () => {
            if (isFullscreen()) finish(true);
            else if (entered) restore();
          };

          /* iOS can omit its native playback UI when inline controls are hidden. */
          video.controls = true;
          self._nativeFullscreenVideo = video;
          self._nativeFullscreenCleanup = restore;
          video.addEventListener('webkitbeginfullscreen', onBegin);
          video.addEventListener('webkitendfullscreen', onEnd);
          document.addEventListener('fullscreenchange', onFullscreenChange);
          document.addEventListener('webkitfullscreenchange', onFullscreenChange);
          try {
            const result = video[method]();
            if (result && typeof result.then === 'function') result.then(() => finish(true), () => finish(false));
            else if (isFullscreen()) finish(true);
            if (!settled) {
              /* Some iOS browsers dispatch beginfullscreen after the tap stack. */
              timer = setTimeout(() => finish(isFullscreen()), 2500);
            }
          } catch (error) {
            finish(false);
          }
        });
      }
    }

    let target = null;
    let request = null;
    if (this.kind === 'youtube') {
      target = this._yt && this._yt.getIframe ? this._yt.getIframe() : this._iframe;
      request = target && (target.requestFullscreen || target.webkitRequestFullscreen);
    } else if (video) {
      target = video;
      request = target.requestFullscreen || target.webkitRequestFullscreen;
    }
    if (!target || typeof request !== 'function') return null;
    try {
      const result = request.call(target);
      return result && typeof result.then === 'function'
        ? result.then(() => true, () => false)
        : Promise.resolve(true);
    } catch (error) {
      return Promise.resolve(false);
    }
  };

  UnifiedPlayer.prototype.showNativeControls = function () {
    const video = this._video;
    if (!video) return false;
    if (this._nativeControlsFallbackVideo !== video) {
      this._nativeControlsFallbackVideo = video;
      this._nativeControlsFallbackPrevious = video.controls;
    }
    video.controls = true;
    return true;
  };

  /* ---------- واجهة التحكم الموحّدة ---------- */
  UnifiedPlayer.prototype.play = function () {
    try {
      if (this._yt && this._yt.playVideo) this._yt.playVideo();
      else if (this._video) {
        const video = this._video;
        /* Room state can request play from both the load-ready callback and a
           sync update. Once the browser has accepted play(), reuse that state
           instead of issuing a second request that can be cancelled by pause(). */
        if (!video.paused && !video.ended) return Promise.resolve(true);
        return Promise.resolve(video.play()).then(() => true, (err) => {
          /* A play() promise is routinely aborted when pause()/load() wins a race.
             That's a cancelled request, not a media failure, so don't show the
             browser's raw English AbortError to the user. */
          if (this._video === video && err.name !== 'AbortError') this._fire('onEvent', {
            type: err.name === 'NotAllowedError' ? 'autoplay-blocked' : 'error', source: 'player', message: err.message
          });
          return false;
        });
      }
    } catch (e) {
      if (!e || e.name !== 'AbortError') this._fire('onEvent', { type: 'error', source: 'player', message: e.message });
    }
  };
  UnifiedPlayer.prototype.pause = function () {
    try {
      if (this._yt && this._yt.pauseVideo) this._yt.pauseVideo();
      else if (this._video) this._video.pause();
    } catch (e) { }
  };
  UnifiedPlayer.prototype.seek = function (sec) {
    try {
      if (this._yt && this._yt.seekTo) this._yt.seekTo(Math.max(0, sec), true);
      else if (this._video) this._video.currentTime = Math.max(0, sec);
    } catch (e) { }
  };
  UnifiedPlayer.prototype.getCurrentTime = function () {
    try {
      if (this._yt && this._yt.getCurrentTime) return this._yt.getCurrentTime() || 0;
      if (this._video) return this._video.currentTime || 0;
    } catch (e) { }
    return 0;
  };
  UnifiedPlayer.prototype.getDuration = function () {
    try {
      if (this._yt && this._yt.getDuration) return this._yt.getDuration() || 0;
      if (this._video) return this._video.duration || 0;
    } catch (e) { }
    return 0;
  };
  UnifiedPlayer.prototype.isPlaying = function () {
    try {
      if (this._yt && this._yt.getPlayerState) return this._yt.getPlayerState() === 1;
      if (this._video) return !this._video.paused && !this._video.ended;
    } catch (e) { }
    return false;
  };
  UnifiedPlayer.prototype.setMuted = function (m) {
    this._muted = !!m;
    try {
      if (this._yt) m ? this._yt.mute() : this._yt.unMute();
      if (this._video) this._video.muted = !!m;
    } catch (e) { }
  };
  UnifiedPlayer.prototype.isMuted = function () { return this._muted; };
  UnifiedPlayer.prototype.getAvailableQualityLevels = function () {
    try {
      if (this.kind !== 'youtube' || !this._yt || typeof this._yt.getAvailableQualityLevels !== 'function') return [];
      const levels = this._yt.getAvailableQualityLevels();
      return Array.isArray(levels)
        ? Array.from(new Set(levels.filter(level => typeof level === 'string' && YOUTUBE_QUALITY_LEVELS.has(level) && level !== 'default')))
        : [];
    } catch (error) { return []; }
  };
  UnifiedPlayer.prototype.getPlaybackQuality = function () {
    try {
      if (this.kind === 'youtube' && this._yt && typeof this._yt.getPlaybackQuality === 'function')
        return String(this._yt.getPlaybackQuality() || 'default');
    } catch (error) { }
    return 'default';
  };
  UnifiedPlayer.prototype.setPlaybackQuality = function (quality) {
    const requested = String(quality || '');
    try {
      if (this.kind !== 'youtube' || !this._yt || typeof this._yt.setPlaybackQuality !== 'function' ||
          !YOUTUBE_QUALITY_LEVELS.has(requested)) return false;
      /* YouTube treats this as a suggestion and may override it for bandwidth/device constraints. */
      this._yt.setPlaybackQuality(requested);
      return true;
    } catch (error) { return false; }
  };
  UnifiedPlayer.prototype.setVolume = function (v) {
    try {
      if (this._yt && this._yt.setVolume) this._yt.setVolume(Math.round(U.clamp(v, 0, 1) * 100));
      if (this._video) this._video.volume = U.clamp(v, 0, 1);
    } catch (e) { }
  };

  UnifiedPlayer.thumbFor = function (ytId) {
    return ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null;
  };

  global.WTPlayer = { UnifiedPlayer, loadYouTubeApi, STATE: S };
})(window);
