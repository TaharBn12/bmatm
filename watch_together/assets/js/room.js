/* =========================================================
   WatchTogether — صفحة الغرفة (room.js) — الإصدار 2
   ---------------------------------------------------------
   الترتيب: مشغّل ← أدوات تحكم ← المنضمون ← الرسائل
   المزامنة:
     • كل مشارك منضمّ ومتحقق منه يستطيع التحكم بالمشاهدة
     • الخادم يتحقق من العضوية ويرقّم كل تغيير؛ الحالة المحلية ليست مرجعاً
     • الحالة تُرفع إلى قاعدة بيانات الغرفة دورياً، مع إعادة اتصال واستطلاع احتياطي
     • من ينضم لاحقاً يأخذ الوقت المحسوب من آخر حالة (يلحق بالجميع)
     • عند خروج آخر مستخدم تُرفع الحالة فوراً (Java: خادم / Supabase: beacon)
     • رقم تسلسلي rev يمنع تطبيق تحديث قديم
   ========================================================= */
(function (global) {
  'use strict';

  const U = window.WTUtil;
  const IC = window.WTIcons;
  const CFG = window.WT_CONFIG;
  const Auth = window.WTAuth;
  const Media = window.WTMedia;   /* رفع الوسائط وعرضها (قد يكون غائباً في نسخة مخفّفة) */
  const Favorites = window.WTFavorites;
  const MediaPreview = window.WTMediaPreview;
  const $ = (id) => document.getElementById(id);

  /* ============================== المعرّفات ============================== */
  const params = new URLSearchParams(location.search);
  let roomId = (params.get('id') || params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  let paramVideo = params.get('v') || '';
  let miniMode = params.get('mini') === '1';
  if (miniMode && document.body) document.body.classList.add('room-mini');
  if (!roomId) { location.replace('rooms.html'); return; }

  /* ============================== هوية العرض المحلي ==============================
   * ?local=1&demo=1 يفتح الغرفة بهوية محلية للاطلاع على الواجهة والميزات بلا حساب
   * وبلا أي اتصال بالسيرفر (الوضع المحلي أصلاً لا تتم فيه مزامنة بين الأجهزة).
   * الشرطان معاً مطلوبان: demo وحده لا يفتح شيئاً، وlocal وحده يبقى كما كان.
   * ============================================================================ */
  const demoMode = params.get('local') === '1' && params.get('demo') === '1';
  function demoSession() {
    let id = U.store.get('demoId', '');
    if (!id) { id = 'demo-' + Math.random().toString(36).slice(2, 10); U.store.set('demoId', id); }
    const name = U.cleanName(params.get('name') || '') || 'ضيف العرض';
    return {
      access_token: 'demo-local-token',
      user: { id: id, name: name, email: '', guest: false },
      expires_at: Date.now() + 6 * 3600 * 1000
    };
  }

  let createInfo = null;
  try { createInfo = JSON.parse(sessionStorage.getItem('wt:create:' + roomId) || 'null'); } catch (e) { createInfo = null; }

  /* هوية تبويب ثابتة عند إعادة التحميل، ومفتاح تحكم خاص لا يوضع في رابط الدعوة. */
  let roomIdentityStorageKey = 'wt:identity:' + roomId;
  let storedOwnerToken = U.store.get('owner:' + roomId, '') || '';
  let ownerToken = (createInfo && createInfo.ownerToken) || storedOwnerToken || '';
  if (ownerToken && !storedOwnerToken) U.store.set('owner:' + roomId, ownerToken);
  let roomIdentity = null;
  try { roomIdentity = JSON.parse(sessionStorage.getItem(roomIdentityStorageKey) || 'null'); } catch (e) { roomIdentity = null; }
  let clientId = (roomIdentity && roomIdentity.clientId) || U.uid('c');
  let memberToken = ownerToken || (roomIdentity && roomIdentity.memberToken) || '';
  if (!memberToken) {
    try { memberToken = U.randomToken(32); }
    catch (e) { location.replace('rooms.html?secure=required'); return; }
  }
  try { sessionStorage.setItem(roomIdentityStorageKey, JSON.stringify({ clientId, memberToken })); } catch (e) { }

  /* ============================== الجلسة ============================== */
  let roomAccessToken = '';
  const session = {
    clientId,
    memberToken,
    ownerToken,
    role: 'viewer',
    isOwner: false,
    queue: [],
    roles: {},
    name: '',
    userId: null,
    isGuest: false,
    controlMode: 'everyone',
    ready: false,
    transport: null,
    mode: '—',
    clockOffset: 0,          /* فرق ساعة الخادم عن ساعتي (مللي ثانية) */
    applyingRemote: false,
    autoplayBlocked: false,
    localMiniPlayback: false,
    lastSyncAt: 0,
    lastPersistAt: 0,
    lastAppliedRev: -1,
    lastAppliedAt: 0,        /* متى وصلت آخر حالة (لحساب الالتحاق) */
    lastRemoteAt: 0,         /* متى وصل آخر تحديث من «شخص آخر» (لاختيار من يرفع الحالة) */
    revClock: 0,             /* ساعة منطقية: أكبر رقم تسلسلي رآه هذا العميل */
    lastApplied: { rev: -1, by: '' },   /* آخر حالة طُبّقت {rev, updatedBy} */
    lastStateT: 0,
    controllerName: '—',
    members: {},
    recentSent: {},
    lastChatSend: 0,
    lastTypingSent: 0,
    isTyping: false,
    typingNames: Object.create(null),
    unread: 0,
    chatOpen: false,
    chatDocked: false,
    chatPreferences: null,
    leaving: false,
    replyTo: null,        /* الرسالة المُختارة للرد عليها {cid, name, text, row} */
    editing: null,        /* الرسالة قيد التعديل {cid, orig, row} */
    msgMenu: null,        /* قائمة خيارات الرسالة (تُنشأ عند أول استعمال) */
    videoParsed: null,
    videoTitle: '',
    pendingDrift: 0,
    lastError: null,       /* آخر خطأ اتصال (مترجم) */
    lastReport: null,      /* آخر تقرير تشخيص */
    attachments: [],       /* مرفقات جاهزة/قيد الرفع: {id, file, kind, status, progress, media} */
    mediaSending: false    /* جارٍ انتظار اكتمال الرفع قبل الإرسال */
  };

  let favoriteVideoVersion = 0;
  let youtubeSearchVersion = 0;
  let youtubeSearchItems = [];
  let previewInputVersion = 0;
  let previewInputTimer = null;
  let previewInputTouched = false;
  let previewInputUrl = '';
  let previewInputMeta = null;
  const queueMetadata = new Map();
  const queueMetadataPending = new Set();
  let queuePreviewObserver = null;
  let chatPreferencesKey = 'room-chat-layout:' + roomId;
  function readChatPreferences() {
    const raw = U.store.get(chatPreferencesKey, {}) || {};
    const number = (key, min, max, fallback) => {
      const n = Number(raw[key]);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    const position = (key) => {
      const n = raw[key] === null || raw[key] === undefined ? NaN : Number(raw[key]);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const bubbleLeft = position('bubbleLeft'), bubbleTop = position('bubbleTop');
    const panelLeft = position('panelLeft'), panelTop = position('panelTop');
    return {
      bubbleSize: number('bubbleSize', 48, 96, 64),
      bubbleLeft: bubbleLeft !== null && bubbleTop !== null ? bubbleLeft : null,
      bubbleTop: bubbleLeft !== null && bubbleTop !== null ? bubbleTop : null,
      panelWidth: number('panelWidth', 280, 560, 400),
      panelHeight: number('panelHeight', 240, 760, 620),
      panelLeft: panelLeft !== null && panelTop !== null ? panelLeft : null,
      panelTop: panelLeft !== null && panelTop !== null ? panelTop : null
    };
  }
  function saveChatPreferences() {
    if (session.chatPreferences) U.store.set(chatPreferencesKey, session.chatPreferences);
  }
  session.chatPreferences = readChatPreferences();

  /** حالة الغرفة المتزامنة */
  let st = {
    url: '',
    kind: '',
    playing: false,
    pos: 0,
    t: 0,              /* وقت الخادم عند آخر تحديث */
    rev: 0,
    updatedBy: '',
    updatedByName: ''
  };
  let mediaBuffering = false;
  let nativeIOSPlayer = false;
  let iosCustomSeek = false;
  const iosSeekRevealVideos = new WeakSet();
  let lastSyncSeekAt = 0;
  let syncRateResetTimer = null;
  let remoteApplyEpoch = 0;

  /* ============================== العناصر ============================== */
  const el = {
    authStatus: $('authStatus'), room: $('room'), roomSub: $('roomSub'),
    codeText: $('roomCodeText'), copyCodeBtn: $('copyCodeBtn'),
    statusBadge: $('statusBadge'), statusText: $('statusText'),
    copyLinkBtn: $('copyLinkBtn'), shareBtn: $('shareBtn'), qrBtn: $('qrBtn'), leaveBtn: $('leaveBtn'),
    drawer: $('roomDrawer'), drawerScrim: $('drawerScrim'), drawerOpenBtn: $('drawerOpenBtn'), drawerCloseBtn: $('drawerCloseBtn'),
    membersCount: $('membersCount'), organizerList: $('organizerList'), organizerCount: $('organizerCount'), organizerEmpty: $('organizerEmpty'),
    roomMain: $('roomMain'), mediaShell: $('mediaShell'),
    stage: $('stage'), player: $('player'), placeholder: $('playerPlaceholder'), ctrlbar: $('ctrlbar'),
    videoFullscreen: $('videoFullscreenBtn'), playPause: $('playPauseBtn'), clickLayer: $('clickLayer'),
    progressBar: $('progressBar'), progressFill: $('progressFill'), progressBuffer: $('progressBuffer'),
    progressKnob: $('progressKnob'), progressTip: $('progressTip'),
    addVideoBtn: $('addVideoBtn'), youtubeSearchBtn: $('youtubeSearchBtn'), messagesBtn: $('messagesBtn'), messagesIcon: $('messagesIcon'), messagesCount: $('messagesCount'),
    youtubeSearchModal: $('youtubeSearchModal'), youtubeSearchClose: $('youtubeSearchClose'),
    youtubeSearchForm: $('youtubeSearchForm'), youtubeSearchInput: $('youtubeSearchInput'),
    youtubeSearchSubmit: $('youtubeSearchSubmit'), youtubeSearchStatus: $('youtubeSearchStatus'), youtubeSearchResults: $('youtubeSearchResults'),
    playlistBtn: $('playlistBtn'), playlistCount: $('playlistCount'), favoriteCurrentBtn: $('favoriteCurrentBtn'),
    changeBar: $('changeBar'), newUrl: $('newUrl'), newTitle: $('newTitle'), applyUrlBtn: $('applyUrlBtn'), cancelUrlBtn: $('cancelUrlBtn'),
    queuePreview: $('queuePreview'), queuePreviewMedia: $('queuePreviewMedia'), queuePreviewTitle: $('queuePreviewTitle'), queuePreviewMeta: $('queuePreviewMeta'),
    membersPanel: $('membersPanel'), membersList: $('membersList'), sideMembersCount: $('sideMembersCount'),
    miniPlayerDock: $('miniPlayerDock'), miniPlayerTitle: $('miniPlayerTitle'), miniBrowseRoomsBtn: $('miniBrowseRoomsBtn'),
    miniRestoreBtn: $('miniRestoreBtn'), miniBrowseActionBtn: $('miniBrowseActionBtn'),
    roomPickerModal: $('roomPickerModal'), roomPickerCloseBtn: $('roomPickerCloseBtn'), roomPickerRefreshBtn: $('roomPickerRefreshBtn'),
    roomPickerSearch: $('roomPickerSearch'), roomPickerStatus: $('roomPickerStatus'), roomPickerList: $('roomPickerList'),
    chatWidget: $('chatWidget'), chatFab: $('chatFab'), chatFabCount: $('chatFabCount'), chatCloseBtn: $('chatCloseBtn'),
    chat: $('chat'), chatViewBtn: $('chatViewBtn'), chatViewControls: $('chatViewControls'),
    chatPositionResetBtn: $('chatPositionResetBtn'),
    chatBubbleSize: $('chatBubbleSize'), chatBubbleSizeValue: $('chatBubbleSizeValue'),
    chatPanelWidth: $('chatPanelWidth'), chatPanelWidthValue: $('chatPanelWidthValue'),
    chatPanelHeight: $('chatPanelHeight'), chatPanelHeightValue: $('chatPanelHeightValue'),
    chatLayoutReset: $('chatLayoutReset'), chatResizeHandle: $('chatResizeHandle'), chatDragHandle: $('chatDragHandle'),
    chatBody: $('chatBody'), chatEmpty: $('chatEmpty'), chatCount: $('chatCount'),
    clearChatBtn: $('clearChatBtn'), refreshChatBtn: $('refreshChatBtn'), chatForm: $('chatForm'),
    chatInput: $('chatInput'), chatSend: $('chatSend'), typing: $('typing'),
    attachBtn: $('attachBtn'), mediaInput: $('mediaInput'), mediaTray: $('mediaTray'), mediaDrop: $('mediaDrop'),
    composerBar: $('composerBar'), composerBarLabel: $('composerBarLabel'), composerBarText: $('composerBarText'), composerBarCancel: $('composerBarCancel'),
    playlistModal: $('playlistModal'), playlistCloseBtn: $('playlistCloseBtn'), queueList: $('queueList'), queueEmpty: $('queueEmpty'),
    sbMeBtn: $('sbMeBtn'), qrModal: $('qrModal'), qrBox: $('qrBox'), qrUrl: $('qrUrl'), qrClose: $('qrClose'), qrCopy: $('qrCopy'),
    meModal: $('meModal'), meClose: $('meClose'), meAvatar: $('meAvatar'), meName: $('meName'),
    meMail: $('meMail'), meNameInput: $('meNameInput'), meSave: $('meSave'), meSignout: $('meSignout'),
    diagBtn: $('diagBtn'), diagModal: $('diagModal'), diagBody: $('diagBody'),
    diagRunBtn: $('diagRunBtn'), diagCopyBtn: $('diagCopyBtn'), diagCloseBtn: $('diagCloseBtn'),
    diagReconnectBtn: $('diagReconnectBtn')
  };

  el.codeText.textContent = roomId;
  document.title = 'غرفة ' + roomId + ' — WatchTogether';
  let miniPlayerHome = null;

  function updateMiniPlayerTitle() {
    if (!el.miniPlayerTitle) return;
    const title = session.localMiniPlayback
      ? (session.videoTitle || 'الفيديو الحالي') + ' · مشاهدة مستمرة'
      : (session.videoTitle || session.roomTitle || ('غرفة ' + roomId));
    el.miniPlayerTitle.textContent = title;
  }

  function writeRoomAddress(push, mode, clearVideo) {
    try {
      params.set('id', roomId);
      params.delete('room');
      if (clearVideo) params.delete('v');
      params.delete('host');
      Array.from(params.keys()).forEach(key => {
        if (/^(?:owner|member)_?token$/i.test(key)) params.delete(key);
      });
      params.delete('miniKey');
      params.delete('handoff');
      if (miniMode) params.set('mini', '1'); else params.delete('mini');
      if (mode === 'local') params.set('local', '1'); else if (mode) params.delete('local');
      const search = params.toString();
      const url = location.pathname + (search ? '?' + search : '');
      if (global.history) {
        if (push && typeof global.history.pushState === 'function') global.history.pushState({ roomId }, '', url);
        else if (typeof global.history.replaceState === 'function') global.history.replaceState(global.history.state || null, '', url);
      }
    } catch (_) { /* URL updating is progressive enhancement; room access stays session-scoped. */ }
  }

  function setMiniMode(enabled, updateAddress) {
    enabled = !!enabled;
    if (!el.mediaShell || !el.miniPlayerDock) return false;
    if (enabled) {
      miniMode = true;
      if (el.mediaShell.parentNode !== el.miniPlayerDock) {
        const parent = el.mediaShell.parentNode;
        miniPlayerHome = parent ? { parent, index: Array.prototype.indexOf.call(parent.children || [], el.mediaShell) } : null;
        if (parent && parent.removeChild) parent.removeChild(el.mediaShell);
        el.miniPlayerDock.appendChild(el.mediaShell);
      }
      el.miniPlayerDock.hidden = false;
      document.body.classList.add('room-mini');
      updateMiniPlayerTitle();
    } else {
      miniMode = false;
      if (el.mediaShell.parentNode === el.miniPlayerDock && miniPlayerHome && miniPlayerHome.parent) {
        el.miniPlayerDock.removeChild(el.mediaShell);
        const parent = miniPlayerHome.parent;
        const next = parent.children && parent.children[miniPlayerHome.index] || null;
        parent.insertBefore(el.mediaShell, next);
        miniPlayerHome = null;
      }
      el.miniPlayerDock.hidden = true;
      document.body.classList.remove('room-mini');
    }
    if (updateAddress !== false) writeRoomAddress(false, '');
    return true;
  }

  /* ============================== المشغّل ============================== */
  const player = new window.WTPlayer.UnifiedPlayer(el.player, {
    onReady: () => {
      if (el.placeholder) { el.placeholder.remove(); el.placeholder = null; }
      updateProgressUI();
      updatePlayIcon();
    },
    onStateChange: (d) => {
      if (d && d.playing === false) {
        mediaBuffering = false;
        resetSyncPlaybackRate();
        showVideoUI();
      }
      if (el.player && player.kind === 'youtube') {
        if (d.ended) el.player.classList.add('is-youtube-ended');
        else if (d.playing === true) el.player.classList.remove('is-youtube-ended');
      }
      if (session.localMiniPlayback) {
        updatePlayIcon();
        updateMiniPlayerTitle();
        return; // Keep the previous video local while the selected room has no shared video yet.
      }
      /* انتهاء الفيديو → قائمة الانتظار أولاً، ثم طبقة «التالي»؛
         التنفيذ التلقائي لجهاز واحد، والاختيار اليدوي متاح لكل من انضم. */
      if (d.ended) {
        if (!advanceQueue()) {
          if (window.WTUpNext && window.WTUpNext.onEnded) {
            try { window.WTUpNext.onEnded(); } catch (err) { console.error(err); }
          }
        }
      }
      if (session.applyingRemote) return;
      if (!canControl()) {
        applyState(st, { initial: false });
        return;
      }
      if (d.playing === true && !st.playing) { st.playing = true; localControl('play'); }
      else if (d.playing === false && st.playing) { st.playing = false; localControl('pause'); }
      updatePlayIcon();
      pokeVideoUI();
    },
    onEvent: (d) => {
      if (d && d.type === 'buffering') {
        mediaBuffering = true;
        resetSyncPlaybackRate();
        showVideoUI();
      } else if (d && d.type === 'stalled') {
        mediaBuffering = true;
        resetSyncPlaybackRate();
        showVideoUI();
      } else if (d && d.type === 'playing') {
        mediaBuffering = false;
        pokeVideoUI();
        if (!session.applyingRemote) correctPlaybackDrift();
      } else if (d && d.type === 'seeked' && iosCustomSeek && el.stage &&
          el.stage.classList.contains('is-ios-native-fullscreen')) {
        syncIOSNativeFullscreenSeek();
      } else if (d && (d.type === 'paused' || d.type === 'ended' || d.type === 'error')) {
        mediaBuffering = false;
        resetSyncPlaybackRate();
        showVideoUI();
      }
      if (d.type === 'error') U.toast(d.message || 'حدث خطأ في المشغّل', 'error');
      if (d.type === 'autoplay-blocked') showAutoplayPrompt();
      if (d.type === 'retry' && session.videoParsed) {
        loadVideo(session.videoParsed);
      }
    },
    onTime: () => updateProgressUI()
  });

  /* ============================== التحقق من الحساب ============================== */
  async function initRoom() {
    let authSession = await (Auth ? Auth.validSession().catch(() => null) : null);
    const user = authSession && authSession.user;
    const account = authSession && authSession.access_token && user && user.id && !user.guest
      && (!authSession.expires_at || authSession.expires_at > Date.now()) ? user : null;
    if (!account && demoMode) authSession = demoSession();
    if (!account && !demoMode) {
      if (Auth && Auth.currentUser && Auth.currentUser() && Auth.currentUser().guest) Auth.clearSession();
      const returnTo = 'room.html?id=' + encodeURIComponent(roomId) + (params.get('local') === '1' ? '&local=1' : '');
      location.replace('auth.html?next=' + encodeURIComponent(returnTo));
      return;
    }
    session.name = U.cleanName(authSession.user.name) || U.cleanName(authSession.user.email && authSession.user.email.split('@')[0]) || 'مستخدم';
    session.userId = authSession.user.id;
    session.isGuest = false;
    if (el.authStatus) el.authStatus.hidden = true;
    el.room.hidden = false;
    if (!account) U.toast('وضع العرض: هوية محلية للاطلاع — بلا حساب وبلا مزامنة', 'info', 5000);
    await enterRoom(authSession);
  }

  /**
   * الوضع المحلي يعني: لا سيرفر → كل جهاز/متصفح له غرفته المستقلة،
   * فالأصدقاء لن يلتحقوا بك. نقولها صراحةً بدل أن تبدو «الغرفة مختلفة».
   */
  function warnLocalMode() {
    const why = session.lastError ? (session.lastError.title + ' — ' + session.lastError.fix) : '';
    sysMessage('السيرفر غير متصل — هذه الغرفة محلية داخل متصفحك فقط، ولن يدخلها أصدقاؤك من أجهزتهم' +
      (why ? '\nالسبب: ' + why : ''));
    U.toast('تعذّر الاتصال بالسيرفر — المزامنة داخل هذا المتصفح فقط', 'warn', 8000);
    if (el.roomSub) el.roomSub.textContent = 'وضع محلي — الأصدقاء لن يلتحقوا (السيرفر غير متصل)';
    if (el.statusText) el.statusText.textContent = 'محلي فقط';
    /* لا نفتح نافذة التشخيص قسراً (تزعج المستخدم) — نكتفي بتنبيه +
       زر «تشخيص» في الشريط العلوي يكفي لمن يريد التفاصيل */
    if (session.lastError) {
      U.toast('السبب: ' + session.lastError.title + ' — اضغط «تشخيص» في الأعلى للحل', 'warn', 9000);
    }
  }

  /* ============================== تشخيص الاتصال ============================== */
  /**
   * يفحص سيرفر المشروع الحالي (Supabase) ويعرض النتيجة:
   * هل REST يردّ؟ هل الجداول موجودة؟ هل Realtime يعمل؟ وما الحلّ إن كان هناك خطأ.
   */
  async function runDiagnostics() {
    const cfg = window.WT_CONFIG;
    if (el.diagBody) {
      el.diagBody.innerHTML = '<div class="diag__loading"><span class="spinner"></span> جارٍ فحص السيرفر…</div>';
    }
    const report = {
      active: session.transport ? { kind: session.transport.kind, label: session.transport.label } : null,
      activeNote: '',
      supabase: null,
      at: Date.now()
    };
    if (session.transport && session.transport.kind === 'local' && session.lastError) {
      report.activeNote = session.lastError.title + ' — ' + session.lastError.fix;
    }
    try {
      if (cfg && cfg.supabase && cfg.supabase.url && cfg.supabase.anonKey) {
        const probe = new window.WTTransport.SupabaseTransport(cfg.supabase);
        report.supabase = await probe.diagnose();
      } else {
        report.supabase = null;
      }
    } catch (err) {
      report.supabase = {
        ok: false, url: (cfg && cfg.supabase && cfg.supabase.url) || '—',
        rest: { ok: false, error: { title: 'تعذّر الفحص', detail: String(err && err.message || err), fix: 'أعد المحاولة' } },
        tables: {}, realtime: { ok: false }, problems: []
      };
    }
    session.lastReport = report;
    renderDiagnostics(report);
    return report;
  }

  function diagRow(icon, label, value, cls) {
    return '<div class="diag-row ' + (cls || '') + '">' +
      '<span class="ic diag-row__ic" data-icon="' + icon + '" data-size="16"></span>' +
      '<span class="diag-row__k">' + U.esc(label) + '</span>' +
      '<span class="diag-row__v">' + value + '</span>' +
      '</div>';
  }

  function renderDiagnostics(report) {
    if (!el.diagBody) return;
    const sb = report.supabase;
    let html = '';

    /* السيرفر المستخدم الآن */
    html += '<div class="diag-sec"><h4 class="diag-sec__t">السيرفر المستخدم الآن</h4>' +
      diagRow('server', 'الوضع', U.esc(report.active ? report.active.label : '—'),
        report.active && report.active.kind === 'local' ? 'is-bad' : 'is-good') +
      (report.activeNote ? '<p class="diag-note is-bad">' + U.esc(report.activeNote) + '</p>' : '') +
      '</div>';

    if (!sb) {
      html += '<div class="diag-sec"><h4 class="diag-sec__t">مشروع Supabase</h4>' +
        '<p class="diag-note is-bad">لا يوجد مشروع Supabase مهيّأ في assets/js/config.js — ' +
        'شغّل: <code>node tools/sbctl.mjs create</code></p></div>';
      el.diagBody.innerHTML = html;
      if (window.WTIcons && WTIcons.apply) WTIcons.apply(el.diagBody);
      return;
    }

    /* النتيجة العامة */
    const overall = sb.ok
      ? '<span class="diag-verdict is-good">المشروع يعمل ✓</span>'
      : '<span class="diag-verdict is-bad">المشروع لا يعمل</span>';
    html += '<div class="diag-sec"><h4 class="diag-sec__t">مشروع Supabase ' + overall + '</h4>' +
      diagRow('globe', 'العنوان', '<code>' + U.esc(sb.url) + '</code>') +
      diagRow('lock', 'المفتاح', '<code>' + U.esc(sb.key) + '</code>') +
      diagRow('database', 'REST / الجداول',
        (sb.rest && sb.rest.ok ? 'يستجيب ✓' : 'لا يستجيب ✕') +
        (sb.rest && sb.rest.ms ? ' · ' + sb.rest.ms + 'ms' : ''),
        sb.rest && sb.rest.ok ? 'is-good' : 'is-bad') +
      diagRow('check', 'جدول الغرف (rooms)', sb.tables && sb.tables.rooms ? 'موجود ✓' : 'مفقود ✕',
        sb.tables && sb.tables.rooms ? 'is-good' : 'is-bad') +
      diagRow('chat', 'جدول الرسائل (messages)', sb.tables && sb.tables.messages ? 'موجود ✓' : 'مفقود ✕',
        sb.tables && sb.tables.messages ? 'is-good' : 'is-warn') +
      diagRow('image', 'رابط الوسائط (media_url)', sb.media && sb.media.columns ? 'موجود ✓' : 'غير موجود (اختياري)',
        sb.media && sb.media.columns ? 'is-good' : 'is-warn') +
      (sb.messageField ? diagRow('check', 'عمود نصّ الرسالة',
        '<code>' + U.esc(sb.messageField) + '</code>' + (sb.messageField === 'body' ? ' ✓' : ' — جدول قديم (تكيّف العميل)'),
        sb.messageField === 'body' ? 'is-good' : 'is-warn') : '') +
      diagRow('users', 'جدول الأدوار (room_members)', sb.tables && sb.tables.room_members ? 'موجود ✓' : 'مفقود ✕',
        sb.tables && sb.tables.room_members ? 'is-good' : 'is-bad') +
      diagRow('playlist', 'قائمة التشغيل (room_queue)', sb.tables && sb.tables.room_queue ? 'موجود ✓' : 'مفقود ✕',
        sb.tables && sb.tables.room_queue ? 'is-good' : 'is-bad') +
      diagRow('users', 'جدول الحضور القديم (presence)', sb.tables && sb.tables.presence ? 'موجود ✓' : 'اختياري',
        sb.tables && sb.tables.presence ? 'is-good' : 'is-warn') +
      diagRow('broadcast', 'Realtime', sb.realtime && sb.realtime.ok ? 'يعمل ✓' : ('لا يعمل ✕ ' + U.esc((sb.realtime && sb.realtime.error) || '')),
        sb.realtime && sb.realtime.ok ? 'is-good' : 'is-warn') +
      '</div>';

    /* المشاكل والحلول */
    const probs = (sb.problems || []).concat(sb.warnings || []);
    if (probs.length) {
      html += '<div class="diag-sec"><h4 class="diag-sec__t">المشاكل والحلول</h4>';
      probs.forEach(p => {
        html += '<div class="diag-problem">' +
          '<div class="diag-problem__t">' + U.esc(p.title || '') + '</div>' +
          '<div class="diag-problem__d">' + U.esc(p.detail || '') + '</div>' +
          '<div class="diag-problem__f">' + U.esc(p.fix || '') + '</div>' +
          '</div>';
      });
      html += '</div>';
    }

    /* الغرفة نفسها */
    if (sb.room && sb.room.id) {
      html += '<div class="diag-sec"><h4 class="diag-sec__t">الغرفة</h4>' +
        diagRow('info', 'كود الغرفة', '<code>' + U.esc(sb.room.id) + '</code>') +
        diagRow('info', 'صف الغرفة في القاعدة', sb.room.found ? 'موجود ✓' : 'غير موجود ✕',
          sb.room.found ? 'is-good' : 'is-warn') +
        '</div>';
    }

    el.diagBody.innerHTML = html;
    if (window.WTIcons && WTIcons.apply) WTIcons.apply(el.diagBody);
  }

  function openDiag() {
    if (!el.diagModal) return;
    el.diagModal.hidden = false;
    runDiagnostics();
  }

  function closeDiag() {
    if (el.diagModal) el.diagModal.hidden = true;
  }

  /** إعادة الاتصال من الصفر: نغلق النقل الحالي ونعيد البناء */
  async function reconnect() {
    if (enteringRoom) { U.toast('جارٍ الدخول إلى الغرفة — انتظر اكتمال الاتصال', 'info'); return; }
    try { if (session.transport) session.transport.close(); } catch (e) { }
    session.ready = false;
    session.transport = null;
    session.lastError = null;
    clearInterval(session._persistTimer);
    clearInterval(session._pingTimer);
    clearInterval(session._uiTimer);
    clearInterval(session._driftTimer);
    setStatus('connecting', 'جارٍ إعادة الاتصال…');
    await connect();
    U.toast('تمت إعادة الاتصال', 'success', 2500);
  }

  /* ============================== الدخول ============================== */
  let enteringRoom = false;
  async function enterRoom(validatedSession) {
    if (enteringRoom || session.ready) return;
    enteringRoom = true;
    el.room.hidden = false;
    setChatOpen(false); // أظهر الفقاعة المصغّرة فور فتح الغرفة، من دون فتح لوحة الرسائل.
    setStatus('connecting', 'جارٍ التحقق من الحساب…');
    try {
      /* Use the authenticated session verified during startup; an expired account never enters anonymously. */
      const authSession = validatedSession || await (Auth ? Auth.validSession().catch(() => null) : null);
      const account = authSession && authSession.access_token && authSession.user && authSession.user.id && !authSession.user.guest
        && (!authSession.expires_at || authSession.expires_at > Date.now()) ? authSession.user : null;
      if (!account) {
        session.ready = false;
        el.room.hidden = true;
        const returnTo = 'room.html?id=' + encodeURIComponent(roomId) + (params.get('local') === '1' ? '&local=1' : '');
        location.replace('auth.html?next=' + encodeURIComponent(returnTo));
        return;
      }
      session.userId = account.id;
      roomAccessToken = authSession.access_token;
      session.isGuest = false;
      session.name = U.cleanName(account.name) || U.cleanName(account.email && account.email.split('@')[0]) || session.name || 'مستخدم';

      const startUrl = (createInfo && createInfo.videoUrl) || paramVideo || '';
      if (startUrl) {
        const parsed = U.parseWatchUrl(startUrl);
        if (parsed) { st.url = parsed.src; st.kind = parsed.kind; session.videoParsed = parsed; }
      }

      const title = (createInfo && createInfo.title) || U.store.get('roomTitle:' + roomId) || '';
      session.roomTitle = title || ('غرفة ' + roomId);
      if (title) U.store.set('roomTitle:' + roomId, title);
      updateMiniPlayerTitle();

      paintMe();
      addMember(session.clientId, session.name, { me: true });
      renderPlayerPlaceholder();
      await connect();
    } catch (err) {
      console.error(err);
      setStatus('offline', 'تعذّر تهيئة الغرفة — افتح تشخيص الاتصال لإعادة المحاولة');
      U.toast('تعذّر الدخول إلى الغرفة — أعد المحاولة من قائمة التشخيص', 'error');
    } finally { enteringRoom = false; }
  }

  function paintMe() {
    if (!el.meAvatar) return;
    el.meAvatar.textContent = U.initials(session.name);
    el.meAvatar.style.background = U.colorFor(session.name);
    el.meName.textContent = session.name;
    const user = Auth && Auth.currentUser ? Auth.currentUser() : null;
    const picture = Auth && Auth.avatarURL ? Auth.avatarURL(user) : '';
    if (picture) {
      const image = document.createElement('img'); image.src = picture; image.alt = ''; image.referrerPolicy = 'no-referrer';
      image.onerror = () => { image.remove(); }; el.meAvatar.appendChild(image);
    }

    el.meMail.textContent = user && user.email ? user.email : 'حساب مسجّل';
    el.meNameInput.value = session.name;
  }

  async function connect() {
    setStatus('connecting', 'جارٍ الاتصال…');
    try {
      let accessToken = roomAccessToken;
      if (Auth && typeof Auth.validSession === 'function') {
        const current = await Auth.validSession().catch(() => null);
        if (current && current.access_token && current.user && !current.user.guest
            && current.user.id === session.userId) {
          accessToken = roomAccessToken = current.access_token;
        }
      }
      const { transport, result } = await window.WTTransport.connectRoom(roomId, {
        clientId: session.clientId,
        name: session.name,
        userId: session.userId,
        accessToken,
        videoUrl: st.url || null,
        title: (createInfo && createInfo.title) || session.roomTitle || 'غرفة مشاهدة',
        /* من أنشأ الغرفة هو من يملك الحق في إنشاء صفّها في قاعدة البيانات؛
           البقية ينتظرونها ولا ينشئون غرفة فارغة تحمل نفس الكود */
        host: !!(createInfo && createInfo.host) || params.get('host') === '1',
        ownerToken: ownerToken || '',
        memberToken: memberToken || ownerToken || ''
      }, (s) => {
        if (s && s.state === 'failed') {
          /* فشل وضع معيّن — نحتفظ بالسبب لعرضه في نافذة التشخيص */
          session.lastError = (s.error && s.error.diag) || window.WTTransport.classifyError(s.error);
          return;
        }
        setStatus(s.state, s.detail);
      });

      session.transport = transport;
      session.mode = transport.label;
      session.role = (result && result.role) || (transport.kind === 'local' && ownerToken ? 'owner' : 'viewer');
      /* وضع العرض (?local=1&demo=1) تجربة وحيدة المتصفح: صاحبها هو المتحكم */
      if (demoMode) session.role = 'owner';
      session.isOwner = session.role === 'owner';
      session.controlMode = 'everyone';
      session.queue = Array.isArray(result && result.queue) ? result.queue : [];
      if (Array.isArray(result && result.roles)) updateRoles(result.roles);
      if (Array.isArray(result && result.members)) mergeMembers(result.members);
      updateControlAccess();
      renderQueue();
      importPendingQueue();          /* ما أُرسل من صفحة البحث (بلا انتظار) */
      const serverTime = (result && result.serverTime) || transport.serverTime;
      if (typeof serverTime === 'number') session.clockOffset = serverTime - Date.now();

      /* استرجاع الحالة المحفوظة في قاعدة بيانات الغرفة */
      if (result && result.state && typeof result.state === 'object') {
        const incoming = normalizeState(result.state);
        /* لا تسمح لحالة فارغة بمحو الرابط القادم من رابط الدعوة (?v=) */
        if (!incoming.url && st.url) { incoming.url = st.url; incoming.kind = st.kind; }
        st = incoming;
        session.lastApplied = { rev: st.rev || 0, by: st.updatedBy || '' };
        session.lastAppliedRev = st.rev || 0;
        session.revClock = Math.max(session.revClock, Number.isFinite(+st.rev) ? +st.rev : 0);
        session.lastAppliedAt = Date.now();     /* وصلت الآن → نحسب الالتحاق من الآن */
        session.lastRemoteAt = Date.now();
        session.controllerName = st.updatedByName || '—';
      }
      if (result && result.room && result.room.videoUrl && !st.url) {
        const parsed = U.parseWatchUrl(result.room.videoUrl);
        if (parsed) {
          session.localMiniPlayback = false;
          st.url = parsed.src;
          st.kind = parsed.kind;
        }
      }

      bindTransport(transport);
      session.ready = true;
      updateControlAccess();

      /* تطبيق عناصر قائمة التشغيل المؤجلة من استيراد قائمة تشغيل يوتيوب (الصفحة الرئيسية) */
      try {
        const pending = sessionStorage.getItem('wt:playlist:' + roomId);
        if (pending) {
          const items = JSON.parse(pending);
          if (Array.isArray(items) && items.length) {
            for (const item of items) {
              if (session.transport && typeof session.transport.addQueueItem === 'function') {
                await session.transport.addQueueItem({ id: item.id, url: item.url, title: item.title || '' });
              }
            }
            sessionStorage.removeItem('wt:playlist:' + roomId);
          }
        }
      } catch (_) { /* التخزين المؤقت غير متاح — تُتجاهل عناصر قائمة التشغيل المؤجلة */ }

      /* تنبيه صريح: الوضع المحلي يعني أن الأصدقاء لن يلتحقوا بك */
      if (transport.kind === 'local') warnLocalMode();

      /* نبضة إبقاء على الاستضافة العامة (Render): تمنع نوم الخدمة وسط الفيلم */
      if (transport.kind === 'ws' && global.WTServer) global.WTServer.keepAlive(true);

      /* أَوّل من يدخل ومعه رابط فيديو ينشره فوراً، فلا ينتظر المنضمّون
         نبضة الـ5 ثوانٍ ولا يجدون «غرفة فارغة» ويظنّونها غرفة أخرى */
      const savedUrl = (result && result.state && result.state.url) || '';
      if (st.url && !savedUrl) publish({ force: true });

      /* تحميل الفيديو لا يحجز الحضور والدردشة أو اكتمال الاتصال. */
      if (st.url) loadVideo(U.parseWatchUrl(st.url));
      else if (!session.localMiniPlayback || !player.isReady()) {
        renderPlayerPlaceholder();
        sysMessage('لا يوجد فيديو في هذه الغرفة بعد — أضف فيديو إلى قائمة التشغيل وابدأ عرضه');
      } else {
        updateMiniPlayerTitle();
      }

      pingPresence(true);
      sysMessage(session.name + ' انضم إلى الغرفة');
      el.roomSub.textContent = 'متصل • ' + transport.label;
      startLoops();

      if (result && result.messages && result.messages.length) {
        result.messages.forEach(m => addChatMessage(m, { silent: true }));
        scrollChat(true);
      }
      updateChatCount();
      updateSyncBadge();
    } catch (err) {
      console.error(err);
      const d = (err && err.diag) || window.WTTransport.classifyError(err);
      session.lastError = d;
      setStatus('offline', d.title);
      U.toast('تعذّر الاتصال بالغرفة — ' + d.title, 'error', 6000);
      sysMessage('تعذّر الاتصال بالغرفة: ' + d.title + (d.fix ? ' — الحل: ' + d.fix : ''));
    }
  }

  function restoreServerState(raw) {
    if (!raw || typeof raw !== 'object') return;
    const incoming = normalizeState(raw);
    const previousUrl = st.url;
    st = incoming;
    session.revClock = Math.max(session.revClock, incoming.rev || 0);
    session.lastAppliedRev = incoming.rev || 0;
    session.lastApplied = { rev: incoming.rev || 0, by: incoming.updatedBy || '' };
    session.lastAppliedAt = Date.now();
    session.lastRemoteAt = Date.now();
    session.controllerName = incoming.updatedByName || '—';
    if (session.localMiniPlayback && !incoming.url) {
      updateMiniPlayerTitle();
      return;
    }
    if (incoming.url) session.localMiniPlayback = false;
    if (incoming.url && incoming.url !== previousUrl) {
      const parsed = U.parseWatchUrl(incoming.url);
      if (parsed) { loadVideo(parsed); return; }
    }
    if (player.isReady()) applyState(incoming, { initial: true });
    else if (incoming.url) {
      const parsed = U.parseWatchUrl(incoming.url);
      if (parsed) loadVideo(parsed);
    }
  }

  function bindTransport(t) {
    t.on('state', onRemoteState);
    t.on('chat', (m) => {
      if (!m) return;
      if (m.sender === session.clientId || m.client === session.clientId) return;
      if (m.text && session.recentSent[m.text]) { delete session.recentSent[m.text]; return; }
      addChatMessage(m);
      if (!isChatVisible()) { session.unread++; updateMessagesBadge(); }
    });
    t.on('system', (m) => { if (m && m.text) sysMessage(m.text); });
    t.on('chat-error', (d, info) => {
      if (!d) return;
      session.lastChatError = d;
      /* جدول قديم تكيّف معه العميل: تنبيه ودي بلا إزعاج */
      U.toast(d.title + (d.fix && !(info && info.healed) ? ' — ' + d.fix : ''), (info && info.healed) ? 'warn' : 'error', 8000);
      if (!(info && info.healed)) sysMessage('تعذّر إرسال الرسائل: ' + d.title + (d.fix ? ' — الحل: ' + d.fix : ''));
    });
    t.on('status', (s) => setStatus(s.state, s.detail));
    t.on('serverTime', (time) => { if (typeof time === 'number') session.clockOffset = time - Date.now(); });
    t.on('members', (list) => { if (Array.isArray(list)) mergeMembers(list); });
    t.on('roles', updateRoles);
    t.on('settings', () => {
      /* Legacy servers may still publish owner-only metadata; the room policy is now global. */
      if (session.controlMode !== 'everyone') { session.controlMode = 'everyone'; updateControlAccess(); }
    });
    t.on('queue', setQueue);
    t.on('presence', handlePresence);
    t.on('typing', handleTyping);
    t.on('error', (e) => {
      if (!e) return;
      if (e.permission) {
        const stateFailure = e.action === 'state';
        const message = stateFailure
          ? 'تعذّر التحقق من عضويتك في الغرفة. التحكم بالمشاهدة متاح لكل المشاركين المنضمّين ولا يحتاج موافقة المنظّم؛ أعد تحميل الغرفة وحاول مجدداً.'
          : (e.message || 'تعذّر تنفيذ هذا الإجراء — تحقق من عضويتك في الغرفة.');
        U.toast(message, 'warn', stateFailure ? 4200 : 2800);
        if (stateFailure && e.state) restoreServerState(e.state);
      } else {
        session.lastError = e.diag || session.lastError;
        if (e.transient) setStatus('offline', 'الاتصال متقطع — تتم إعادة المحاولة تلقائياً');
      }
    });
  }

  /* ============================== الحالة: توحيد الشكل ============================== */
  function serverNow() { return Date.now() + session.clockOffset; }

  function normalizeState(raw) {
    raw = raw || {};
    return {
      url: String(raw.url || ''),
      kind: String(raw.kind || ''),
      playing: !!raw.playing,
      pos: Number.isFinite(+raw.pos) ? +raw.pos : 0,
      t: Number.isFinite(+raw.t) ? +raw.t : 0,
      rev: Number.isFinite(+raw.rev) ? +raw.rev : (Number.isFinite(+raw.seq) ? +raw.seq : 0),
      updatedBy: String(raw.updatedBy || raw.hostId || ''),
      updatedByName: String(raw.updatedByName || raw.hostName || '')
    };
  }

  /** الوقت المتوقع "الآن" انطلاقاً من آخر حالة (يلتحق به من يدخل متأخراً) */
  function expectedPos() {
    const refT = st.t || session.lastStateT || session.lastAppliedAt || Date.now();
    return U.expectedPosition(st.pos, st.playing, refT, serverNow());
  }

  /* ============================== صلاحيات التحكم ============================== */
  function canControl() {
    return !!(session.ready && session.transport && !session.leaving);
  }

  /* Coordinate automatic queue/Up Next playback through one live tab; manual control stays shared. */
  function canAutoAdvance() {
    if (!canControl()) return false;
    const now = Date.now();
    const timeout = (CFG.room && CFG.room.presenceTimeoutMs) || 12000;
    const activeIds = new Set();
    Object.values(session.members || {}).forEach(member => {
      if (!member || !member.id) return;
      if (member.me || now - (Number(member.lastSeen) || 0) <= timeout) activeIds.add(String(member.id));
    });
    const selfId = String(session.clientId || '');
    if (selfId) activeIds.add(selfId);
    const writerId = String(st.updatedBy || '');
    if (writerId && activeIds.has(writerId)) return writerId === selfId;
    return Array.from(activeIds).sort()[0] === selfId;
  }

  function canManageRoles() { return session.role === 'owner'; }

  function updateControlAccess() {
    const locked = !canControl();
    if (el.playPause) el.playPause.disabled = locked && !session.localMiniPlayback;
    if (el.progressBar) {
      el.progressBar.setAttribute('aria-disabled', locked ? 'true' : 'false');
      el.progressBar.classList.toggle('is-locked', locked);
      el.progressBar.title = locked ? 'جارٍ الاتصال بالغرفة؛ سيعمل التحكم تلقائياً بعد الانضمام' : 'اسحب للتقديم أو الترجيع';
    }
    if (el.player) el.player.classList.toggle('player--view-only', locked && !session.localMiniPlayback);
    updateProgressUI();
    const videoFullscreenActive = player && player._video &&
      (player._nativeFullscreenVideo === player._video || player._video.webkitDisplayingFullscreen === true ||
        document.fullscreenElement === player._video || document.webkitFullscreenElement === player._video);
    if (player && player._video && !videoFullscreenActive &&
        player._nativeControlsFallbackVideo !== player._video) {
      const nativeControlsEnabled = !locked && nativeIOSPlayer;
      player._video.controls = nativeControlsEnabled;
      if (nativeControlsEnabled) {
        player._video.setAttribute('controls', '');
        player._video.setAttribute('playsinline', '');
        player._video.setAttribute('webkit-playsinline', '');
      } else {
        player._video.removeAttribute('controls');
      }
    }
    if (el.room) el.room.classList.toggle('room--viewer', locked);
    renderMembers();
  }

  function requireControl() {
    if (canControl()) return true;
    if (session.leaving) U.toast('جارٍ إنهاء الاتصال بالغرفة…', 'info', 1800);
    else U.toast('جارٍ الاتصال بالغرفة — سيعمل التحكم تلقائياً بعد اكتمال الانضمام.', 'info', 2600);
    return false;
  }

  function roleName(role) {
    return role === 'owner' ? 'منشئ الغرفة' : role === 'organizer' ? 'منظّم' : 'مشارك';
  }

  /* ============================== النشر (المعتمد عبر السيرفر) ============================== */
  let publishTimer = null;

  /**
   * يبني الحالة الحالية ويبثّها.
   * @param {{force?:boolean, immediate?:boolean, persist?:boolean, position?:number}} o
   */
  function publish(o) {
    o = o || {};
    if (session.localMiniPlayback || !session.ready || !session.transport || !canControl()) return Promise.resolve(false);

    const hasExplicitPosition = o.position !== undefined && o.position !== null && Number.isFinite(Number(o.position));
    let pos = hasExplicitPosition ? Math.max(0, Number(o.position)) : (st.pos || 0);
    /* نثق بحالة st.playing (التي يضبطها التحكم) بدل player.isPlaying()،
       لأن player.isPlaying() قد يتأخر (مثلاً buffering في يوتيوب) فينشر
       حالة معاكسة ويمنع التشغيل/الإيقاف. */
    let playing = !!st.playing;
    if (player.isReady() && player.canSync() && !hasExplicitPosition) {
      pos = player.getCurrentTime();
    }

    st.pos = pos;
    st.playing = playing;
    st.t = serverNow();
    /* ساعة منطقية: الرقم التسلسلي أكبر من كل ما رآه هذا العميل،
       فلا يتساوى رقمان إذا بثّ اثنان في نفس اللحظة (كان ذلك يجمّد المزامنة) */
    st.rev = U.nextRev(st.rev, session.revClock, session.lastAppliedRev);
    st.updatedBy = session.clientId;
    st.updatedByName = session.name;
    /* لا ننشر أبداً رابطاً فارغاً ونحن نعرف واحداً */
    if (!st.url && session.videoParsed && session.videoParsed.src) {
      st.url = session.videoParsed.src;
      st.kind = session.videoParsed.kind;
    }

    session.revClock = st.rev;
    session.lastApplied = { rev: st.rev, by: st.updatedBy };
    session.lastAppliedRev = st.rev;
    session.lastAppliedAt = Date.now();
    session.lastSyncAt = Date.now();
    session.controllerName = session.name;

    const snapshot = Object.assign({}, st);
    const snapshotSig = U.stateSig(snapshot);
    const sent = session.transport.publishState(snapshot);
    if (sent && typeof sent.then === 'function') {
      return sent.then((canonical) => {
        const accepted = canonical && canonical.state ? canonical.state : canonical;
        if (accepted && Number.isFinite(+accepted.rev)) {
          const currentSig = U.stateSig(st);
          const acceptedWins = U.stateWins(accepted, session.lastApplied);
          const responseMatchesCurrentSend = +accepted.rev === +snapshot.rev &&
            String(accepted.updatedBy || '') === String(snapshot.updatedBy || '') && currentSig === snapshotSig;
          if (acceptedWins || responseMatchesCurrentSend) {
            const changed = currentSig !== U.stateSig(accepted);
            const previousUrl = st.url;
            st = normalizeState(accepted);
            session.revClock = Math.max(session.revClock, st.rev);
            session.lastAppliedRev = st.rev;
            session.lastApplied = { rev: st.rev, by: st.updatedBy };
            session.lastAppliedAt = Date.now();
            if (st.updatedBy !== session.clientId) session.lastRemoteAt = Date.now();
            session.controllerName = st.updatedByName || session.controllerName;
            if (changed && st.url && st.url !== previousUrl) {
              const parsed = U.parseWatchUrl(st.url);
              if (parsed) loadVideo(parsed);
            } else if (changed) {
              applyState(st, { initial: false });
            }
          }
        }
        session.lastPersistAt = Date.now();
        return true;
      }).catch(() => false);
    }
    session.lastPersistAt = Date.now();
    return true;
  }

  /** إجراء محلي (تشغيل/إيقاف/تقديم…) → يرسل للسيرفر للتحقق ثم يبثه */
  function localControl(reason) {
    if (session.localMiniPlayback || !session.ready || !requireControl()) return;
    clearTimeout(publishTimer);
    const requestedPosition = reason === 'seek' ? Number(st.pos) : NaN;
    publishTimer = setTimeout(() => {
      const options = { immediate: true };
      /* Safari may update currentTime after the scrubber event; publish its requested target, not a stale read. */
      if (Number.isFinite(requestedPosition)) options.position = requestedPosition;
      publish(options);
    }, reason === 'seek' ? 140 : 35);
  }

  /* Native Safari seeking is a fallback only while its fullscreen player owns the controls. */
  function syncIOSNativeFullscreenSeek() {
    const video = player && player._video;
    if (!iosCustomSeek || !video || !player.isReady() || !canControl() || session.applyingRemote) return;
    const current = Number(video.currentTime);
    if (!Number.isFinite(current) || current < 0) return;
    if (Math.abs(current - expectedPos()) <= syncDriftTolerance()) return;

    st.pos = current;
    st.t = serverNow();
    st.playing = !video.paused && !video.ended;
    updateProgressUI();
    localControl('seek');
  }

  /* ============================== الاستقبال ============================== */
  function onRemoteState(raw) {
    if (!raw) return;
    const incoming = normalizeState(raw);
    const authoritative = raw.authoritative === true;

    /* صدى ذاتي (سيرفر Java يعيد الحالة لصاحبها بعد ترقيمها) → نحدّث الساعة فقط */
    if (incoming.updatedBy === session.clientId && !authoritative) {
      if (Number.isFinite(+incoming.rev) && +incoming.rev > session.revClock) session.revClock = +incoming.rev;
      return;
    }
    /* تحديث قديم أو مكرر → تجاهله (يمنع ارتداد الفيديو للخلف).
       عند تساوي rev يفوز صاحب المعرّف الأكبر — نفس القرار عند الجميع */
    if (!authoritative && !U.stateWins(incoming, session.lastApplied)) return;
    if (Number.isFinite(+incoming.rev) && +incoming.rev > session.revClock) session.revClock = +incoming.rev;
    session.lastApplied = { rev: +incoming.rev, by: incoming.updatedBy };

    const first = session.lastAppliedRev < 0;
    const urlChanged = incoming.url && incoming.url !== st.url;

    session.lastAppliedRev = incoming.rev || session.lastAppliedRev;
    session.lastAppliedAt = Date.now();
    session.lastSyncAt = Date.now();
    session.lastRemoteAt = Date.now();
    session.controllerName = incoming.updatedByName || session.controllerName;

    const prevUrl = st.url;
    st = incoming;
    if (session.localMiniPlayback && !incoming.url) {
      updateMiniPlayerTitle();
      return;
    }
    if (incoming.url) session.localMiniPlayback = false;

    if (urlChanged || (incoming.url && !player.isReady())) {
      const parsed = U.parseWatchUrl(incoming.url);
      if (parsed) {
        if (prevUrl && urlChanged) sysMessage('غيّر ' + (incoming.updatedByName || 'أحد المشاركين') + ' الفيديو');
        loadVideo(parsed);
        return;
      }
    }

    if (!player.isReady()) return;
    applyState(st, { initial: first });
    updateSyncBadge();
  }

  function beginRemoteApply() {
    session.applyingRemote = true;
    remoteApplyEpoch++;
    return remoteApplyEpoch;
  }

  function finishRemoteApplyAfter(epoch, delay) {
    setTimeout(() => {
      if (epoch === remoteApplyEpoch) session.applyingRemote = false;
    }, delay);
  }

  function syncNumber(name, fallback) {
    const value = Number(CFG.sync && CFG.sync[name]);
    return Number.isFinite(value) ? value : fallback;
  }

  function syncDriftTolerance() {
    return Math.max(0.05, syncNumber('driftTolerance', 0.45));
  }

  function syncHardDrift() {
    return Math.max(syncDriftTolerance() + 0.5, syncNumber('hardDrift', 4));
  }

  function resetSyncPlaybackRate() {
    if (syncRateResetTimer !== null) clearTimeout(syncRateResetTimer);
    syncRateResetTimer = null;
    const video = player._video;
    if (video) { try { video.playbackRate = 1; } catch (error) { } }
  }

  function setSyncPlaybackRate(drift) {
    const video = player._video;
    if (!video) return;
    const maxAdjustment = 0.06;
    const adjustment = U.clamp(Number(drift) * 0.035, -maxAdjustment, maxAdjustment);
    const rate = 1 + adjustment;
    try { video.playbackRate = rate; } catch (error) { resetSyncPlaybackRate(); return; }

    if (syncRateResetTimer !== null) clearTimeout(syncRateResetTimer);
    const checkMs = syncNumber('driftCheckMs', 2000);
    const resetAfter = Math.max(6000, checkMs * 3);
    syncRateResetTimer = setTimeout(() => {
      syncRateResetTimer = null;
      if (player._video === video) { try { video.playbackRate = 1; } catch (error) { } }
    }, resetAfter);
  }

  function seekToSyncPosition(target, force) {
    const cooldown = Math.max(0, syncNumber('hardSeekCooldownMs', 8000));
    const now = Date.now();
    if (!force && lastSyncSeekAt && now - lastSyncSeekAt < cooldown) return false;
    resetSyncPlaybackRate();
    lastSyncSeekAt = now;
    player.seek(Math.max(0, Number(target) || 0));
    return true;
  }

  /** Smoothly correct active playback; large errors use a cooldown-protected seek. */
  function correctPlaybackDrift() {
    if (!player.isReady() || !player.canSync()) return;
    if (document.hidden || mediaBuffering || !st.playing || !player.isPlaying()) {
      resetSyncPlaybackRate();
      return;
    }

    const expected = expectedPos();
    const current = Number(player.getCurrentTime());
    const actual = Number.isFinite(current) ? current : 0;
    const drift = expected - actual;
    const abs = Math.abs(drift);
    session.pendingDrift = abs;

    if (abs <= syncDriftTolerance()) { resetSyncPlaybackRate(); return; }
    const hardThreshold = player._video ? syncHardDrift() : Math.min(syncHardDrift(), 2.5);
    const cooldown = Math.max(0, syncNumber('hardSeekCooldownMs', 8000));
    if (abs >= hardThreshold && (!lastSyncSeekAt || Date.now() - lastSyncSeekAt >= cooldown)) {
      seekToSyncPosition(expected, false);
      return;
    }
    /* HTML5 media supports fine-grained rate changes; avoid abrupt speed jumps. */
    setSyncPlaybackRate(drift);
  }

  /** Apply one authoritative room state without duplicate start-up seeks. */
  function applyState(s, opts) {
    opts = opts || {};
    if (!player.isReady()) return;

    const applyEpoch = beginRemoteApply();
    const expected = expectedPos();
    const current = Number(player.getCurrentTime());
    const actual = Number.isFinite(current) ? current : 0;
    const drift = expected - actual;
    const abs = Math.abs(drift);
    const canSync = player.canSync();
    const wasPlaying = player.isPlaying();
    session.pendingDrift = abs;

    if (s.playing) {
      if (canSync && opts.initial) seekToSyncPosition(expected, true);
      else if (canSync && !wasPlaying && abs > syncDriftTolerance()) seekToSyncPosition(expected, false);
      else if (wasPlaying) correctPlaybackDrift();
      if (!wasPlaying) player.play();
    } else {
      mediaBuffering = false;
      resetSyncPlaybackRate();
      if (wasPlaying) player.pause();
      if (canSync && (opts.initial || abs > 0.2)) player.seek(Math.max(0, expected));
    }

    updateProgressUI();
    updatePlayIcon();
    updateSyncBadge();
    finishRemoteApplyAfter(applyEpoch, 240);
  }

  function updateSyncBadge() {
    const d = session.pendingDrift || 0;
    /* تفاصيل الانحراف لا تُعرض باستمرار لتبقى الواجهة هادئة؛ تصحيحها يعمل في الخلفية. */
    if (el.statusBadge) {
      el.statusBadge.title = !player.isReady() ? 'حالة اتصال الغرفة' :
        (d <= syncDriftTolerance() ? 'المشاهدة متزامنة' : 'يُصحّح الانحراف تلقائياً (' + d.toFixed(1) + ' ث)');
    }
  }

  function usefulMediaTitle(raw) {
    const title = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title || /^(?:فيديو يوتيوب · [A-Za-z0-9_-]{11}|فيديو|ملف فيديو|يوتيوب|مشغّل مضمَّن|رابط خارجي|بث HLS|تيك توك|تويتش|كيك|رييلز إنستغرام)$/.test(title)) return '';
    return title;
  }

  function roomFavoriteItem(parsed, metadata) {
    if (!parsed || parsed.kind === 'youtube-playlist') return null;
    const url = String(parsed.src || st.url || '').trim();
    if (!url) return null;
    const meta = metadata || {};
    if (parsed.kind === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(String(parsed.id || ''))) {
      return {
        type: 'video', site: 'youtube', id: parsed.id,
        url: 'https://www.youtube.com/watch?v=' + parsed.id,
        title: usefulMediaTitle(meta.title) || usefulMediaTitle(session.videoTitle) || ('فيديو يوتيوب · ' + parsed.id),
        author: meta.author || '', thumbnail: meta.thumbnail || meta.thumb || (MediaPreview && MediaPreview.thumbnail(url)) || '',
        duration: Number(meta.duration) || 0, channelId: meta.channelId || '', channelUrl: meta.channelUrl || ''
      };
    }
    let site = 'external', id = '';
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com') || host === 'dai.ly') {
        site = 'dailymotion';
        const match = url.match(/(?:dailymotion\.com\/video\/|dai\.ly\/)([A-Za-z0-9]+)/i);
        id = match ? match[1] : '';
      }
    } catch (_) { return null; }
    return {
      type: 'video', site, id, url,
      title: usefulMediaTitle(session.videoTitle) || usefulMediaTitle(meta.title) || parsed.label || 'فيديو',
      author: meta.author || '', thumbnail: meta.thumbnail || meta.thumb || (MediaPreview && MediaPreview.thumbnail(url)) || '',
      duration: Number(meta.duration) || 0
    };
  }

  function paintRoomFavorite(saved) {
    const button = el.favoriteCurrentBtn;
    if (!button) return;
    const on = !!saved;
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', String(on));
    const label = on ? 'إزالة الفيديو الحالي من المفضّلة' : 'إضافة الفيديو الحالي إلى المفضّلة';
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
  }

  function updateFavoriteCurrentButton(parsed) {
    const button = el.favoriteCurrentBtn;
    if (!button) return;
    const item = roomFavoriteItem(parsed);
    const version = ++favoriteVideoVersion;
    button.disabled = !item;
    paintRoomFavorite(false);
    if (!item || !Favorites || typeof Favorites.list !== 'function') return;
    let key = '';
    try { key = Favorites.identity(item); } catch (_) { key = ''; }
    Favorites.list().then(items => {
      if (version !== favoriteVideoVersion || !key) return;
      paintRoomFavorite(items.some(saved => Favorites.identity(saved) === key));
    }).catch(() => { /* لا تُعطّل المشاهدة إن تعذّر جلب المفضّلة */ });
    if (parsed.kind === 'youtube' && MediaPreview && typeof MediaPreview.video === 'function') {
      MediaPreview.video(parsed.id).then(meta => {
        if (version !== favoriteVideoVersion || !meta) return;
        if (meta.title && !usefulMediaTitle(session.videoTitle)) session.videoTitle = meta.title;
      }).catch(() => { });
    }
  }

  async function toggleCurrentFavorite() {
    const button = el.favoriteCurrentBtn;
    const parsed = session.videoParsed;
    if (!button || !parsed || button.disabled) return;
    if (!Favorites || typeof Favorites.toggle !== 'function') {
      U.toast('خدمة المفضّلة غير متاحة — تحقق من ترحيل Supabase', 'error', 3000);
      return;
    }
    const version = favoriteVideoVersion;
    button.disabled = true;
    try {
      const url = String(parsed.src || st.url || '');
      let metadata = queueMetadata.get(url) || null;
      if (!metadata && MediaPreview) {
        if (parsed.kind === 'youtube' && typeof MediaPreview.video === 'function')
          metadata = await MediaPreview.video(parsed.id).catch(() => null);
        else if (typeof MediaPreview.describe === 'function')
          metadata = await MediaPreview.describe(url).catch(() => null);
      }
      if (version !== favoriteVideoVersion) return;
      const item = roomFavoriteItem(parsed, metadata);
      if (!item) return;
      const result = await Favorites.toggle(item);
      if (version !== favoriteVideoVersion) return;
      paintRoomFavorite(result.saved);
      U.toast(result.saved ? 'حُفظ الفيديو في مفضّلتك الشخصية فقط' : 'أُزيل الفيديو من مفضّلتك', 'success', 2400);
    } catch (error) {
      if (version === favoriteVideoVersion)
        U.toast(error && error.message ? error.message : 'تعذّر حفظ المفضّلة', 'error', 3200);
    } finally {
      if (version === favoriteVideoVersion) button.disabled = false;
    }
  }

  /* ============================== الفيديو ============================== */
  let videoLoadVersion = 0;
  async function loadVideo(parsed, opts) {
    opts = opts || {};
    if (!parsed) { renderPlayerPlaceholder('الرابط غير مدعوم'); return; }
    const version = ++videoLoadVersion;
    const loadApplyEpoch = beginRemoteApply();
    mediaBuffering = false;
    lastSyncSeekAt = 0;
    resetSyncPlaybackRate();
    clearAutoplayPrompt();
    session.localMiniPlayback = false;
    session.videoParsed = parsed;
    session.videoTitle = String(opts.title || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    updateMiniPlayerTitle();
    nativeIOSPlayer = isIOSDevice() && ['file', 'hls', 'youtube'].includes(parsed.kind);
    iosCustomSeek = isIOSDevice() && ['file', 'hls'].includes(parsed.kind);
    st.url = parsed.src;
    st.kind = parsed.kind;
    updateFavoriteCurrentButton(parsed);
    /* فيديو جديد → أخفِ طبقة «التالي» وأوقف أي معاينة سابقة */
    if (window.WTUpNext && window.WTUpNext.onVideoChanged) {
      try { window.WTUpNext.onVideoChanged(parsed); } catch (err) { console.error(err); }
    }

    try {
      const hideSiteControls = parsed.kind === 'embed' || (nativeIOSPlayer && !iosCustomSeek);
      el.ctrlbar.hidden = hideSiteControls;
      if (el.playPause) el.playPause.hidden = true;
      if (el.videoFullscreen) el.videoFullscreen.hidden = nativeIOSPlayer;
      el.player.classList.toggle('is-embed', parsed.kind === 'embed');
      el.player.classList.toggle('is-youtube', parsed.kind === 'youtube');
      el.player.classList.toggle('is-native-player', nativeIOSPlayer);
      if (el.stage) {
        el.stage.classList.toggle('is-ios-custom-seek', iosCustomSeek);
        el.stage.classList.remove('is-ios-native-fullscreen');
      }
      el.player.classList.remove('is-youtube-ended');
      pokeVideoUI();
      /* Keep Safari's inline controls for iPhone media; the room overlays the synchronized seek slider. */
      const loading = player.load(parsed, { autoplay: false, controls: nativeIOSPlayer });
      if (iosCustomSeek && player._video && !iosSeekRevealVideos.has(player._video)) {
        const inlineVideo = player._video;
        iosSeekRevealVideos.add(inlineVideo);
        inlineVideo.addEventListener('click', () => {
          if (iosCustomSeek && player._video === inlineVideo) pokeVideoUI();
        });
        inlineVideo.addEventListener('webkitbeginfullscreen', () => {
          if (player._video === inlineVideo && el.stage) el.stage.classList.add('is-ios-native-fullscreen');
        });
        inlineVideo.addEventListener('webkitendfullscreen', () => {
          if (player._video === inlineVideo && el.stage) el.stage.classList.remove('is-ios-native-fullscreen');
        });
      }
      updateProgressUI();
      await loading;
      if (version !== videoLoadVersion) return;
      if (el.placeholder) { el.placeholder.remove(); el.placeholder = null; }
      if (el.playPause) el.playPause.hidden = parsed.kind === 'embed' || nativeIOSPlayer;
      updateProgressUI();

      /* نقطة تطبيق واحدة بعد التحميل: لا نبدأ ثم نقفز مرتين إلى الموضع نفسه. */
      applyState(st, { initial: true });
      if (version === videoLoadVersion && st.playing && player.canSync() && !player.isPlaying()) {
        setTimeout(() => {
          if (version === videoLoadVersion && st.playing && player.isReady() && !player.isPlaying()) showAutoplayPrompt();
        }, 1200);
      }
      updatePlayIcon();
      updateSyncBadge();
    } catch (err) {
      if (version !== videoLoadVersion || (err && err.code === 'load-cancelled')) return;
      if (loadApplyEpoch === remoteApplyEpoch) session.applyingRemote = false;
      showVideoUI();
      updatePlayIcon();
    }
  }

  function renderPlayerPlaceholder(text) {
    if (el.player.querySelector('.player__placeholder')) return;
    const d = document.createElement('div');
    d.className = 'player__placeholder';
    d.innerHTML =
      '<span class="ic player__placeholder-icon">' + IC.html('film', 46) + '</span>' +
      '<p class="player__placeholder-text">' + (text
        ? U.esc(text)
        : 'لا يوجد فيديو في هذه الغرفة بعد.<br>أضف فيديو إلى قائمة التشغيل المشتركة لبدء المشاهدة معاً.') + '</p>';
    el.player.appendChild(d);
    el.placeholder = d;
  }

  function clearAutoplayPrompt() {
    if (session.autoplayPrompt) session.autoplayPrompt.remove();
    session.autoplayPrompt = null;
    session.autoplayBlocked = false;
  }

  function showAutoplayPrompt() {
    if (session.autoplayBlocked || !st.playing || !player.isReady() || !player.canSync()) return;
    session.autoplayBlocked = true;
    const ov = document.createElement('div');
    session.autoplayPrompt = ov;
    ov.className = 'player__overlay player__overlay--autoplay';
    ov.innerHTML =
      '<div class="player__overlay-box">' +
      '<button type="button" class="btn btn--primary btn--lg" id="unblockPlay">' + IC.html('play', 19) + ' اضغط للتشغيل</button>' +
      '<p class="player__overlay-text">متصفحك يمنع التشغيل التلقائي — اضغط الزر لتلتحق بالجميع.</p>' +
      '</div>';
    el.player.appendChild(ov);
    ov.querySelector('#unblockPlay').addEventListener('click', (e) => {
      e.stopPropagation();
      clearAutoplayPrompt();
      if (!st.playing) return;
      player.seek(expectedPos());
      player.play();
      /* السماح المحلي بالتشغيل ليس أمراً جديداً للغرفة، خصوصاً للمشاهد. */
      updatePlayIcon();
    });
  }

  /* ============================== الحلقات الدورية ============================== */
  function startLoops() {
    /* 1) رفع الحالة إلى قاعدة بيانات الغرفة كل 5 ثوانٍ
          — يستطيع كل مشارك التحكم، لكن كاتب الحالة الأخير يحفظها دورياً
          لتفادي تصادم الكتابات؛ وإن صمت/خرج يتولاها مشارك آخر بعد مهلة */
    clearInterval(session._persistTimer);
    const persistMs = (CFG.sync && CFG.sync.persistMs) || 5000;
    session._persistTimer = setInterval(() => {
      if (!session.ready || !session.transport || !canControl() || session.localMiniPlayback) return;
      if (!player.isReady()) return;
      const mine = !st.updatedBy || st.updatedBy === session.clientId;
      const lastRemote = session.lastRemoteAt || session.lastAppliedAt || 0;
      if (mine || Date.now() - lastRemote > persistMs * 2.5) publish({ persist: true });
    }, persistMs);

    /* 2) نبضة الحضور (المنضمون الحقيقيون) */
    clearInterval(session._pingTimer);
    const presenceMs = (CFG.room && CFG.room.presenceMs) || 3000;
    session._pingTimer = setInterval(() => { pingPresence(false); pruneMembers(); }, presenceMs);

    /* 3) تحديث الواجهة كل 500ms */
    clearInterval(session._uiTimer);
    session._uiTimer = setInterval(() => {
      if (!session.ready) return;
      updateProgressUI();
      updatePlayIcon();
      updateSyncBadge();
    }, 500);

    /* 4) تصحيح الانحراف باستمرار (حتى لو لم تصل حالة جديدة) */
    clearInterval(session._driftTimer);
    session._driftTimer = setInterval(() => {
      if (!session.ready) return;
      correctPlaybackDrift();
    }, (CFG.sync && CFG.sync.driftCheckMs) || 2000);
  }

  /* ============================== الحضور (المنضمون الحقيقيون) ============================== */
  function addMember(id, name, extra) {
    if (!id) return;
    const prev = session.members[id];
    const now = Date.now();
    session.members[id] = Object.assign({
      id, name: name || 'زائر', host: false, me: false, role: session.roles[id] || 'viewer',
      lastSeen: now, joined: prev ? prev.joined : now, typing: !!session.typingNames[id]
    }, prev || {}, extra || {}, { lastSeen: now });
    if (session.roles[id]) session.members[id].role = session.roles[id];
    renderMembers();
  }

  function removeMember(id) {
    const m = session.members[id];
    if (!m) return;
    const wasTyping = forgetTyping(id);
    delete session.members[id];
    if (wasTyping) renderTyping();
    else renderMembers();
    if (!m.me) sysMessage(m.name + ' غادر الغرفة');
  }

  function handlePresence(p) {
    if (!p) return;
    if (p.left || p.type === 'leave') return removeMember(p.clientId);
    const extra = { host: !!p.host, role: p.role || session.roles[p.clientId] || 'viewer', typing: !!p.typing };
    const userKey = p.userKey || p.user_key;
    if (userKey) extra.userKey = userKey;
    addMember(p.clientId, p.name, extra);
  }

  function mergeMembers(list) {
    const seen = {};
    list.forEach(m => {
      if (!m || !(m.id || m.client_id)) return;
      const id = m.id || m.client_id;
      seen[id] = 1;
      const extra = { host: !!m.host, role: m.role || session.roles[id] || 'viewer' };
      const userKey = m.userKey || m.user_key;
      if (userKey) extra.userKey = userKey;
      addMember(id, m.name || m.display_name, extra);
    });
    Object.keys(session.members).forEach(id => {
      if (!seen[id] && !session.members[id].me) delete session.members[id];
    });
    renderMembers();
  }

  function updateRoles(rows) {
    if (!Array.isArray(rows)) return;
    const roles = {};
    rows.forEach(row => {
      if (!row) return;
      const id = row.client_id || row.clientId || row.id;
      if (id) roles[id] = row.role || 'viewer';
    });
    session.roles = roles;
    Object.values(session.members).forEach(m => {
      m.role = roles[m.id] || 'viewer';
      const row = rows.find(item => item && (item.client_id || item.clientId || item.id) === m.id);
      if (row) m.userKey = row.userKey || row.user_key || m.userKey || null;
    });
    /* في وضع العرض نثبّت دور المنشئ: لا أحد آخر في الغرفة ليقود المشاهدة */
    const role = demoMode ? 'owner' : roles[session.clientId];
    if (role) {
      session.role = role;
      session.isOwner = role === 'owner';
      updateControlAccess();
    }
    renderMembers();
  }

  async function changeMemberRole(clientIds, role) {
    if (!canManageRoles() || !session.transport || typeof session.transport.setMemberRole !== 'function') {
      U.toast('إدارة المنظّمين متاحة لمنشئ الغرفة فقط', 'warn');
      return;
    }
    const targets = Array.from(new Set((Array.isArray(clientIds) ? clientIds : [clientIds]).filter(Boolean)));
    try {
      const results = await Promise.all(targets.map(id => session.transport.setMemberRole(id, role)));
      results.forEach(result => {
        if (Array.isArray(result)) updateRoles(result);
        else if (result && Array.isArray(result.members)) updateRoles(result.members);
      });
      U.toast(role === 'organizer' ? 'تمت إضافة المنظّم' : 'تمت إزالة صلاحية المنظّم', 'success', 2200);
    } catch (err) {
      U.toast('تعذّر تحديث الصلاحية — تحقق من الاتصال ثم أعد المحاولة', 'error', 3500);
    }
  }

  function memberIdentity(m) {
    return String((m && (m.userKey || m.user_key)) || (m && m.id) || '');
  }

  function renderMemberCard(m, allowActions) {
    const role = m.role || session.roles[m.id] || 'viewer';
    const targets = Array.isArray(m.clientIds) && m.clientIds.length ? m.clientIds : [m.id];
    const cls = ['member-card'];
    if (m.me) cls.push('is-me');
    if (role === 'owner') cls.push('is-owner');
    else if (role === 'organizer') cls.push('is-organizer');
    const action = allowActions && canManageRoles() && !m.me && role !== 'owner'
      ? '<button class="member-role-btn" type="button" data-client-id="' + U.esc(m.id) + '" data-client-ids="' + U.esc(JSON.stringify(targets)) + '" data-set-role="' + (role === 'organizer' ? 'viewer' : 'organizer') + '" aria-label="' + (role === 'organizer' ? 'إزالة المنظّم' : 'تعيين منظّم') + '">' +
        IC.html(role === 'organizer' ? 'user' : 'userPlus', 15) + '<span>' + (role === 'organizer' ? 'إزالة' : 'منظّم') + '</span></button>'
      : '';
    return '<div class="' + cls.join(' ') + '" title="' + U.esc(m.name) + '">' +
      '<span class="member-card__av" style="background:' + U.colorFor(m.name) + '">' + U.esc(U.initials(m.name)) + '</span>' +
      '<span class="member-card__body"><span class="member-card__name">' + U.esc(m.name) + (m.me ? ' (أنت)' : '') + '</span>' +
      '<span class="member-card__meta">' + U.esc(roleName(role)) + (m.typing ? ' · يكتب…' : '') + '</span></span>' +
      (role === 'owner' ? '<span class="member-card__role" title="منشئ الغرفة">' + IC.html('crown', 15) + '</span>' :
        role === 'organizer' ? '<span class="member-card__role" title="منظّم">' + IC.html('shield', 15) + '</span>' : '') + action +
      '</div>';
  }

  function renderMembers() {
    const people = new Map();
    Object.values(session.members).forEach(m => {
      m.role = session.roles[m.id] || m.role || 'viewer';
      const key = memberIdentity(m);
      let person = people.get(key);
      if (!person) {
        people.set(key, Object.assign({}, m, { clientIds: [m.id] }));
        return;
      }
      if (!person.clientIds.includes(m.id)) person.clientIds.push(m.id);
      const wasMe = person.me, wasHost = person.host, wasTyping = person.typing;
      const rank = role => role === 'owner' ? 0 : role === 'organizer' ? 1 : 2;
      if (rank(m.role) < rank(person.role) || (m.role === person.role && (m.lastSeen || 0) > (person.lastSeen || 0))) {
        const ids = person.clientIds;
        person = Object.assign(person, m, { clientIds: ids });
        people.set(key, person);
      }
      person.me = wasMe || m.me;
      person.host = wasHost || m.host;
      person.typing = wasTyping || m.typing;
      person.lastSeen = Math.max(person.lastSeen || 0, m.lastSeen || 0);
    });
    const list = Array.from(people.values()).sort((a, b) => {
      const rank = x => x.role === 'owner' ? 0 : x.role === 'organizer' ? 1 : 2;
      return rank(a) - rank(b) || (Number(b.me) - Number(a.me)) || (Number(b.host) - Number(a.host)) || (a.joined - b.joined);
    });
    const organizers = list.filter(m => m.role === 'owner' || m.role === 'organizer');

    el.membersList.innerHTML = list.length
      ? list.map(m => renderMemberCard(m, true)).join('')
      : '<div class="members-empty">لا يوجد مشاركون الآن — انسخ الرابط وشاركه</div>';
    el.organizerList.innerHTML = organizers.length
      ? organizers.map(m => renderMemberCard(m, false)).join('')
      : '';
    el.organizerEmpty.hidden = organizers.length > 1 || (organizers.length === 1 && organizers[0].role === 'organizer');
    el.organizerCount.textContent = String(organizers.filter(m => m.role === 'organizer').length);
    el.membersCount.textContent = String(list.length);
    el.sideMembersCount.textContent = String(list.length);

    el.membersList.querySelectorAll('[data-set-role]').forEach(btn => {
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        let clientIds = [];
        try { clientIds = JSON.parse(btn.getAttribute('data-client-ids') || '[]'); } catch (_) { clientIds = []; }
        if (!clientIds.length) clientIds = [btn.getAttribute('data-client-id') || (btn.dataset && (btn.dataset.clientId || btn.dataset['client-id']))];
        changeMemberRole(clientIds,
          btn.getAttribute('data-set-role') || (btn.dataset && (btn.dataset.setRole || btn.dataset['set-role'])));
      });
    });
  }

  function pingPresence(first) {
    if (session.leaving) return;
    const t = session.transport;
    const localUserKey = t && t.kind === 'local' && session.userId ? 'local:' + session.userId : '';
    const selfPresence = { me: true, host: st.updatedBy === session.clientId };
    if (localUserKey) selfPresence.userKey = localUserKey;
    addMember(session.clientId, session.name, selfPresence);
    if (!t || !session.ready) return;
    const payload = {
      type: 'presence', clientId: session.clientId, name: session.name,
      host: st.updatedBy === session.clientId, ts: Date.now()
    };
    if (localUserKey) payload.userKey = localUserKey;
    if (t.kind === 'ws' && t._send) t._send(payload);
    else if (t.kind === 'supabase') supabasePing(t);
    else if (t.kind === 'local' && t._bc) t._bc(payload);
  }

  function supabasePing(t) {
    if (!t._fetch) return;
    t.emit('presence', { clientId: session.clientId, name: session.name, host: st.updatedBy === session.clientId });
    t._fetch('/rest/v1/presence', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates' },
      body: {
        room_id: roomId,
        client_id: session.clientId,
        name: String(session.name || 'زائر').slice(0, 30),
        is_host: st.updatedBy === session.clientId,
        last_seen: new Date().toISOString()
      }
    }).then(() => fetchPresenceList(t)).catch(() => { /* الجدول اختياري */ });
  }

  function fetchPresenceList(t) {
    t._fetch('/rest/v1/presence?room_id=eq.' + encodeURIComponent(roomId) + '&select=*&order=last_seen.desc&limit=40')
      .then(rows => {
        if (!Array.isArray(rows)) return;
        const now = Date.now();
        rows.forEach(r => {
          if (now - (Date.parse(r.last_seen) || 0) > 15000) return;
          const extra = { host: !!r.is_host };
          const userKey = r.user_key || r.userKey;
          if (userKey) extra.userKey = userKey;
          addMember(r.client_id, r.name, extra);
        });
      }).catch(() => { });
  }

  function pruneMembers() {
    const now = Date.now();
    let changed = false;
    Object.values(session.members).forEach(m => {
      const timeout = (CFG.room && CFG.room.presenceTimeoutMs) || 12000;
      if (!m.me && now - m.lastSeen > timeout) { delete session.members[m.id]; changed = true; }
    });
    if (changed) renderMembers();
  }

  /* ============================== الرسائل ==============================
     • بطاقة صغيرة بأسلوب مسنجر: النص والوقت فقط بلا اسم وبلا أيقونة تفاعل داخل الفقاعة.
     • السحب على رسالة ← الرد عليها · الضغط المطوّل (أو زر الفأرة الأيمن) ← تفاعل بالإيموجي/رد/تعديل/حذف.
     • الحذف يترك مكان الرسالة بنص «محذوفة»، والتعديل يحدثها في مكانها.
     • الرد/التعديل/الحذف والتفاعلات تُزامَن عبر غلاف JSON مدمج في نص الرسالة
       (يعمل مع أي ناقل: WebSocket أو Supabase أو محلي) دون تغيير الجداول.
     ==================================================================== */

  /* غلاف البيانات التعريفي: \u0001 + JSON — يحمل المعرف والاقتباس والتعديل والتفاعل */
  const CHAT_MARK = '\u0001';
  const CHAT_REACTIONS = Array.from(new Set(
    (CFG.chat && Array.isArray(CFG.chat.reactions) ? CFG.chat.reactions : ['👍', '❤️', '😂', '😮', '🔥', '👏', '🍿'])
      .filter(emoji => typeof emoji === 'string' && emoji.length > 0 && emoji.length <= 32)
  )).slice(0, 14);
  /* Hold reactions delivered before their message; bounded like the visible history. */
  const pendingReactions = new Map();
  function encodeChatText(text, meta) {
    if (!meta) return String(text == null ? '' : text);
    try {
      return CHAT_MARK + JSON.stringify(Object.assign({ t: String(text == null ? '' : text) }, meta));
    } catch (e) { return String(text == null ? '' : text); }
  }

  /** قائمة الوسائط داخل غلاف الرسالة (قد تكون واحدة أو عدة) */
  function mediaListOf(raw) {
    if (!raw || !Media || typeof Media.mediaList !== 'function') return [];
    try { return Media.mediaList(raw) || []; } catch (e) { return []; }
  }

  function decodeChatText(raw) {
    const s = String(raw == null ? '' : raw);
    if (s.charAt(0) === CHAT_MARK) {
      try {
        const o = JSON.parse(s.slice(1)) || {};
        return {
          ok: true,
          text: String(o.t || ''),
          cid: String(o.c || ''),
          reply: o.r ? { name: String(o.r.n || ''), text: String(o.r.t || '') } : null,
          next: o.n != null ? String(o.n) : '',
          media: mediaListOf(o.m),
          action: o.a === 'reaction' ? 'reaction' : '',
          reaction: typeof o.e === 'string' && typeof o.u === 'string'
            ? { emoji: o.e, actor: o.u, version: o.v } : null,
          /* الغلاف الخام كما هو — تُقرأ منه أنواع الأحداث القديمة (مزاج/لحظة/…) */
          meta: o
        };
      } catch (e) {
        /* ليس غلافاً — نسقط العلامة ونتعامل معه كنص عادي */
        return { ok: false, text: s.slice(1), cid: '', reply: null, next: '', media: [], meta: null };
      }
    }
    return { ok: false, text: s, cid: '', reply: null, next: '', media: [], meta: null };
  }

  /* ربط المعاينة المحلية بالرابط المرفوع لنفس الجلسة (احتياط فوري للعرض) */
  const localMediaPreviews = new Map();

  /** وسائط من عمود قاعدة البيانات (media_url) حين لا تحمل الرسالة غلافاً */
  function mediaFromMessage(m) {
    if (!m || !m.media || !m.media.url) return [];
    if (!Media || typeof Media.normalizeMedia !== 'function') return [];
    if (m.media.meta && typeof Media.mediaList === 'function') {
      const list = Media.mediaList(m.media.meta);
      if (list && list.length) return list;
    }
    const one = Media.normalizeMedia({ u: m.media.url, k: m.media.type || '' });
    return one ? [one] : [];
  }

  /* أنواع رسائل كانت تحملها وحدة الميزات المحذوفة (features.js) */
  const FEATURE_KINDS = ['mood', 'note', 'note-del', 'pin', 'vote'];

  function addChatMessage(m, opts) {
    opts = opts || {};
    if (!m) return;

    const d = decodeChatText(m.text);
    /* The envelope also identifies reactions on legacy tables without a kind column. */
    if (m.kind === 'reaction' || d.action === 'reaction') return applyMessageReaction(m);
    if (m.kind === 'edit' || m.kind === 'del') return applyChatAction(m, m.kind);
    /* أحداث الميزات (مزاج/لحظة/ملاحظة/تصويت): أُزيلت وحدة الميزات كلها، لكن
       متصفحاً لم يُحدَّث بعد قد يرسلها من غرفة مشتركة. نُسقطها بهدوء بدل رسم
       فقاعة فارغة (نصّها الأصلي فارغ لأن الحمولة كلها في الغلاف). */
    if (FEATURE_KINDS.indexOf(m.kind) >= 0 || FEATURE_KINDS.indexOf(d && d.action) >= 0) return null;

    const text = d.text;
    const cid = d.cid || String(m.id || '') || U.uid('m');
    /* BroadcastChannel + storage, Realtime + polling, or reconnect history may repeat a message. */
    const existing = Array.from(el.chatBody.children).find(child => child.dataset && child.dataset.cid === cid);
    if (existing) return existing;
    if (el.chatEmpty) el.chatEmpty.style.display = 'none';

    const mine = !!opts.mine || m.client === session.clientId;
    const row = document.createElement('div');

    if (m.kind === 'system' || opts.system) {
      row.className = 'msg msg--system';
      row.innerHTML = '<div class="msg__bubble">' + U.esc(text || '') + '</div>';
    } else {
      /* Legacy kind=react messages also use the ordinary sender-aligned bubble. */
      const media = (d.media && d.media.length) ? d.media : mediaFromMessage(m);
      const hasMedia = media.length > 0;
      const hasText = !!String(text || '').trim();
      row.className = 'msg' + (mine ? ' msg--me' : '') +
        (hasMedia ? ' msg--media' + (!hasText ? ' msg--media-only' : '') + (media.length > 1 ? ' msg--media-grid' : '') : '');
      const color = U.colorFor(m.name || '?');
      row.innerHTML =
        '<span class="msg__avatar" style="background:' + color + '" title="' + U.esc(m.name || 'زائر') + '">' + U.esc(U.initials(m.name)) + '</span>' +
        '<div class="msg__bubble">' +
        (d.reply ? '<div class="msg__quote">' +
          '<span class="msg__quote-name">' + U.esc(d.reply.name) + '</span>' +
          '<span class="msg__quote-text">' + U.esc(d.reply.text) + '</span></div>' : '') +
        (hasText ? '<p class="msg__text">' + U.linkify(U.esc(text || '')) + '</p>' : '') +
        '<p class="msg__meta">' +
        '<span class="msg__time">' + U.fmtClock(m.ts || Date.now()) + '</span>' +
        '</p>' +
        '</div>';
      /* بيانات المطابقة للرد/التعديل/الحذف (محلياً وعن بُعد) */
      row.dataset.cid = cid;
      row.dataset.client = String(m.client || m.sender || '');
      row.dataset.text = text;
      row.dataset.name = String(m.name || '');
      row._reactions = new Map();
      /* الوسائط: بطاقات داخل الفقاعة + فهرسها للعارض المكبّر */
      if (hasMedia) {
        row._media = media;
        row.dataset.media = '1';
        row.dataset.mediaCount = String(media.length);
        const bubble = row.querySelector('.msg__bubble');
        /* تُدرَج البطاقة قبل النص (أو قبل الوقت إن لم يكن نص) */
        const anchor = bubble && bubble.querySelector
          ? (bubble.querySelector('.msg__text') || bubble.querySelector('.msg__meta')) : null;
        media.forEach((item) => {
          if (!Media || typeof Media.renderCard !== 'function') return;
          const card = Media.renderCard(item, {
            onExpand: () => openMediaViewer(item),
            preview: localMediaPreviews.get(item.u) || ''
          });
          if (!card) return;
          if (bubble && bubble.insertBefore) bubble.insertBefore(card, anchor);
          else row.appendChild(card);
        });
      }
    }

    const followLatest = el.chatBody.scrollHeight - el.chatBody.scrollTop - el.chatBody.clientHeight < 80;
    el.chatBody.appendChild(row);
    if (row._reactions && pendingReactions.has(cid)) {
      row._reactions = pendingReactions.get(cid);
      pendingReactions.delete(cid);
      renderMessageReactions(row);
    }
    if (window.WTIcons && window.WTIcons.apply) window.WTIcons.apply(row);
    const limit = (CFG.chat && CFG.chat.historyLimit) || 200;
    while (el.chatBody.children.length > limit) el.chatBody.removeChild(el.chatBody.firstChild);

    if (!opts.silent && followLatest) scrollChat(true);
    updateChatCount();
    return row;
  }

  /* العثور على صف رسالة بمعرفها أو بمطابقة (المرسل + النص الأصلي) */
  function findMsgRow(cid, client, origText) {
    const kids = el.chatBody.children || [];
    let fallback = null;
    for (let i = kids.length - 1; i >= 0; i--) {
      const row = kids[i];
      if (!row || !row.dataset || row.dataset.text === undefined) continue;
      if (row.classList && row.classList.contains('msg--deleted')) continue;
      if (cid && row.dataset.cid === String(cid)) return row;
      if (!fallback && row.dataset.client === String(client || '') &&
        row.dataset.text === String(origText == null ? '' : origText)) fallback = row;
    }
    return fallback;
  }

  function canReactToMessage(row) {
    return !!(row && row.parentNode === el.chatBody && row.dataset && row.dataset.cid &&
      !row.classList.contains('msg--system') && !row.classList.contains('msg--deleted'));
  }

  function renderMessageReactions(row) {
    const followLatest = el.chatBody.scrollHeight - el.chatBody.scrollTop - el.chatBody.clientHeight < 80;
    let group = row.querySelector('.msg__reactions');
    const totals = new Map();
    row._reactions.forEach((reaction, actor) => {
      if (!reaction.emoji) return;
      if (!totals.has(reaction.emoji)) totals.set(reaction.emoji, { names: [], mine: false });
      const total = totals.get(reaction.emoji);
      total.names.push(actor === session.clientId ? 'أنت' : reaction.name);
      if (actor === session.clientId) total.mine = true;
    });
    if (!totals.size) {
      if (group) group.remove();
    } else {
      if (!group) {
        group = document.createElement('div');
        group.className = 'msg__reactions';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'تفاعلات الرسالة');
        row.querySelector('.msg__bubble').appendChild(group);
      }
      group.innerHTML = '';
      CHAT_REACTIONS.forEach(emoji => {
        const total = totals.get(emoji);
        if (!total) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'msg__reaction';
        button.dataset.emoji = emoji;
        button.textContent = emoji + ' ' + total.names.length;
        button.setAttribute('aria-pressed', String(total.mine));
        button.setAttribute('aria-label', emoji + '، ' + total.names.length + ' تفاعل' + (total.mine ? '، إلغاء تفاعلك' : '، إضافة تفاعلك'));
        button.setAttribute('title', total.names.join('، '));
        button.addEventListener('click', () => toggleMessageReaction(row, emoji));
        group.appendChild(button);
      });
    }
    if (followLatest) scrollChat(true);
  }

  function applyMessageReaction(m) {
    const d = decodeChatText(m.text);
    const reaction = d.reaction;
    const actor = String(m.client || m.sender || (reaction && reaction.actor) || '');
    if (!d.cid || d.cid.length > 120 || !reaction || !actor || actor.length > 120 ||
      reaction.actor !== actor || !Number.isSafeInteger(reaction.version) || reaction.version < 1 ||
      (reaction.emoji !== '' && !CHAT_REACTIONS.includes(reaction.emoji))) return null;
    const row = Array.from(el.chatBody.children).find(child => child.dataset && child.dataset.cid === d.cid);
    if (row && !canReactToMessage(row)) return null;
    let state = row ? row._reactions : pendingReactions.get(d.cid);
    if (!state) {
      state = new Map();
      pendingReactions.set(d.cid, state);
      const limit = (CFG.chat && CFG.chat.historyLimit) || 200;
      while (pendingReactions.size > limit) pendingReactions.delete(pendingReactions.keys().next().value);
    }
    const previous = state.get(actor);
    /* Explicit set/remove plus a per-actor version makes replay/dual delivery idempotent. */
    if (previous && previous.version >= reaction.version) return row || null;
    state.set(actor, { emoji: reaction.emoji, version: reaction.version, name: String(m.name || 'زائر').slice(0, 30) });
    if (row) renderMessageReactions(row);
    return row || null;
  }

  function toggleMessageReaction(row, emoji) {
    if (!canReactToMessage(row) || !CHAT_REACTIONS.includes(emoji)) return false;
    if (!session.ready || !session.transport) {
      U.toast('لم يكتمل الاتصال بعد — حاول بعد ثانية', 'warn');
      return false;
    }
    const previous = row._reactions.get(session.clientId);
    const version = Math.max(Date.now(), previous ? previous.version + 1 : 1);
    const wire = encodeChatText('', {
      a: 'reaction', c: row.dataset.cid, u: session.clientId,
      e: previous && previous.emoji === emoji ? '' : emoji, v: version
    });
    const message = { name: session.name, text: wire, kind: 'reaction', client: session.clientId, ts: Date.now() };
    session.transport.sendChat(message);
    rememberChatSend(wire, message.kind, message.ts);
    applyMessageReaction(message);
    return true;
  }

  function markEdited(row) {
    if (!row || (row.classList && row.classList.contains('msg--edited'))) return;
    if (row.classList) row.classList.add('msg--edited');
    const meta = row.querySelector('.msg__meta');
    if (meta && !meta.querySelector('.msg__edited')) {
      const s = document.createElement('span');
      s.className = 'msg__edited';
      s.textContent = 'تم التعديل';
      meta.appendChild(s);
    }
  }

  function markDeleted(row) {
    if (!row || !row.classList) return;
    row.classList.add('msg--deleted');
    row.classList.remove('msg--edited');
    const reactions = row.querySelector('.msg__reactions');
    if (reactions) reactions.remove();
    if (row._reactions) row._reactions.clear();
    if (session.msgMenu && session.msgMenu._row === row) hideMsgMenu();
    const quote = row.querySelector('.msg__quote');
    if (quote) quote.remove();
    const media = row.querySelector('.msg-media');
    if (media) media.remove();
    const textEl = row.querySelector('.msg__text');
    if (textEl) {
      textEl.className = 'msg__text msg__text--gone';
      textEl.textContent = 'محذوفة';
    }
    const ed = row.querySelector('.msg__edited');
    if (ed) ed.remove();
    if (row.dataset) row.dataset.text = '';
    if (row._media) row._media = [];
  }

  function applyEditToRow(row, next) {
    const textEl = row.querySelector('.msg__text');
    if (textEl) textEl.innerHTML = U.linkify(U.esc(next));
    if (row.dataset) row.dataset.text = next;
    markEdited(row);
  }

  function applyChatAction(m, kind) {
    const d = decodeChatText(m.text);
    const row = findMsgRow(d.cid, m.client || m.sender, d.text);
    if (!row) return null;
    if (kind === 'edit') { if (d.next) applyEditToRow(row, d.next); }
    else markDeleted(row);
    return row;
  }

  function sysMessage(text) {
    addChatMessage({ text, kind: 'system', ts: Date.now(), name: 'النظام' }, { system: true });
  }

  // The four-row window is sized in CSS, not by message length; older rows stay scrollable.
  function scrollChat(force) {
    const b = el.chatBody;
    const near = b.scrollHeight - b.scrollTop - b.clientHeight < 180;
    if (near || force) b.scrollTop = b.scrollHeight;
  }

  function updateChatCount() {
    const n = el.chatBody.querySelectorAll('.msg:not(.msg--system)').length;
    el.chatCount.textContent = n + (n === 1 ? ' رسالة' : ' رسائل');
  }

  /* زر «تحديث الرسائل» بجانب زر المسح: يعيد جلب أحدث الرسائل من السيرفر
     (addChatMessage يتجاهل المكرر بالمعرف، فيُستعاد ما مُسح محلياً فقط) */
  let refreshingChat = false;
  async function refreshChat() {
    if (refreshingChat) return { added: 0 };
    if (!session.ready || !session.transport) {
      U.toast('لم يكتمل الاتصال بعد — حاول بعد ثانية', 'warn');
      return { added: 0 };
    }
    refreshingChat = true;
    if (el.refreshChatBtn) {
      el.refreshChatBtn.classList.add('is-spinning');
      el.refreshChatBtn.disabled = true;
    }
    try {
      const t = session.transport;
      const before = el.chatBody.querySelectorAll('.msg:not(.msg--system)').length;
      if (t.kind === 'supabase' && typeof t._fetch === 'function') {
        /* نفس استعلام الدخول: أحدث 100 رسالة ثم نعرضها بالترتيب */
        const rows = await t._fetch('/rest/v1/messages?room_id=eq.' + encodeURIComponent(roomId) +
          '&select=*&order=id.desc&limit=100');
        const list = Array.isArray(rows) ? rows.slice().reverse() : [];
        const readText = (window.WTTransport && window.WTTransport.msgText) ||
          ((r) => (r && (r.body || r.text || r.message || r.content || r.msg)) || '');
        list.forEach(r => {
          const n = +r.id;
          if (Number.isFinite(n) && n > (t._lastMsgId || 0)) t._lastMsgId = n;
          if (typeof t._learnMessageField === 'function') t._learnMessageField(r);
          addChatMessage({
            id: String(r.id), name: r.name, text: readText(r),
            ts: Date.parse(r.created_at) || Date.now(), kind: r.kind || 'chat', client: r.client_id || null,
            media: r.media_url ? { url: r.media_url, type: r.media_type || '', meta: r.media_meta || null } : null
          }, { silent: true });
        });
        t._msgsReady = true;
        if (typeof t._pollOnce === 'function') { try { await t._pollOnce(); } catch (e) { } }
      } else if (t.kind === 'local' && t._msgsKey) {
        const saved = U.store.get(t._msgsKey, []);
        (Array.isArray(saved) ? saved : []).forEach(m => addChatMessage(m, { silent: true }));
      } else if (t.kind === 'ws') {
        /* سيرفر Java يدفع الرسائل لحظياً ولا يوفّر أرشيفاً — لا شيء إضافي يُجلب */
      }
      const after = el.chatBody.querySelectorAll('.msg:not(.msg--system)').length;
      const added = Math.max(0, after - before);
      updateChatCount();
      scrollChat(true);
      U.toast(added > 0 ? 'تم تحديث الرسائل (' + added + ' جديدة)' : 'الرسائل محدّثة — لا جديد', 'success', 2200);
      return { added };
    } catch (err) {
      U.toast('تعذّر تحديث الرسائل — تحقق من الاتصال ثم أعد المحاولة', 'error', 3000);
      return { added: 0 };
    } finally {
      refreshingChat = false;
      if (el.refreshChatBtn) {
        el.refreshChatBtn.classList.remove('is-spinning');
        el.refreshChatBtn.disabled = false;
      }
    }
  }

  /* لا تُعدّ الرسائل مقروءة إلا عندما تكون لوحة المحادثة مفتوحة والنافذة مرئية. */
  function isChatVisible() { return !!(session.chatOpen && !document.hidden); }

  function updateMessagesBadge() {
    const count = session.unread > 99 ? '99+' : String(session.unread);
    [el.messagesCount, el.chatFabCount].forEach((badge) => {
      if (!badge) return;
      badge.hidden = session.unread === 0;
      badge.textContent = count;
    });
  }

  function rememberChatSend(wire, kind, now) {
    session.recentSent[wire + '|' + kind] = now;
    session.recentSent[wire] = now;
    setTimeout(() => { delete session.recentSent[wire + '|' + kind]; delete session.recentSent[wire]; }, 15000);
  }

  function sendMessage(text, kind, media) {
    if (kind === 'react') kind = 'chat';
    text = String(text || '').trim();
    const mediaItems = mediaListOf(media);
    if (!text && !mediaItems.length) return false;
    if (!session.ready) { U.toast('لم يكتمل الاتصال بعد — حاول بعد ثانية', 'warn'); return false; }

    const now = Date.now();
    if (now - session.lastChatSend < ((CFG.chat && CFG.chat.cooldownMs) || 400)) {
      U.toast('على مهلك', 'warn', 1300); return false;
    }
    session.lastChatSend = now;

    const maxLen = (CFG.chat && CFG.chat.maxLength) || 600;
    /* الوسائط تُغلَّف مع النص، والغلاف محدود بـ 1000 محرف في التخزين */
    const packed = (Media && typeof Media.packMedia === 'function') ? Media.packMedia(mediaItems) : null;
    const budget = packed && Media.textBudget ? Media.textBudget(packed) : maxLen;
    const body = text.slice(0, Math.max(0, Math.min(maxLen, budget)));
    const cid = U.uid('m');
    const isChat = !kind || kind === 'chat';

    /* غلاف الرسالة: المعرف + اقتباس الرد + الوسائط — يُفكَّك لدى كل مستقبل */
    let meta = null, reply = null;
    if (isChat) {
      meta = { c: cid };
      if (session.replyTo) {
        reply = { name: session.replyTo.name || '', text: String(session.replyTo.text || '').slice(0, 120) };
        meta.r = { n: reply.name, t: reply.text };
      }
      if (packed) meta.m = packed;
    }
    const wire = encodeChatText(body, meta);
    const msg = {
      id: cid, client: session.clientId, name: session.name,
      text: wire, ts: now, kind: kind || 'chat'
    };
    if (reply) msg.reply = reply;
    /* الرابط يُرسل إلى قاعدة البيانات مع الرسالة (عمود media_url) */
    if (packed && mediaItems.length) {
      msg.media = { url: mediaItems[0].u, type: mediaItems[0].k, meta: mediaItems };
    }
    session.transport.sendChat({
      name: msg.name, text: wire, kind: msg.kind, client: session.clientId, media: msg.media || null
    });
    rememberChatSend(wire, msg.kind, now);
    addChatMessage(msg, { mine: true });
    if (isChat) clearComposer();
    scrollChat(true);
    return true;
  }

  /* ============================== الرد والتعديل والحذف ============================== */
  function setComposerBar() {
    const bar = el.composerBar;
    if (!bar) return;
    if (session.editing) {
      bar.hidden = false;
      bar.dataset.mode = 'edit';
      if (el.composerBarLabel) el.composerBarLabel.textContent = 'تعديل الرسالة';
      if (el.composerBarText) el.composerBarText.textContent = session.editing.orig;
    } else if (session.replyTo) {
      bar.hidden = false;
      bar.dataset.mode = 'reply';
      if (el.composerBarLabel) el.composerBarLabel.textContent = 'الرد على ' + (session.replyTo.name || '');
      if (el.composerBarText) el.composerBarText.textContent = session.replyTo.text;
    } else {
      bar.hidden = true;
    }
  }

  function setReplyTo(row) {
    if (!row || !row.dataset || row.dataset.text === undefined) return;
    if (row.classList && row.classList.contains('msg--deleted')) return;
    session.editing = null;
    session.replyTo = {
      cid: row.dataset.cid || '', name: row.dataset.name || '',
      text: row.dataset.text || mediaLabelOf(row), row: row
    };
    setComposerBar();
    if (el.chatInput) el.chatInput.focus();
  }

  function startEdit(row) {
    if (!row || !row.dataset || row.dataset.text === undefined) return;
    if (row.classList && row.classList.contains('msg--deleted')) return;
    session.replyTo = null;
    session.editing = { cid: row.dataset.cid || '', orig: row.dataset.text || '', row: row };
    setComposerBar();
    if (el.chatInput) {
      el.chatInput.value = session.editing.orig;
      autosize();
      saveChatDraft();
      el.chatInput.focus();
    }
  }

  function clearComposer() {
    session.replyTo = null;
    session.editing = null;
    setComposerBar();
  }

  function deleteMessage(row) {
    if (!row || !row.dataset || row.dataset.text === undefined) return;
    if (row.classList && row.classList.contains('msg--deleted')) return;
    const orig = row.dataset.text || '';
    const cid = row.dataset.cid || '';
    markDeleted(row);
    if (session.replyTo && session.replyTo.row === row) clearComposer();
    if (session.ready && session.transport) {
      session.transport.sendChat({
        name: session.name, kind: 'del', client: session.clientId,
        text: encodeChatText(orig, { c: cid })
      });
    }
  }

  function commitEdit(ed, next) {
    if (!ed || !ed.row) return;
    applyEditToRow(ed.row, next);
    if (session.ready && session.transport) {
      session.transport.sendChat({
        name: session.name, kind: 'edit', client: session.clientId,
        text: encodeChatText(ed.orig, { c: ed.cid, n: next })
      });
    }
    session.editing = null;
    setComposerBar();
  }

  function submitChat() {
    const input = el.chatInput;
    if (!input) return;
    const text = String(input.value || '').trim();
    if (session.editing) {
      if (text) commitEdit(session.editing, text);
      input.value = '';
      clearChatDraft();
      autosize();
      return;
    }
    const atts = (session.attachments || []).filter(a => a.status !== 'error');
    if (!atts.length) {
      const sent = sendMessage(text, 'chat');
      /* لم يُرسَل (تهدئة/اتصال) → نُبقي النص وشريط الرد كي يعيد المحاولة */
      if (sent) { stopTypingSignal(); input.value = ''; clearChatDraft(); autosize(); }
      return;
    }
    return sendWithMedia(text);
  }

  /* ============================== الوسائط: إرفاق ورفع وإرسال ==============================
     • تُرفَق الملفات من الزر أو بالإفلات أو باللصق.
     • الرفع يبدأ فوراً إلى موقع تخزين مجاني (سلسلة مزوّدين)، مع شريط تقدّم.
     • عند الإرسال ننتظر اكتمال الرفع، ثم تُرسَل الروابط مع الرسالة إلى القاعدة.
     ==================================================================== */
  function mediaEnabled() {
    if (!Media) return false;
    if (CFG.media && CFG.media.enabled === false) return false;
    return true;
  }

  /** رابط مؤقت للمعاينة المحلية (قد لا يدعمه المتصفح) */
  function previewURL(file) {
    try {
      if (window.URL && typeof window.URL.createObjectURL === 'function') return window.URL.createObjectURL(file);
    } catch (e) { }
    return '';
  }

  function handleFiles(files) {
    if (!mediaEnabled()) return;
    const list = Array.from(files || []).filter(Boolean);
    if (!list.length) return;
    const max = (CFG.media && CFG.media.maxPerMessage) || 4;
    const used = (session.attachments || []).filter(a => a.status !== 'error').length;
    const room = Math.max(0, max - used);
    if (!room) { U.toast('الحد ' + max + ' ملفات في الرسالة الواحدة', 'warn', 2600); return; }
    const accepted = list.slice(0, room);
    if (accepted.length < list.length) U.toast('سُجلت أول ' + room + ' ملفات فقط (الحد ' + max + ')', 'warn', 2800);
    const added = accepted.map(addAttachment).filter(Boolean);
    if (added.length) U.toast('جارٍ رفع ' + added.length + ' ملف إلى التخزين المجاني…', 'info', 2200);
  }

  function addAttachment(file) {
    if (!Media) return null;
    const check = Media.validate(file);
    if (!check.ok) { U.toast(check.error || 'الملف غير مدعوم', 'error', 3200); return null; }
    const att = {
      id: U.uid('f'),
      file: file,
      kind: check.kind,
      name: String((file && file.name) || (check.kind === 'video' ? 'فيديو' : 'صورة')).slice(0, 60),
      size: Number(file && file.size) || 0,
      preview: previewURL(file),
      status: 'uploading',
      progress: 0,
      media: null,
      error: '',
      provider: ''
    };
    session.attachments.push(att);
    renderTray();
    startUpload(att);
    return att;
  }

  async function mediaToken() {
    try {
      if (Auth && typeof Auth.validSession === 'function') {
        const s = await Auth.validSession();
        if (s && s.access_token) return s.access_token;
      }
    } catch (e) { }
    const supa = CFG.supabase || {};
    return supa.anonKey || '';
  }

  async function startUpload(att) {
    try {
      const token = await mediaToken();
      const result = await Media.upload(att.file, {
        roomId: roomId,
        token: token,
        onProgress: (pct, provider) => {
          att.progress = Math.max(0, Math.min(100, Number(pct) || 0));
          if (provider) att.provider = provider;
          updateTrayProgress(att);
        }
      });
      att.status = 'done';
      att.progress = 100;
      att.media = result;
      if (att.preview && result && result.url) {
        localMediaPreviews.set(result.url, att.preview);
        while (localMediaPreviews.size > 40) {
          localMediaPreviews.delete(localMediaPreviews.keys().next().value);
        }
      }
      renderTray();
    } catch (err) {
      att.status = 'error';
      att.error = (err && err.message) || 'تعذّر الرفع';
      renderTray();
      U.toast('تعذّر رفع ' + att.name + ' — ' + att.error, 'error', 4200);
    }
  }

  function removeAttachment(id) {
    session.attachments = (session.attachments || []).filter(a => a.id !== id);
    renderTray();
  }

  /** تحديث شريط التقدّم للمرفق دون إعادة بناء البطاقة (لمنع وميض المعاينة) */
  function updateTrayProgress(att) {
    const tray = el.mediaTray;
    if (!tray || !att) return;
    const chip = Array.from(tray.children || []).find(
      c => c && c.getAttribute && c.getAttribute('data-att') === att.id
    );
    if (!chip) { renderTray(); return; }
    const fill = chip.querySelector ? chip.querySelector('.media-chip__fill') : null;
    if (fill && fill.style) fill.style.width = att.progress + '%';
    const pct = chip.querySelector ? chip.querySelector('.media-chip__pct') : null;
    if (pct) pct.textContent = att.progress + '%';
  }

  /** شريط المرفقات: بطاقات مصغّرة مع معاينة وتقدّم */
  function renderTray() {
    const tray = el.mediaTray;
    if (!tray) return;
    const items = session.attachments || [];
    tray.hidden = items.length === 0;
    tray.innerHTML = '';
    items.forEach((att) => {
      const chip = document.createElement('div');
      chip.className = 'media-chip' + (att.status === 'done' ? ' is-done' : '') + (att.status === 'error' ? ' is-error' : '');
      chip.setAttribute('data-att', att.id);

      const thumb = document.createElement('div');
      thumb.className = 'media-chip__thumb';
      const thumbSrc = att.preview || (att.media && att.media.url) || '';
      if (thumbSrc && att.kind === 'image') {
        const img = document.createElement('img');
        img.src = thumbSrc;
        img.alt = att.name;
        thumb.appendChild(img);
      } else if (thumbSrc && att.kind === 'video') {
        const vid = document.createElement('video');
        vid.src = thumbSrc;
        vid.muted = true;
        vid.setAttribute('muted', 'muted');
        vid.setAttribute('playsinline', 'playsinline');
        vid.setAttribute('preload', 'metadata');
        thumb.appendChild(vid);
      } else {
        const icon = document.createElement('span');
        icon.className = 'ic media-chip__icon';
        icon.innerHTML = IC.html(att.kind === 'video' ? 'videoFull' : 'image', 24);
        thumb.appendChild(icon);
      }
      if (thumbSrc && Media && typeof Media.openViewer === 'function') {
        thumb.setAttribute('title', 'اضغط للمعاينة الكاملة');
        thumb.addEventListener('click', () => {
          Media.openViewer([{ u: thumbSrc, k: att.kind, n: att.name, s: att.size }], 0);
        });
      }
      chip.appendChild(thumb);

      const meta = document.createElement('div');
      meta.className = 'media-chip__meta';
      const name = document.createElement('span');
      name.className = 'media-chip__name';
      name.textContent = att.name;
      name.title = att.name;
      const size = document.createElement('span');
      size.className = 'media-chip__size';
      size.textContent = Media.fmtSize(att.size);
      meta.appendChild(name);
      meta.appendChild(size);
      chip.appendChild(meta);

      const bar = document.createElement('div');
      bar.className = 'media-chip__bar';
      const fill = document.createElement('div');
      fill.className = 'media-chip__fill';
      fill.style.width = (att.status === 'done' ? 100 : att.progress) + '%';
      bar.appendChild(fill);
      chip.appendChild(bar);

      let note = null;
      if (att.status === 'uploading') {
        note = document.createElement('span');
        note.className = 'media-chip__pct';
        note.textContent = att.progress + '%';
      } else if (att.status === 'error') {
        note = document.createElement('span');
        note.className = 'media-chip__note';
        note.textContent = att.error || 'فشل الرفع';
      } else if (att.media) {
        note = document.createElement('span');
        note.className = 'media-chip__note';
        note.textContent = (att.media.providerLabel || 'تم الرفع') + (att.media.temporary ? ' · مؤقّت' : '');
      }
      if (note) chip.appendChild(note);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'media-chip__status';
      remove.setAttribute('data-remove', att.id);
      remove.setAttribute('title', 'إزالة');
      remove.setAttribute('aria-label', 'إزالة المرفق');
      remove.innerHTML = IC.html('x', 12);
      remove.addEventListener('click', () => removeAttachment(att.id));
      chip.appendChild(remove);

      tray.appendChild(chip);
    });
  }

  /** ينتظر اكتمال الرفع (أو الفشل) لكل المرفقات */
  function waitUploads(list) {
    return new Promise((resolve) => {
      const check = () => {
        const failed = list.filter(a => a.status === 'error');
        if (failed.length) return resolve(false);
        const pending = list.filter(a => a.status === 'uploading' || a.status === 'pending');
        if (!pending.length) return resolve(true);
        setTimeout(check, 120);
      };
      check();
    });
  }

  /** إرسال رسالة مع مرفقات (بعد اكتمال الرفع) */
  async function sendWithMedia(text) {
    if (session.mediaSending) return false;
    const atts = (session.attachments || []).filter(a => a.status !== 'error');
    const pending = atts.filter(a => a.status !== 'done');
    if (pending.length) {
      session.mediaSending = true;
      if (el.chatSend) el.chatSend.disabled = true;
      U.toast('جارٍ انتظار اكتمال الرفع…', 'info', 2000);
      const ok = await waitUploads(pending);
      session.mediaSending = false;
      if (el.chatSend) el.chatSend.disabled = false;
      if (!ok) {
        U.toast('فشل رفع أحد الملفات — أعد المحاولة أو أزله من الشريط', 'error', 3400);
        renderTray();
        return false;
      }
    }
    const done = (session.attachments || []).filter(a => a.status === 'done' && a.media);
    if (!done.length) { U.toast('لا توجد ملفات جاهزة للإرسال', 'warn', 2600); return false; }
    const sent = sendMessage(text, 'chat', done.map(a => a.media));
    if (sent) {
      stopTypingSignal();
      if (el.chatInput) { el.chatInput.value = ''; clearChatDraft(); autosize(); }
      session.attachments = [];
      renderTray();
    }
    return sent;
  }

  /** يفتح العارض المكبّر على وسائط الرسالة (مع تنقّل بين كل وسائط المحادثة) */
  function openMediaViewer(media) {
    if (!Media || typeof Media.openViewer !== 'function') return false;
    const items = [];
    let index = 0;
    const appendItem = (item) => {
      if (!item) return;
      if (media && item.u === media.u) index = items.length;
      /* احتفظ بمعاينة الملف محلياً إذا تعذّر فتح رابط التخزين في العارض. */
      const preview = item.k === 'image' ? localMediaPreviews.get(item.u) : '';
      items.push(preview ? Object.assign({}, item, { preview }) : item);
    };
    Array.from(el.chatBody.children || []).forEach((row) => {
      const list = row && row._media;
      if (!list || !list.length) return;
      list.forEach(appendItem);
    });
    if (!items.length && media) appendItem(media);
    return Media.openViewer(items, index);
  }

  /** تسمية وسائط للاقتباس (عند الرد على رسالة بلا نص) */
  function mediaLabelOf(row) {
    const list = row && row._media;
    if (!list || !list.length) return '';
    return Media && Media.label ? Media.label(list[0]) : 'وسائط';
  }

  /** طبقة «أفلت الملفات هنا» */
  function showDropOverlay(on) {
    if (!el.mediaDrop) return;
    el.mediaDrop.hidden = !on;
    el.mediaDrop.setAttribute('aria-hidden', on ? 'false' : 'true');
  }

  /* خيارات الرسالة: تفاعل بالإيموجي · رد · تعديل · حذف */
  function ensureMsgMenu() {
    if (session.msgMenu) return session.msgMenu;
    const menu = document.createElement('div');
    menu.className = 'msg-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'خيارات الرسالة والتفاعلات');
    menu.innerHTML =
      '<div class="msg-menu__reactions" role="group" aria-label="اختر تفاعلاً">' +
      CHAT_REACTIONS.map(emoji => '<button type="button" class="msg-menu__reaction" data-emoji="' + U.esc(emoji) +
        '" aria-label="تفاعل ' + U.esc(emoji) + '" aria-pressed="false">' + U.esc(emoji) + '</button>').join('') + '</div>' +
      '<button type="button" class="msg-menu__btn" data-act="reply">رد</button>' +
      '<button type="button" class="msg-menu__btn" data-act="edit">تعديل</button>' +
      '<button type="button" class="msg-menu__btn msg-menu__btn--danger" data-act="delete">حذف</button>';
    document.body.appendChild(menu);
    if (window.WTIcons && window.WTIcons.apply) window.WTIcons.apply(menu);
    (menu.querySelectorAll('.msg-menu__btn') || []).forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = menu._row;
        const act = btn.dataset ? btn.dataset.act : (btn.getAttribute ? btn.getAttribute('data-act') : '');
        hideMsgMenu();
        if (!row) return;
        if (act === 'reply') setReplyTo(row);
        else if (act === 'edit') startEdit(row);
        else if (act === 'delete') deleteMessage(row);
      });
    });
    menu.querySelectorAll('.msg-menu__reaction').forEach(button => {
      button.addEventListener('click', () => {
        const row = menu._row;
        const emoji = button.dataset.emoji;
        hideMsgMenu(true);
        toggleMessageReaction(row, emoji);
      });
    });
    session.msgMenu = menu;
    return menu;
  }

  let suppressMenuCloseUntil = 0;

  function openMsgMenu(row, x, y, trigger) {
    if (!canReactToMessage(row)) return;
    hideMsgMenu();
    const menu = ensureMsgMenu();
    menu._row = row;
    menu.hidden = false;
    menu._trigger = trigger || row.querySelector('.msg__bubble') || row;
    if (trigger && trigger.setAttribute) trigger.setAttribute('aria-expanded', 'true');
    if (row.classList) row.classList.add('is-menu');
    const current = row._reactions.get(session.clientId);
    menu.querySelectorAll('.msg-menu__reaction').forEach(button => {
      button.setAttribute('aria-pressed', String(!!current && current.emoji === button.dataset.emoji));
    });
    const isMine = row.classList.contains('msg--me');
    /* تعديل/حذف لرسائلي فقط — والرد والتفاعل متاحان للجميع */
    (menu.querySelectorAll('.msg-menu__btn') || []).forEach(b => {
      const act = b.dataset ? b.dataset.act : '';
      b.hidden = (act === 'edit' || act === 'delete') ? !isMine : false;
    });
    if (!x && !y && menu._trigger && menu._trigger.getBoundingClientRect) {
      const rect = menu._trigger.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top;
    }
    positionMsgMenu(menu, x, y);
    const first = menu.querySelector('.msg-menu__reaction');
    if (first) first.focus({ preventScroll: true });
  }

  function positionMsgMenu(menu, x, y) {
    const pad = 10;
    const w = menu.offsetWidth || 280, h = menu.offsetHeight || 160;
    const vw = window.innerWidth || 390, vh = window.innerHeight || 844;
    menu.style.left = Math.max(pad, Math.min((x || 0) - w / 2, vw - w - pad)) + 'px';
    const above = (y || 0) - h - 10;
    const top = above < pad && (y || 0) + h + 10 < vh - pad ? (y || 0) + 10 : above;
    menu.style.top = Math.max(pad, Math.min(top, vh - h - pad)) + 'px';
  }

  function followMsgMenu() {
    const menu = session.msgMenu;
    if (!menu || menu.hidden || !menu._trigger) return;
    if (!canReactToMessage(menu._row)) { hideMsgMenu(); return; }
    const rect = menu._trigger.getBoundingClientRect();
    /* Smooth scrolling/focus and the mobile keyboard must not dismiss a freshly opened picker. */
    positionMsgMenu(menu, rect.left + rect.width / 2, rect.top);
  }

  function hideMsgMenu(restoreFocus) {
    const menu = session.msgMenu;
    if (menu) {
      const trigger = menu._trigger;
      menu.hidden = true;
      menu._row = null;
      menu._trigger = null;
      if (trigger) {
        if (trigger.getAttribute && trigger.getAttribute('aria-expanded') !== null) {
          trigger.setAttribute('aria-expanded', 'false');
        }
        if (restoreFocus && trigger.parentNode && trigger.focus) trigger.focus({ preventScroll: true });
      }
    }
    const kids = el.chatBody ? (el.chatBody.children || []) : [];
    for (let i = 0; i < kids.length; i++) if (kids[i].classList) kids[i].classList.remove('is-menu');
  }

  /* إغلاق القائمة عند الضغط في أي مكان آخر */
  document.addEventListener('click', (e) => {
    const menu = session.msgMenu;
    if (!menu || menu.hidden) return;
    const t = e && e.target;
    if (t && t.closest && t.closest('.msg-menu')) return;
    if (Date.now() < suppressMenuCloseUntil) return;
    hideMsgMenu();
  });

  /* ---- إيماءات الرسالة: السحب = رد · الضغط المطوّل = تفاعل/رد/تعديل/حذف ---- */
  (function bindMsgGestures() {
    if (!el.chatBody) return;
    let drag = null;

    const rowOf = (e) => {
      const t = e && e.target;
      return t && t.closest ? t.closest('.msg') : null;
    };
    const actionable = (row) => row && row.classList &&
      !row.classList.contains('msg--system') && !row.classList.contains('msg--deleted');
    const resetRow = (row) => {
      if (!row) return;
      const bubble = row.querySelector('.msg__bubble');
      if (bubble && bubble.style) bubble.style.transform = '';
      if (row.classList) { row.classList.remove('is-dragging'); row.classList.remove('is-swiped'); }
    };

    el.chatBody.addEventListener('pointerdown', (e) => {
      const target = e && e.target;
      if (target && target.closest && (
        target.closest('.msg__reaction') ||
        target.closest('.msg-media__tool') ||
        target.closest('.msg-media__zoom')
      )) return;
      /* النقر على معاينة الوسائط لا يلتقط المؤشر حتى يعمل الفتح الكامل بسلاسة */
      const inMedia = !!(target && target.closest && target.closest('.msg-media'));
      const row = rowOf(e);
      if (!actionable(row)) return;
      if (drag) { clearTimeout(drag.lpTimer); resetRow(drag.row); }
      drag = {
        row: row, x0: e.clientX || 0, y0: e.clientY || 0, mode: '', dx: 0,
        lpTimer: setTimeout(function () {
          if (!drag || drag.mode) return;
          drag.mode = 'menu';
          suppressMenuCloseUntil = Date.now() + 600;
          openMsgMenu(drag.row, drag.x0, drag.y0);
        }, 450)
      };
      const t = e && e.target;
      if (!inMedia && e.pointerId != null && t && t.setPointerCapture) {
        try { t.setPointerCapture(e.pointerId); } catch (err) { }
      }
    });

    el.chatBody.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = (e.clientX || 0) - drag.x0;
      const dy = (e.clientY || 0) - drag.y0;
      if (!drag.mode) {
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) + 4) {
          drag.mode = 'swipe';
          clearTimeout(drag.lpTimer);
          if (drag.row.classList) drag.row.classList.add('is-dragging');
        } else if (Math.abs(dy) > 12) {
          clearTimeout(drag.lpTimer);
          resetRow(drag.row);
          drag = null;
          return;
        }
      }
      if (drag.mode === 'swipe') {
        drag.dx = Math.max(-90, Math.min(90, dx));
        const bubble = drag.row.querySelector('.msg__bubble');
        if (bubble && bubble.style) bubble.style.transform = 'translateX(' + drag.dx + 'px)';
        if (drag.row.classList) drag.row.classList.toggle('is-swiped', Math.abs(drag.dx) > 40);
      }
    });

    const endDrag = () => {
      if (!drag) return;
      clearTimeout(drag.lpTimer);
      const d = drag;
      drag = null;
      resetRow(d.row);
      if (d.mode === 'menu') suppressMenuCloseUntil = Date.now() + 400;
      else if (d.mode === 'swipe' && Math.abs(d.dx) > 48) setReplyTo(d.row);
    };
    el.chatBody.addEventListener('pointerup', endDrag);
    el.chatBody.addEventListener('pointercancel', endDrag);

    /* زر الفأرة الأيمن على الحاسوب = نفس قائمة الخيارات */
    el.chatBody.addEventListener('scroll', followMsgMenu, { passive: true });
    window.addEventListener('resize', followMsgMenu);
    window.addEventListener('scroll', followMsgMenu, { passive: true });

    el.chatBody.addEventListener('contextmenu', (e) => {
      const row = rowOf(e);
      if (!actionable(row)) return;
      if (e.preventDefault) e.preventDefault();
      suppressMenuCloseUntil = Date.now() + 400;
      openMsgMenu(row, e.clientX || 0, e.clientY || 0);
    });
  })();

  function forgetTyping(id) {
    const entry = session.typingNames[id];
    if (!entry) return false;
    if (entry.timer) clearTimeout(entry.timer);
    delete session.typingNames[id];
    return true;
  }

  function handleTyping(d) {
    if (!d) return;
    const clientId = String(d.clientId || d.client_id || '').trim();
    if (!clientId || clientId === session.clientId) return;
    if (d.active === false) {
      if (forgetTyping(clientId)) renderTyping();
      return;
    }
    const name = String(d.name || d.display_name || '').trim().slice(0, 30);
    if (!name) return;
    forgetTyping(clientId);
    const entry = { name, at: Date.now(), timer: null };
    session.typingNames[clientId] = entry;
    entry.timer = setTimeout(() => {
      if (session.typingNames[clientId] !== entry) return;
      delete session.typingNames[clientId];
      renderTyping();
    }, 4100);
    renderTyping();
  }

  function renderTyping() {
    const now = Date.now();
    Object.keys(session.typingNames).forEach(id => {
      const entry = session.typingNames[id];
      if (!entry || now - entry.at >= 4000) forgetTyping(id);
    });
    const names = Object.keys(session.typingNames).map(id => session.typingNames[id].name);
    const text = names.length === 1
      ? names[0] + ' يكتب الآن'
      : names.length === 2
        ? names[0] + ' و' + names[1] + ' يكتبان الآن'
        : names.length > 2
          ? names.slice(0, 2).join('، ') + ' وآخرون يكتبون الآن'
          : '';
    const textNode = el.typing && el.typing.querySelector('.typing__text');
    if (textNode) {
      if (textNode.textContent !== text) textNode.textContent = text;
    } else if (el.typing && el.typing.textContent !== text) {
      el.typing.textContent = text;
    }
    if (el.typing) {
      el.typing.classList.toggle('is-active', names.length > 0);
      el.typing.setAttribute('aria-hidden', names.length ? 'false' : 'true');
    }
    const typingSet = new Set(Object.keys(session.typingNames));
    Object.values(session.members).forEach(m => { m.typing = typingSet.has(String(m.id)); });
    renderMembers();
  }

  function sendTypingSignal(active) {
    const transport = session.transport;
    if (!session.ready || !transport || typeof transport.sendTyping !== 'function') return false;
    return transport.sendTyping({
      clientId: session.clientId,
      name: session.name,
      active: active !== false
    });
  }

  function stopTypingSignal() {
    if (!session.isTyping) return;
    session.isTyping = false;
    session.lastTypingSent = Date.now();
    sendTypingSignal(false);
  }

  function autosize() {
    const t = el.chatInput;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = Math.max(44, Math.min(96, Number(t.scrollHeight) || 44)) + 'px';
  }

  let chatDraftStorageKey = 'wt:chat-draft:' + roomId;
  function saveChatDraft() {
    if (!el.chatInput) return;
    const draft = String(el.chatInput.value || '').slice(0, 600);
    try {
      if (draft) sessionStorage.setItem(chatDraftStorageKey, draft);
      else sessionStorage.removeItem(chatDraftStorageKey);
    } catch (_) { /* التخزين المؤقت تحسين اختياري؛ لا يوقف الكتابة */ }
  }
  function restoreChatDraft() {
    if (!el.chatInput || el.chatInput.value) return;
    try {
      const draft = sessionStorage.getItem(chatDraftStorageKey);
      if (draft) { el.chatInput.value = String(draft).slice(0, 600); autosize(); }
    } catch (_) { /* تجاهل تعطيل التخزين في المتصفح */ }
  }
  function clearChatDraft() {
    try { sessionStorage.removeItem(chatDraftStorageKey); } catch (_) { }
  }

  /* يتبع لوحة الدردشة الـ visual viewport عند ظهور لوحة مفاتيح الهاتف،
     ويثبت خانة الكتابة أسفل اللوحة بدلاً من تركها خلف لوحة المفاتيح. */
  function bindMobileViewport() {
    const vv = window.visualViewport;
    const onViewportChange = () => {
      if (!session.chatOpen) return;
      requestAnimationFrame(() => {
        positionChatPanel();
        if (document.activeElement === el.chatInput) scrollChat(false);
      });
    };
    if (vv && typeof vv.addEventListener === 'function') {
      vv.addEventListener('resize', onViewportChange);
      vv.addEventListener('scroll', onViewportChange);
    }
    if (el.chatInput) {
      el.chatInput.addEventListener('focus', () => {
        el.chat.classList.add('is-composing');
        setTimeout(() => {
          if (!session.chatOpen) return;
          positionChatPanel();
          scrollChat(true);
        }, 180);
      });
      el.chatInput.addEventListener('blur', () => {
        el.chat.classList.remove('is-composing');
        saveChatDraft();
      });
    }
    window.addEventListener('orientationchange', () => setTimeout(() => {
      if (session.chatOpen) positionChatPanel();
      scrollChat(true);
    }, 320));
    window.addEventListener('resize', () => {
      if (session.chatOpen) requestAnimationFrame(positionChatPanel);
      if (Number.isFinite(session.chatPreferences.bubbleLeft) && Number.isFinite(session.chatPreferences.bubbleTop)) {
        placeChatWidget(session.chatPreferences.bubbleLeft, session.chatPreferences.bubbleTop, false);
      }
      if (window.innerWidth <= 640) requestAnimationFrame(() => scrollChat(false));
    });
  }

  /* ============================== فقاعة المحادثة العائمة ============================== */
  function setChatOpen(on) {
    session.chatOpen = !!on;
    const open = session.chatOpen;
    setChatDocked(open && session.chatDocked);
    if (el.chat) {
      el.chat.hidden = !open;
      el.chat.setAttribute('aria-hidden', String(!open));
    }
    if (el.chatWidget) el.chatWidget.classList.toggle('is-open', open);
    if (el.chatFab) {
      /* قاعدة عامة قديمة كانت تخفي الفقاعة؛ أبقها ظاهرة من لحظة دخول الغرفة. */
      el.chatFab.hidden = false;
      el.chatFab.style.display = 'grid';
      el.chatFab.style.visibility = 'visible';
      el.chatFab.style.opacity = '1';
      el.chatFab.setAttribute('aria-expanded', String(open));
      el.chatFab.setAttribute('aria-label', open ? 'تصغير المحادثة' : 'فتح المحادثة');
      el.chatFab.title = (open ? 'تصغير المحادثة' : 'فتح المحادثة') + ' أو اسحب الفقاعة لتحريكها';
    }
    if (el.messagesBtn) {
      el.messagesBtn.classList.toggle('is-on', open);
      el.messagesBtn.setAttribute('aria-expanded', String(open));
      const label = open ? 'إغلاق المحادثة' : 'فتح المحادثة';
      el.messagesBtn.setAttribute('aria-label', label);
      el.messagesBtn.setAttribute('title', label + ' (D)');
    }
    if (el.messagesIcon) el.messagesIcon.innerHTML = IC.html(open ? 'chatUp' : 'chatDown', 19);

    if (open) {
      session.unread = 0;
      updateMessagesBadge();
      positionChatPanel();
      scrollChat(true);
    } else {
      if (session.msgMenu && !session.msgMenu.hidden) hideMsgMenu(false);
      if (el.chatViewControls) el.chatViewControls.hidden = true;
      if (el.chatViewBtn) el.chatViewBtn.setAttribute('aria-expanded', 'false');
      saveChatDraft();
      if (el.chat && typeof el.chat.contains === 'function' && el.chat.contains(document.activeElement) && el.chatFab) {
        el.chatFab.focus({ preventScroll: true });
      }
    }
  }

  function chatViewportBounds() {
    const vv = window.visualViewport;
    const fallbackWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const fallbackHeight = window.innerHeight || document.documentElement.clientHeight || 768;
    const left = vv && Number.isFinite(Number(vv.offsetLeft)) ? Number(vv.offsetLeft) : 0;
    const top = vv && Number.isFinite(Number(vv.offsetTop)) ? Number(vv.offsetTop) : 0;
    const width = vv && Number(vv.width) > 0 ? Number(vv.width) : fallbackWidth;
    const height = vv && Number(vv.height) > 0 ? Number(vv.height) : fallbackHeight;
    return { left, top, width: Math.max(1, width), height: Math.max(1, height) };
  }

  function applyBubbleSize() {
    if (!el.chatWidget || !el.chatFab) return;
    const size = U.clamp(Number(session.chatPreferences.bubbleSize) || 64, 48, 96);
    const docked = session.chatOpen && session.chatDocked;
    el.chatWidget.style.width = docked ? '' : size + 'px';
    el.chatWidget.style.height = docked ? '' : size + 'px';
    el.chatFab.style.width = size + 'px';
    el.chatFab.style.height = size + 'px';
  }

  function clearChatPanelInlineGeometry() {
    if (!el.chat) return;
    ['left', 'top', 'right', 'bottom', 'width', 'height', 'maxWidth', 'maxHeight'].forEach((key) => {
      el.chat.style[key] = '';
    });
  }

  function setChatDocked(docked) {
    session.chatDocked = !!docked;
    const active = session.chatOpen && session.chatDocked;
    if (el.chatWidget) {
      el.chatWidget.classList.toggle('is-docked', active);
      if (active) {
        ['left', 'top', 'right', 'bottom', 'width', 'height'].forEach((key) => {
          el.chatWidget.style[key] = '';
        });
      }
    }
    if (active) clearChatPanelInlineGeometry();
    applyBubbleSize();
    if (!active && Number.isFinite(session.chatPreferences.bubbleLeft) && Number.isFinite(session.chatPreferences.bubbleTop)) {
      placeChatWidget(session.chatPreferences.bubbleLeft, session.chatPreferences.bubbleTop, false);
    }
    updateChatPositionResetButton();
  }

  function defaultChatPanelPosition(width, height, viewport) {
    const prefs = session.chatPreferences;
    const anchor = el.chatFab.getBoundingClientRect();
    const anchorLeft = Number.isFinite(Number(anchor.left)) ? Number(anchor.left) : viewport.left;
    const anchorTop = Number.isFinite(Number(anchor.top)) ? Number(anchor.top) : viewport.top;
    const anchorWidth = Number.isFinite(Number(anchor.width)) ? Number(anchor.width) : Number(prefs.bubbleSize) || 64;
    const anchorHeight = Number.isFinite(Number(anchor.height)) ? Number(anchor.height) : Number(prefs.bubbleSize) || 64;
    const anchorRight = Number.isFinite(Number(anchor.right)) ? Number(anchor.right) : anchorLeft + anchorWidth;
    const anchorBottom = Number.isFinite(Number(anchor.bottom)) ? Number(anchor.bottom) : anchorTop + anchorHeight;
    const minLeft = viewport.left + 12;
    const maxLeft = Math.max(minLeft, viewport.left + viewport.width - width - 12);
    const minTop = viewport.top + 12;
    const maxTop = Math.max(minTop, viewport.top + viewport.height - height - 12);
    const viewportCenter = viewport.left + viewport.width / 2;
    const proposedLeft = anchorLeft + anchorWidth / 2 > viewportCenter
      ? anchorRight - width : anchorLeft;
    const above = anchorTop - height - 12;
    const below = anchorBottom + 12;
    const proposedTop = above >= minTop ? above
      : below + height <= viewport.top + viewport.height - 12 ? below : minTop;
    return {
      left: U.clamp(proposedLeft, minLeft, maxLeft),
      top: U.clamp(proposedTop, minTop, maxTop)
    };
  }

  function chatPanelIsAtDefaultPosition() {
    return !!(session.chatDocked && el.chatWidget && el.chatWidget.classList.contains('is-docked'));
  }

  function updateChatPositionResetButton() {
    const button = el.chatPositionResetBtn;
    if (!button) return;
    const moved = !chatPanelIsAtDefaultPosition();
    const label = moved ? 'إرجاع الدردشة إلى مكانها الأصلي أسفل المشغل' : 'الدردشة في مكانها الأصلي أسفل المشغل';
    button.disabled = !moved;
    button.classList.toggle('is-on', moved);
    button.setAttribute('data-position', moved ? 'moved' : 'default');
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    const icon = button.querySelector('.ic');
    if (icon) icon.innerHTML = IC.html(moved ? 'rotate' : 'check', 16);
  }

  function positionChatPanel() {
    if (!el.chat || el.chat.hidden || !el.chatFab) return;
    if (session.chatDocked) {
      clearChatPanelInlineGeometry();
      updateChatPositionResetButton();
      return;
    }
    const viewport = chatViewportBounds();
    const maxWidth = Math.max(0, viewport.width - 24);
    const maxHeight = Math.max(0, viewport.height - 24);
    const minWidth = Math.min(280, maxWidth);
    const minHeight = Math.min(180, maxHeight);
    const prefs = session.chatPreferences;
    const width = U.clamp(Number(prefs.panelWidth) || 400, minWidth, maxWidth);
    const height = U.clamp(Number(prefs.panelHeight) || 620, minHeight, maxHeight);
    el.chat.style.width = width + 'px';
    el.chat.style.height = height + 'px';
    el.chat.style.maxWidth = maxWidth + 'px';
    el.chat.style.maxHeight = maxHeight + 'px';

    const minLeft = viewport.left + 12;
    const maxLeft = Math.max(minLeft, viewport.left + viewport.width - width - 12);
    const minTop = viewport.top + 12;
    const maxTop = Math.max(minTop, viewport.top + viewport.height - height - 12);
    const custom = Number.isFinite(prefs.panelLeft) && Number.isFinite(prefs.panelTop);
    const original = defaultChatPanelPosition(width, height, viewport);
    const left = custom ? U.clamp(prefs.panelLeft, minLeft, maxLeft) : original.left;
    const top = custom ? U.clamp(prefs.panelTop, minTop, maxTop) : original.top;
    el.chat.style.left = left + 'px';
    el.chat.style.top = top + 'px';
    el.chat.style.right = 'auto';
    el.chat.style.bottom = 'auto';
    if (custom) {
      prefs.panelLeft = left;
      prefs.panelTop = top;
    }
    updateChatPositionResetButton();
  }

  function placeChatWidget(left, top, savePosition) {
    if (!el.chatWidget || (session.chatOpen && session.chatDocked)) return;
    const viewport = chatViewportBounds();
    const size = U.clamp(Number(session.chatPreferences.bubbleSize) || 64, 48, 96);
    const minLeft = viewport.left + 8;
    const maxLeft = Math.max(minLeft, viewport.left + viewport.width - size - 8);
    const minTop = viewport.top + 8;
    const maxTop = Math.max(minTop, viewport.top + viewport.height - size - 8);
    const nextLeft = U.clamp(Number(left) || 0, minLeft, maxLeft);
    const nextTop = U.clamp(Number(top) || 0, minTop, maxTop);
    el.chatWidget.style.left = nextLeft + 'px';
    el.chatWidget.style.top = nextTop + 'px';
    el.chatWidget.style.right = 'auto';
    el.chatWidget.style.bottom = 'auto';
    if (savePosition !== false) {
      session.chatPreferences.bubbleLeft = nextLeft;
      session.chatPreferences.bubbleTop = nextTop;
      saveChatPreferences();
    }
    if (session.chatOpen) positionChatPanel();
  }

  function placeChatPanel(left, top, savePosition) {
    if (!el.chat || (session.chatOpen && session.chatDocked)) return;
    const viewport = chatViewportBounds();
    const width = Math.min(Number(session.chatPreferences.panelWidth) || 400, Math.max(0, viewport.width - 24));
    const height = Math.min(Number(session.chatPreferences.panelHeight) || 620, Math.max(0, viewport.height - 24));
    const minLeft = viewport.left + 12;
    const maxLeft = Math.max(minLeft, viewport.left + viewport.width - width - 12);
    const minTop = viewport.top + 12;
    const maxTop = Math.max(minTop, viewport.top + viewport.height - height - 12);
    session.chatPreferences.panelLeft = U.clamp(Number(left) || 0, minLeft, maxLeft);
    session.chatPreferences.panelTop = U.clamp(Number(top) || 0, minTop, maxTop);
    positionChatPanel();
    if (savePosition !== false) saveChatPreferences();
  }

  function updateChatViewControls() {
    const prefs = session.chatPreferences;
    if (el.chatBubbleSize) el.chatBubbleSize.value = String(prefs.bubbleSize);
    if (el.chatBubbleSizeValue) el.chatBubbleSizeValue.textContent = prefs.bubbleSize + ' px';
    if (el.chatPanelWidth) el.chatPanelWidth.value = String(prefs.panelWidth);
    if (el.chatPanelWidthValue) el.chatPanelWidthValue.textContent = prefs.panelWidth + ' px';
    if (el.chatPanelHeight) el.chatPanelHeight.value = String(prefs.panelHeight);
    if (el.chatPanelHeightValue) el.chatPanelHeightValue.textContent = prefs.panelHeight + ' px';
  }

  function setChatPreference(key, value) {
    const limits = {
      bubbleSize: [48, 96], panelWidth: [280, 560], panelHeight: [240, 760]
    }[key];
    if (!limits) return;
    const number = Number(value);
    if (!Number.isFinite(number)) return;
    session.chatPreferences[key] = U.clamp(Math.round(number), limits[0], limits[1]);
    if (key === 'bubbleSize') {
      applyBubbleSize();
      if (Number.isFinite(session.chatPreferences.bubbleLeft) && Number.isFinite(session.chatPreferences.bubbleTop)) {
        placeChatWidget(session.chatPreferences.bubbleLeft, session.chatPreferences.bubbleTop, false);
      }
    }
    updateChatViewControls();
    if (session.chatOpen) positionChatPanel();
    saveChatPreferences();
  }

  function resetChatPosition() {
    session.chatPreferences.panelLeft = null;
    session.chatPreferences.panelTop = null;
    setChatDocked(true);
    if (el.chatViewControls) el.chatViewControls.hidden = true;
    if (el.chatViewBtn) el.chatViewBtn.setAttribute('aria-expanded', 'false');
    if (session.chatOpen) requestAnimationFrame(() => scrollChat(true));
    saveChatPreferences();
  }

  function resetChatLayout() {
    session.chatPreferences = {
      bubbleSize: 64, bubbleLeft: null, bubbleTop: null,
      panelWidth: 400, panelHeight: 620, panelLeft: null, panelTop: null
    };
    setChatDocked(false);
    if (el.chatWidget) {
      el.chatWidget.style.left = '';
      el.chatWidget.style.top = '';
      el.chatWidget.style.right = '';
      el.chatWidget.style.bottom = '';
    }
    if (el.chat) {
      el.chat.style.left = '';
      el.chat.style.top = '';
      el.chat.style.right = '';
      el.chat.style.bottom = '';
      el.chat.style.width = '';
      el.chat.style.height = '';
      el.chat.style.maxWidth = '';
      el.chat.style.maxHeight = '';
    }
    applyBubbleSize();
    updateChatViewControls();
    saveChatPreferences();
    if (session.chatOpen) positionChatPanel();
    updateChatPositionResetButton();
  }

  function isIOSDevice() {
    const nav = window.navigator || {};
    const userAgent = String(nav.userAgent || '');
    return /iPhone|iPad|iPod/i.test(userAgent) ||
      (nav.platform === 'MacIntel' && Number(nav.maxTouchPoints) > 1);
  }

  function currentFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function isStageFullscreen() {
    return !!(el.stage && (currentFullscreenElement() === el.stage ||
      el.stage.classList.contains('is-app-fullscreen')));
  }

  function updateFullscreenButton() {
    if (!el.videoFullscreen) return;
    const active = isStageFullscreen();
    const label = active ? 'الخروج من ملء الشاشة' : 'ملء الشاشة';
    el.videoFullscreen.setAttribute('aria-label', label);
    el.videoFullscreen.setAttribute('title', label);
    el.videoFullscreen.classList.toggle('is-on', active);
    const icon = el.videoFullscreen.querySelector('.ic');
    if (icon) icon.innerHTML = IC.html(active ? 'collapse' : 'expand', 22);
  }

  function syncChatWidgetFullscreen() {
    if (!el.chatWidget || !el.stage || !el.roomMain) return;
    const fullscreen = isStageFullscreen();
    if (fullscreen && el.chatWidget.parentNode !== el.stage) el.stage.appendChild(el.chatWidget);
    else if (!fullscreen && el.chatWidget.parentNode !== el.roomMain) el.roomMain.appendChild(el.chatWidget);
    el.chatWidget.classList.toggle('is-fullscreen', fullscreen);
    updateFullscreenButton();
    if (session.chatOpen) requestAnimationFrame(positionChatPanel);
  }

  function setAppFullscreen(on) {
    const active = !!on;
    if (el.stage) el.stage.classList.toggle('is-app-fullscreen', active);
    document.body.classList.toggle('app-fullscreen-active', active);
    syncChatWidgetFullscreen();
  }

  function bindChatWidget() {
    if (!el.chatFab || !el.chatWidget) return;
    applyBubbleSize();
    updateChatViewControls();
    updateChatPositionResetButton();
    if (Number.isFinite(session.chatPreferences.bubbleLeft) && Number.isFinite(session.chatPreferences.bubbleTop)) {
      placeChatWidget(session.chatPreferences.bubbleLeft, session.chatPreferences.bubbleTop, false);
    }

    let bubbleDrag = null;
    let suppressClickUntil = 0;
    el.chatFab.addEventListener('click', (event) => {
      if (Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      setChatOpen(!session.chatOpen);
    });
    if (el.chatCloseBtn) el.chatCloseBtn.addEventListener('click', () => setChatOpen(false));
    if (el.chatPositionResetBtn) el.chatPositionResetBtn.addEventListener('click', resetChatPosition);
    if (el.chatViewBtn && el.chatViewControls) el.chatViewBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      el.chatViewControls.hidden = !el.chatViewControls.hidden;
      el.chatViewBtn.setAttribute('aria-expanded', String(!el.chatViewControls.hidden));
      updateChatViewControls();
    });
    [
      [el.chatBubbleSize, 'bubbleSize'],
      [el.chatPanelWidth, 'panelWidth'],
      [el.chatPanelHeight, 'panelHeight']
    ].forEach(([input, key]) => {
      if (input) input.addEventListener('input', () => setChatPreference(key, input.value));
    });
    if (el.chatLayoutReset) el.chatLayoutReset.addEventListener('click', resetChatLayout);

    el.chatFab.addEventListener('pointerdown', (event) => {
      if (event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
      const bounds = el.chatWidget.getBoundingClientRect();
      bubbleDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: bounds.left, top: bounds.top, moved: false };
      try { el.chatFab.setPointerCapture(event.pointerId); } catch (_) { }
    });
    el.chatFab.addEventListener('pointermove', (event) => {
      if (!bubbleDrag || event.pointerId !== bubbleDrag.id) return;
      const dx = event.clientX - bubbleDrag.x, dy = event.clientY - bubbleDrag.y;
      if (!bubbleDrag.moved && Math.hypot(dx, dy) < 6) return;
      bubbleDrag.moved = true;
      event.preventDefault();
      el.chatWidget.classList.add('is-dragging');
      placeChatWidget(bubbleDrag.left + dx, bubbleDrag.top + dy, false);
    });
    const finishBubbleDrag = (event) => {
      if (!bubbleDrag || event.pointerId !== bubbleDrag.id) return;
      if (bubbleDrag.moved) {
        suppressClickUntil = Date.now() + 350;
        const bounds = el.chatWidget.getBoundingClientRect();
        session.chatPreferences.bubbleLeft = bounds.left;
        session.chatPreferences.bubbleTop = bounds.top;
        saveChatPreferences();
      }
      bubbleDrag = null;
      el.chatWidget.classList.remove('is-dragging');
    };
    el.chatFab.addEventListener('pointerup', finishBubbleDrag);
    el.chatFab.addEventListener('pointercancel', finishBubbleDrag);
    el.chatFab.addEventListener('lostpointercapture', finishBubbleDrag);
    el.chatFab.addEventListener('keydown', (event) => {
      if (!event.altKey) return;
      const delta = 18;
      const offsets = { ArrowUp: [0, -delta], ArrowDown: [0, delta], ArrowLeft: [-delta, 0], ArrowRight: [delta, 0] };
      const offset = offsets[event.key];
      if (!offset) return;
      event.preventDefault();
      const bounds = el.chatWidget.getBoundingClientRect();
      placeChatWidget(bounds.left + offset[0], bounds.top + offset[1]);
    });

    if (el.chatDragHandle) {
      let panelDrag = null;
      el.chatDragHandle.addEventListener('pointerdown', (event) => {
        const target = event.target;
        if (session.chatDocked || (target && target.closest && target.closest('button,input,a,textarea,select')) ||
            event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
        const bounds = el.chat.getBoundingClientRect();
        panelDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: bounds.left, top: bounds.top, moved: false };
        try { el.chatDragHandle.setPointerCapture(event.pointerId); } catch (_) { }
      });
      el.chatDragHandle.addEventListener('pointermove', (event) => {
        if (!panelDrag || event.pointerId !== panelDrag.id) return;
        const dx = event.clientX - panelDrag.x, dy = event.clientY - panelDrag.y;
        if (!panelDrag.moved && Math.hypot(dx, dy) < 5) return;
        panelDrag.moved = true;
        event.preventDefault();
        el.chat.classList.add('is-dragging');
        placeChatPanel(panelDrag.left + dx, panelDrag.top + dy, false);
      });
      const finishPanelDrag = (event) => {
        if (!panelDrag || event.pointerId !== panelDrag.id) return;
        if (panelDrag.moved) saveChatPreferences();
        panelDrag = null;
        el.chat.classList.remove('is-dragging');
      };
      el.chatDragHandle.addEventListener('pointerup', finishPanelDrag);
      el.chatDragHandle.addEventListener('pointercancel', finishPanelDrag);
      el.chatDragHandle.addEventListener('lostpointercapture', finishPanelDrag);
    }

    if (el.chatResizeHandle) {
      let resizeDrag = null;
      const rtl = () => {
        const root = document.documentElement;
        return !!(root && (root.dir === 'rtl' || (root.getAttribute && root.getAttribute('dir') === 'rtl')));
      };
      el.chatResizeHandle.addEventListener('pointerdown', (event) => {
        if (session.chatDocked) return;
        const bounds = el.chat.getBoundingClientRect();
        resizeDrag = {
          id: event.pointerId, x: event.clientX, y: event.clientY,
          left: bounds.left, top: bounds.top,
          width: bounds.width || Number(session.chatPreferences.panelWidth) || 400,
          height: bounds.height || Number(session.chatPreferences.panelHeight) || 620,
          rtl: rtl()
        };
        try { el.chatResizeHandle.setPointerCapture(event.pointerId); } catch (_) { }
        event.preventDefault();
      });
      el.chatResizeHandle.addEventListener('pointermove', (event) => {
        if (!resizeDrag || event.pointerId !== resizeDrag.id) return;
        const dx = resizeDrag.rtl ? event.clientX - resizeDrag.x : resizeDrag.x - event.clientX;
        const width = U.clamp(Math.round(resizeDrag.width + dx), 280, 560);
        const height = U.clamp(Math.round(resizeDrag.height + event.clientY - resizeDrag.y), 240, 760);
        session.chatPreferences.panelWidth = width;
        session.chatPreferences.panelHeight = height;
        updateChatViewControls();
        const left = resizeDrag.rtl ? resizeDrag.left : resizeDrag.left - (width - resizeDrag.width);
        placeChatPanel(left, resizeDrag.top, false);
        event.preventDefault();
      });
      const finishResize = (event) => {
        if (!resizeDrag || event.pointerId !== resizeDrag.id) return;
        saveChatPreferences();
        resizeDrag = null;
      };
      el.chatResizeHandle.addEventListener('pointerup', finishResize);
      el.chatResizeHandle.addEventListener('pointercancel', finishResize);
      el.chatResizeHandle.addEventListener('lostpointercapture', finishResize);
      el.chatResizeHandle.addEventListener('keydown', (event) => {
        const step = event.shiftKey ? 40 : 20;
        if (event.key === 'ArrowUp') setChatPreference('panelHeight', session.chatPreferences.panelHeight - step);
        else if (event.key === 'ArrowDown') setChatPreference('panelHeight', session.chatPreferences.panelHeight + step);
        else if (event.key === 'ArrowLeft') setChatPreference('panelWidth', session.chatPreferences.panelWidth + (rtl() ? step : -step));
        else if (event.key === 'ArrowRight') setChatPreference('panelWidth', session.chatPreferences.panelWidth + (rtl() ? -step : step));
        else return;
        event.preventDefault();
      });
    }

    window.addEventListener('resize', () => {
      if (Number.isFinite(session.chatPreferences.bubbleLeft) && Number.isFinite(session.chatPreferences.bubbleTop)) {
        placeChatWidget(session.chatPreferences.bubbleLeft, session.chatPreferences.bubbleTop, false);
      }
      if (session.chatOpen) positionChatPanel();
    });
    document.addEventListener('fullscreenchange', syncChatWidgetFullscreen);
    document.addEventListener('webkitfullscreenchange', syncChatWidgetFullscreen);
  }

  function safePreviewImage(raw) {
    try {
      const url = new URL(String(raw || '').trim());
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch (_) { return ''; }
  }

  function setYoutubeSearchStatus(message, isError) {
    if (!el.youtubeSearchStatus) return;
    el.youtubeSearchStatus.textContent = message || '';
    el.youtubeSearchStatus.hidden = !message;
    el.youtubeSearchStatus.classList.toggle('is-error', !!isError);
  }

  function youtubeSearchItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    let id = String(raw.id || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) id = U.parseYouTube(raw.url || '') || '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    const title = String(raw.title || '').replace(/\s+/g, ' ').trim().slice(0, 240) || 'فيديو يوتيوب';
    const author = String(raw.author || raw.channel || raw.uploader || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    let thumbnail = '';
    try {
      const image = new URL(String(raw.thumb || raw.thumbnail || '').trim());
      const host = image.hostname.toLowerCase();
      const trustedHost = host === 'i.ytimg.com' || host.endsWith('.ytimg.com') ||
        host === 'yt3.ggpht.com' || host.endsWith('.ggpht.com');
      if (image.protocol === 'https:' && trustedHost && !image.username && !image.password) thumbnail = image.href;
    } catch (_) { }
    if (!thumbnail) thumbnail = 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
    const duration = Number(raw.duration);
    return {
      id,
      url: 'https://www.youtube.com/watch?v=' + id,
      title,
      author,
      thumbnail,
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0
    };
  }

  function renderYoutubeSearchResults(items) {
    if (!el.youtubeSearchResults) return;
    youtubeSearchItems = items;
    el.youtubeSearchResults.setAttribute('aria-busy', 'false');
    if (!items.length) {
      el.youtubeSearchResults.innerHTML = '<div class="yt-room-search__empty">لم يُعثر على فيديوهات. جرّب عبارة أخرى.</div>';
      return;
    }
    el.youtubeSearchResults.innerHTML = items.map((item, index) =>
      '<article class="yt-room-result" role="listitem">' +
        '<img class="yt-room-result__thumb" src="' + U.esc(item.thumbnail) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' +
        '<div class="yt-room-result__body">' +
          '<h3 class="yt-room-result__title">' + U.esc(item.title) + '</h3>' +
          '<div class="yt-room-result__meta">' +
            (item.author ? '<span>' + U.esc(item.author) + '</span>' : '') +
            (item.duration ? '<span dir="ltr">' + U.fmtTime(item.duration) + '</span>' : '') +
          '</div>' +
          '<button class="btn btn--ghost yt-room-result__add" type="button" data-index="' + index + '">' +
            '<span class="ic" data-icon="plus" data-size="15"></span> أضف إلى قائمة الغرفة' +
          '</button>' +
        '</div>' +
      '</article>'
    ).join('');
    if (IC && IC.apply) IC.apply(el.youtubeSearchResults);
  }

  async function searchYoutubeInRoom(rawQuery) {
    const query = String(rawQuery || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (query.length < 2) {
      setYoutubeSearchStatus('اكتب حرفين على الأقل للبحث.', true);
      if (el.youtubeSearchInput) el.youtubeSearchInput.focus();
      return;
    }
    if (!el.youtubeSearchResults || !el.youtubeSearchSubmit) return;
    const version = ++youtubeSearchVersion;
    const endpoint = window.WTServer && typeof window.WTServer.api === 'function'
      ? window.WTServer.api('api/search') : 'api/search';
    const params = new URLSearchParams({ q: query, limit: '12', site: 'youtube', type: 'video' });
    el.youtubeSearchSubmit.disabled = true;
    el.youtubeSearchResults.setAttribute('aria-busy', 'true');
    el.youtubeSearchResults.innerHTML = '<div class="yt-room-search__empty">جارٍ البحث في يوتيوب…</div>';
    setYoutubeSearchStatus('جارٍ البحث عن «' + query + '»…');
    try {
      const response = await fetch(endpoint + '?' + params.toString(), {
        headers: { Accept: 'application/json' }, cache: 'no-store'
      });
      let data = null;
      try { data = await response.json(); } catch (_) { data = null; }
      if (version !== youtubeSearchVersion) return;
      if (!response.ok) {
        const message = data && typeof data.error === 'string' ? data.error : 'استجابة غير متوقعة (' + response.status + ')';
        throw new Error(message);
      }
      if (!data || !Array.isArray(data.items)) throw new Error('استجابة غير مفهومة من خدمة البحث.');
      const items = data.items.map(youtubeSearchItem).filter(Boolean);
      renderYoutubeSearchResults(items);
      setYoutubeSearchStatus(items.length
        ? 'عُثر على ' + items.length + ' فيديو. أضف ما تريد إلى قائمة الغرفة المشتركة.'
        : 'لا توجد نتائج لـ «' + query + '».');
    } catch (error) {
      if (version !== youtubeSearchVersion) return;
      el.youtubeSearchResults.setAttribute('aria-busy', 'false');
      el.youtubeSearchResults.innerHTML = '<div class="yt-room-search__empty">تعذّر إكمال البحث. تحقق من اتصال خادم البحث ثم أعد المحاولة.</div>';
      setYoutubeSearchStatus(error && error.message ? error.message : 'تعذّر البحث في يوتيوب.', true);
    } finally {
      if (version === youtubeSearchVersion) el.youtubeSearchSubmit.disabled = false;
    }
  }

  function openYoutubeSearch() {
    if (!el.youtubeSearchModal) return;
    el.youtubeSearchModal.hidden = false;
    el.youtubeSearchModal.setAttribute('aria-hidden', 'false');
    if (el.youtubeSearchInput) el.youtubeSearchInput.focus();
  }

  function closeYoutubeSearch() {
    if (!el.youtubeSearchModal) return;
    el.youtubeSearchModal.hidden = true;
    el.youtubeSearchModal.setAttribute('aria-hidden', 'true');
    if (el.youtubeSearchBtn) el.youtubeSearchBtn.focus();
  }

  function previewThumbFor(url, meta) {
    return safePreviewImage(meta && (meta.thumbnail || meta.thumb)) ||
      safePreviewImage(MediaPreview && MediaPreview.thumbnail ? MediaPreview.thumbnail(url) : '');
  }

  function updateQueuePreview(url, meta) {
    if (!el.queuePreview) return;
    const thumbnail = previewThumbFor(url, meta);
    const title = String(el.newTitle.value || (meta && meta.title) || 'معاينة الفيديو').trim();
    el.queuePreview.hidden = false;
    el.queuePreviewTitle.textContent = title || 'معاينة الفيديو';
    el.queuePreviewMeta.textContent = (meta && meta.author ? meta.author + ' · ' : '') + 'سيُضاف إلى قائمة الغرفة';
    el.queuePreviewMedia.innerHTML = thumbnail
      ? '<img src="' + U.esc(thumbnail) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
      : '<span class="ic">' + IC.html('film', 19) + '</span>';
  }

  function scheduleQueuePreview() {
    if (!el.queuePreview) return;
    clearTimeout(previewInputTimer);
    const raw = String(el.newUrl.value || '').trim();
    const previousUrl = previewInputUrl;
    const version = ++previewInputVersion;
    if (raw !== previousUrl) {
      previewInputTouched = false;
      el.newTitle.value = '';
    }
    previewInputUrl = raw;
    previewInputMeta = null;
    if (!raw) {
      el.queuePreview.hidden = true;
      return;
    }
    const local = MediaPreview && MediaPreview.localInfo ? MediaPreview.localInfo(raw) : null;
    updateQueuePreview(raw, local);
    previewInputTimer = setTimeout(async () => {
      if (!MediaPreview || typeof MediaPreview.describe !== 'function') return;
      const meta = await MediaPreview.describe(raw).catch(() => null);
      if (version !== previewInputVersion || raw !== previewInputUrl) return;
      previewInputMeta = meta;
      if (!previewInputTouched && meta && meta.title) {
        previewInputTouched = false;
        el.newTitle.value = String(meta.title).slice(0, 120);
      }
      updateQueuePreview(raw, meta);
    }, 280);
  }

  function resetQueuePreview() {
    clearTimeout(previewInputTimer);
    previewInputVersion++;
    previewInputUrl = '';
    previewInputMeta = null;
    previewInputTouched = false;
    if (el.queuePreview) el.queuePreview.hidden = true;
  }

  function renderQueueThumb(row, url, meta) {
    if (!row) return;
    const holder = row.querySelector('.queue-item__thumb');
    if (!holder) return;
    const thumbnail = previewThumbFor(url, meta);
    if (thumbnail) holder.innerHTML = '<img src="' + U.esc(thumbnail) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
  }

  function fetchQueueMetadata(item) {
    if (!MediaPreview || typeof MediaPreview.describe !== 'function' || !item || !item.url) return;
    const url = String(item.url);
    if (queueMetadata.has(url) || queueMetadataPending.has(url)) return;
    queueMetadataPending.add(url);
    MediaPreview.describe(url).then(meta => {
      if (!meta || (!usefulMediaTitle(meta.title) && !safePreviewImage(meta.thumbnail || meta.thumb))) return;
      queueMetadata.set(url, meta);
      const rows = el.queueList.querySelectorAll('.queue-item');
      rows.forEach(row => {
        if (String(row.getAttribute('data-queue-id') || '') !== String(item.id || '')) return;
        renderQueueThumb(row, url, meta);
        const title = row.querySelector('.queue-item__body strong');
        if (title && !usefulMediaTitle(item.title) && meta.title) title.textContent = meta.title;
      });
    }).catch(() => { /* لا نوقف قائمة الغرفة إن غابت بيانات المعاينة */ })
      .finally(() => queueMetadataPending.delete(url));
  }

  /* ============================== قائمة التشغيل المشتركة ============================== */
  function setQueue(items) {
    session.queue = Array.isArray(items) ? items.slice() : [];
    renderQueue(!el.playlistModal.hidden);
  }

  function renderQueue(loadMetadata) {
    const queue = session.queue || [];
    if (queuePreviewObserver) { queuePreviewObserver.disconnect(); queuePreviewObserver = null; }
    el.playlistCount.textContent = String(queue.length);
    el.queueEmpty.hidden = queue.length > 0;
    if (!queue.length) { el.queueList.innerHTML = ''; return; }
    el.queueList.innerHTML = queue.map((item, index) => {
      const cached = queueMetadata.get(String(item.url || '')) || null;
      const title = usefulMediaTitle(item.title) || usefulMediaTitle(cached && cached.title) || item.url || 'فيديو';
      const thumbnail = safePreviewImage(item.thumbnail || item.thumb) || safePreviewImage(cached && (cached.thumbnail || cached.thumb)) ||
        safePreviewImage(MediaPreview && MediaPreview.thumbnail ? MediaPreview.thumbnail(item.url) : '');
      const thumb = thumbnail
        ? '<img src="' + U.esc(thumbnail) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
        : '<span class="ic">' + IC.html('film', 17) + '</span>';
      const canRemove = session.role === 'owner' || session.role === 'organizer' || item.addedByClient === session.clientId || item.added_by_client === session.clientId;
      return '<article class="queue-item" data-queue-id="' + U.esc(item.id) + '">' +
        '<span class="queue-item__index">' + String(index + 1).padStart(2, '0') + '</span>' +
        '<span class="queue-item__thumb" data-queue-preview-index="' + index + '">' + thumb + '</span>' +
        '<span class="queue-item__body"><strong>' + U.esc(title) + '</strong><small dir="ltr">' + U.esc(item.url || '') + '</small>' +
        '<small>أُضيف بواسطة ' + U.esc(item.addedBy || item.added_by || 'مشارك') + '</small></span>' +
        (canControl() ? '<button type="button" class="queue-item__play" data-play-queue="' + U.esc(item.id) + '" aria-label="تشغيل الآن">' + IC.html('play', 16) + '</button>' : '') +
        (canRemove ? '<button type="button" class="queue-item__remove" data-remove-queue="' + U.esc(item.id) + '" aria-label="إزالة من القائمة">' + IC.html('x', 16) + '</button>' : '') +
        '</article>';
    }).join('');

    if (loadMetadata) {
      const holders = el.queueList.querySelectorAll('.queue-item__thumb');
      const needsMetadata = (item) => {
        const cached = queueMetadata.get(String(item.url || '')) || null;
        const thumb = safePreviewImage(item.thumbnail || item.thumb) || safePreviewImage(cached && (cached.thumbnail || cached.thumb)) ||
          safePreviewImage(MediaPreview && MediaPreview.thumbnail ? MediaPreview.thumbnail(item.url) : '');
        const title = usefulMediaTitle(item.title) || usefulMediaTitle(cached && cached.title);
        return !thumb || !title;
      };
      if (typeof IntersectionObserver === 'function') {
        const observer = new IntersectionObserver(entries => {
          entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const index = Number(entry.target.getAttribute('data-queue-preview-index'));
            if (Number.isInteger(index) && queue[index]) fetchQueueMetadata(queue[index]);
            observer.unobserve(entry.target);
          });
        }, { root: el.queueList, rootMargin: '120px' });
        queuePreviewObserver = observer;
        queue.forEach((item, index) => {
          if (needsMetadata(item) && holders[index]) observer.observe(holders[index]);
        });
      } else {
        let requested = 0;
        queue.forEach(item => {
          if (needsMetadata(item) && requested < 8) { requested++; fetchQueueMetadata(item); }
        });
      }
    }

    el.queueList.querySelectorAll('[data-play-queue]').forEach(btn => btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-play-queue');
      const item = queue.find(x => String(x.id) === String(id));
      if (item) playQueueItem(item);
    }));
    el.queueList.querySelectorAll('[data-remove-queue]').forEach(btn => btn.addEventListener('click', () => {
      removeQueueItem(btn.getAttribute('data-remove-queue'));
    }));
  }

  let queueAddInFlight = false;
  async function addQueueItem() {
    if (queueAddInFlight) return;
    queueAddInFlight = true;
    el.applyUrlBtn.disabled = true;
    try {
      const rawUrl = String(el.newUrl.value || '').trim();
      const parsed = U.parseWatchUrl(rawUrl);
      if (!parsed) { U.toast('الرابط غير صالح — أدخل رابط يوتيوب أو mp4 أو m3u8', 'error'); el.newUrl.focus(); return; }
      /* رابط قائمة يوتيوب صافية → نافذة استيراد، ورابط فيديو مع list= يبقى فيديو واحداً. */
      if (parsed.kind === 'youtube-playlist') {
        if (window.WTSuggest && window.WTUpNext && window.WTSuggest.parseListUrl(rawUrl)) {
          try {
            if (await window.WTUpNext.importFromUrl(rawUrl)) return;
          } catch (err) { console.error(err); }
        }
        U.toast('تعذّر استيراد قائمة يوتيوب — تحقق من أن القائمة عامة ثم أعد المحاولة', 'error', 3200);
        return;
      }
      if (!session.transport || typeof session.transport.addQueueItem !== 'function') {
        U.toast('قائمة التشغيل غير متاحة في وضع الاتصال الحالي', 'warn'); return;
      }
      let title = U.cleanName(el.newTitle.value);
      let meta = previewInputUrl === rawUrl ? previewInputMeta : null;
      if (!title && parsed.kind === 'youtube' && MediaPreview && typeof MediaPreview.video === 'function') {
        meta = await MediaPreview.video(parsed.id).catch(() => null);
        if (meta && meta.title) {
          title = U.cleanName(meta.title);
          if (!previewInputTouched) el.newTitle.value = title;
          previewInputMeta = meta;
          updateQueuePreview(rawUrl, meta);
        }
      }
      title = title || (meta && U.cleanName(meta.title)) || parsed.label || 'فيديو';
      const item = { url: parsed.src, title: title.slice(0, 120), addedBy: session.name, addedByClient: session.clientId };
      const result = await session.transport.addQueueItem(item);
      if (Array.isArray(result)) setQueue(result);
      el.newUrl.value = '';
      el.newTitle.value = '';
      resetQueuePreview();
      el.changeBar.hidden = true;
      U.toast('أُضيف الفيديو إلى قائمة الغرفة', 'success', 2200);
    } catch (err) {
      U.toast(err && err.message ? err.message : 'تعذّر إضافة الفيديو — تحقق من الاتصال ثم أعد المحاولة', 'error', 3200);
    } finally {
      queueAddInFlight = false;
      el.applyUrlBtn.disabled = false;
    }
  }

  /**
   * إضافة دفعة إلى قائمة الغرفة (لاستيراد قوائم يوتيوب).
   * تُضيف واحداً واحداً عبر الناقل نفسه، فتصل للجميع بنفس طريقة الإضافة اليدوية.
   * @param {Array<{url:string,title?:string,fromPlaylist?:string}>} items
   * @param {(done:number,total:number)=>void} [onProgress]
   * @returns {Promise<number>} عدد ما أُضيف فعلاً
   */
  async function addQueueItems(items, onProgress) {
    const list = (items || []).filter(Boolean);
    if (!list.length) return 0;
    if (!session.transport || typeof session.transport.addQueueItem !== 'function') {
      U.toast('قائمة التشغيل غير متاحة في وضع الاتصال الحالي', 'warn');
      return 0;
    }
    let added = 0;
    for (let i = 0; i < list.length; i++) {
      const parsed = U.parseWatchUrl(list[i].url);
      if (!parsed) continue;
      try {
        const result = await session.transport.addQueueItem({
          url: parsed.src,
          title: U.cleanName(list[i].title) || parsed.label || 'فيديو',
          addedBy: session.name,
          addedByClient: session.clientId,
          fromPlaylist: list[i].fromPlaylist || ''
        });
        if (Array.isArray(result)) setQueue(result);
        added++;
      } catch (err) { /* نتابع مع بقية الدفعة */ }
      if (onProgress) onProgress(added, list.length);
    }
    return added;
  }

  async function removeQueueItem(id) {
    if (!session.transport || typeof session.transport.removeQueueItem !== 'function') return;
    try {
      const result = await session.transport.removeQueueItem(id);
      if (Array.isArray(result)) setQueue(result);
    } catch (err) { U.toast('تعذّر إزالة الفيديو من القائمة', 'error', 2600); }
  }

  /**
   * تشغيل التالي من قائمة الانتظار وإزالته منها — يُستدعى عند انتهاء الفيديو.
   * ينفّذه كاتب الحالة الحالي فقط، لتجنب تشغيل العنصر نفسه من عدة مشاركين بالتزامن.
   * @returns {boolean} true إن كان هناك تالٍ وتم تشغيله
   */
  function advanceQueue() {
    if (!canControl()) return false;
    const queue = session.queue || [];
    if (!queue.length) return false;
    /* One live tab consumes the shared queue; otherwise every player ending together duplicates it. */
    if (!canAutoAdvance()) return true;
    const next = queue[0];
    playQueueItem(next);
    if (session.transport && typeof session.transport.removeQueueItem === 'function') {
      session.transport.removeQueueItem(next.id)
        .then(result => { if (Array.isArray(result)) setQueue(result); })
        .catch(() => { /* تبقى البطاقة إن تعذّرت الإزالة */ });
    }
    return true;
  }

  /** فيديو مُرسَل من صفحة البحث: يُضاف إلى القائمة عند دخول الغرفة */
  async function importPendingQueue() {
    const key = 'wt:pending-queue:' + roomId;
    let items = null;
    try { items = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { items = null; }
    if (!Array.isArray(items) || !items.length) return;
    try { sessionStorage.removeItem(key); } catch (e) { /* التخزين محجوب */ }
    const added = await addQueueItems(items);
    if (added) U.toast('أُضيف ' + added + ' فيديو إلى قائمة الانتظار', 'success', 2800);
    else U.toast('تعذّر إضافة الفيديو إلى قائمة الانتظار', 'warn', 2600);
  }

  function playQueueItem(item) {
    if (!requireControl()) return;
    const parsed = U.parseWatchUrl(item && item.url);
    if (!parsed) { U.toast('رابط الفيديو في القائمة غير صالح', 'error'); return; }
    st.url = parsed.src;
    st.kind = parsed.kind;
    st.pos = 0;
    st.playing = true;
    session.lastAppliedRev = -1;
    loadVideo(parsed, { title: item.title || parsed.label || '' });
    publish({ force: true });
    el.playlistModal.hidden = true;
    sysMessage('بدأ ' + session.name + ' عرض «' + (item.title || parsed.label) + '»');
  }

  /* ============================== الحالة والشريط ============================== */
  function setStatus(state, detail) {
    const map = {
      connecting: { txt: 'يتصل…', cls: 'is-connecting', pulse: true },
      online: { txt: 'متصل', cls: 'is-online', pulse: true },
      local: { txt: 'محلي', cls: 'is-local', pulse: false },
      offline: { txt: 'يعيد الاتصال', cls: 'is-offline', pulse: true }
    };
    const m = map[state] || map.offline;
    if (el.statusBadge) {
      el.statusBadge.className = 'badge room-connection ' + m.cls;
      el.statusBadge.setAttribute('data-state', state || 'offline');
      el.statusBadge.title = detail || 'حالة اتصال الغرفة';
    }
    if (el.statusText) el.statusText.textContent = m.txt;
    const dot = el.statusBadge && el.statusBadge.querySelector('.dot');
    if (dot) dot.className = 'dot' + (m.pulse ? ' dot--pulse' : '');
    if (detail && el.roomSub) el.roomSub.textContent = detail;
  }

  /* ============================== ربط الواجهة ============================== */
  function wireUI() {
    restoreChatDraft();
    updateFullscreenButton();
    /* ---- زر التشغيل المخصص في وسط الفيديو ---- */
    const togglePlay = () => {
      if (session.localMiniPlayback) {
        if (!player.isReady()) return;
        if (player.isPlaying()) player.pause(); else player.play();
        updatePlayIcon();
        updateMiniPlayerTitle();
        return; // Local mini playback is deliberately not published into the newly selected room.
      }
      if (!requireControl()) return;
      if (!player.isReady()) {
        if (!st.url) return openChangeBar();
        return U.toast('لم يكتمل تحميل الفيديو بعد', 'warn');
      }
      if (player.isPlaying()) { player.pause(); st.playing = false; }
      else {
        if (el.player) el.player.classList.remove('is-youtube-ended');
        player.play();
        st.playing = true;
      }
      updatePlayIcon();
      pokeVideoUI();
      localControl('toggle');
    };
    if (el.playPause) el.playPause.addEventListener('click', togglePlay);
    if (el.clickLayer) {
      el.clickLayer.addEventListener('click', () => {
        /* A tap on the video surface only reveals controls; playback changes via the visible button. */
        pokeVideoUI();
      });
    }

    if (el.progressBar) {
      el.progressBar.addEventListener('pointerdown', onProgressPointerDown);
      el.progressBar.addEventListener('pointermove', onProgressPointerMove);
      el.progressBar.addEventListener('pointerup', event => finishProgressPointer(event, false));
      el.progressBar.addEventListener('pointercancel', event => finishProgressPointer(event, true));
      el.progressBar.addEventListener('pointerleave', () => {
        if (!progressDragging && el.progressTip) el.progressTip.hidden = true;
      });
      el.progressBar.addEventListener('keydown', onProgressKeyDown);
    }

    if (el.videoFullscreen) el.videoFullscreen.addEventListener('click', async () => {
      pokeVideoUI();
      const fullscreen = currentFullscreenElement();
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (fullscreen === el.stage) {
        if (!exit) { U.toast('تعذّر الخروج من وضع ملء الشاشة في هذا المتصفح.', 'warn'); return; }
        try { await exit.call(document); }
        catch (error) { U.toast('تعذّر الخروج من وضع ملء الشاشة.', 'warn'); }
        return;
      }
      if (el.stage.classList.contains('is-app-fullscreen')) {
        setAppFullscreen(false);
        return;
      }
      if (fullscreen && exit) {
        try { await exit.call(document); }
        catch (error) { U.toast('أغلق وضع ملء الشاشة الحالي أولاً', 'warn'); return; }
      }

      /* On iPhone/iPad keep inline playback in Safari and let the user choose its native fullscreen player. */
      const video = player && player._video;
      const preferNativeVideoFullscreen = isIOSDevice() ||
        !!(video && typeof video.webkitEnterFullscreen === 'function');
      if (preferNativeVideoFullscreen) {
        if (player.isReady() && typeof player.enterNativeFullscreen === 'function') {
          const nativeRequest = player.enterNativeFullscreen();
          if (nativeRequest) {
            try { if (await nativeRequest) return; }
            catch (error) { /* نتابع إلى عناصر التحكم الأصلية للفيديو */ }
          }
        }
        if (video) {
          if (typeof player.showNativeControls === 'function' && player.showNativeControls()) {
            U.toast('لم يفتح المتصفح مشغّل الفيديو تلقائياً؛ استخدم زر ملء الشاشة داخل أدوات الفيديو.', 'warn', 5000);
            return;
          }
          U.toast('تعذّر فتح مشغّل الفيديو الأصلي على هذا الجهاز.', 'warn', 5000);
          return;
        }
      }

      const request = el.stage.requestFullscreen || el.stage.webkitRequestFullscreen;
      if (!request) {
        /* آخر بديل للمتصفحات التي لا تتيح Fullscreen API للعناصر. */
        setAppFullscreen(true);
        return;
      }
      try {
        const result = el.stage.requestFullscreen
          ? request.call(el.stage, { navigationUI: 'hide' })
          : request.call(el.stage);
        if (result && typeof result.then === 'function') await result;
        syncChatWidgetFullscreen();
      } catch (error) {
        /* لا نعرض CSS كأنه ملء شاشة حقيقي بعد رفض طلب المتصفح. */
        syncChatWidgetFullscreen();
        U.toast('لم يسمح المتصفح بملء الشاشة. اضغط الزر مجدداً أو استخدم وضع ملء الشاشة في المتصفح.', 'warn', 5000);
      }
    });

    /* ---- أدوات المشاهدة ---- */
    el.addVideoBtn.addEventListener('click', openChangeBar);
    if (el.youtubeSearchBtn) el.youtubeSearchBtn.addEventListener('click', openYoutubeSearch);
    if (el.youtubeSearchClose) el.youtubeSearchClose.addEventListener('click', closeYoutubeSearch);
    if (el.youtubeSearchForm) el.youtubeSearchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      searchYoutubeInRoom(el.youtubeSearchInput && el.youtubeSearchInput.value);
    });
    if (el.youtubeSearchModal) el.youtubeSearchModal.addEventListener('click', (event) => {
      if (event.target === el.youtubeSearchModal) closeYoutubeSearch();
    });
    if (el.youtubeSearchResults) el.youtubeSearchResults.addEventListener('click', async (event) => {
      const button = event.target && event.target.closest ? event.target.closest('[data-index]') : null;
      if (!button || button.tagName !== 'BUTTON' || button.disabled) return;
      const index = Number(button.getAttribute('data-index'));
      const item = youtubeSearchItems[index];
      if (!item) return;
      button.disabled = true;
      button.textContent = 'جارٍ الإضافة…';
      const added = await addQueueItems([{ url: item.url, title: item.title }]);
      if (added) {
        button.textContent = 'أُضيفت إلى القائمة ✓';
        button.classList.add('is-added');
        button.setAttribute('aria-label', 'أُضيف الفيديو إلى قائمة الغرفة');
        U.toast('أُضيف الفيديو إلى قائمة الغرفة المشتركة', 'success', 2400);
      } else {
        button.disabled = false;
        button.textContent = 'تعذّرت الإضافة — أعد المحاولة';
        setYoutubeSearchStatus('تعذّرت الإضافة إلى قائمة الغرفة. تحقق من الاتصال ثم أعد المحاولة.', true);
      }
    });
    el.messagesBtn.addEventListener('click', () => setChatOpen(!session.chatOpen));
    bindChatWidget();
    el.playlistBtn.addEventListener('click', () => { el.playlistModal.hidden = false; renderQueue(true); });
    el.playlistCloseBtn.addEventListener('click', () => { el.playlistModal.hidden = true; });
    el.playlistModal.addEventListener('click', (e) => { if (e.target === el.playlistModal) el.playlistModal.hidden = true; });
    el.favoriteCurrentBtn.addEventListener('click', toggleCurrentFavorite);
    el.cancelUrlBtn.addEventListener('click', () => { el.changeBar.hidden = true; resetQueuePreview(); });
    el.applyUrlBtn.addEventListener('click', addQueueItem);
    el.newUrl.addEventListener('input', scheduleQueuePreview);
    el.newTitle.addEventListener('input', () => {
      if (!previewInputTouched) previewInputTouched = true;
      if (previewInputUrl) updateQueuePreview(previewInputUrl, previewInputMeta);
    });
    el.newUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addQueueItem(); } });

    /* ---- القائمة الجانبية ---- */
    const setDrawerOpen = (open) => {
      el.drawer.classList.toggle('is-open', !!open);
      el.drawerScrim.hidden = !open;
      el.drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
      el.drawerOpenBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('drawer-open', !!open);
      /* preventScroll: منع تحريك الصفحة عند نقل التركيز (خاصة في RTL على الهاتف) */
      if (open) setTimeout(() => el.drawerCloseBtn.focus({ preventScroll: true }), 30);
      else el.drawerOpenBtn.focus({ preventScroll: true });
    };
    el.drawerOpenBtn.addEventListener('click', () => setDrawerOpen(true));
    el.drawerCloseBtn.addEventListener('click', () => setDrawerOpen(false));
    el.drawerScrim.addEventListener('click', () => setDrawerOpen(false));
    if (el.miniBrowseActionBtn) el.miniBrowseActionBtn.addEventListener('click', () => {
      setDrawerOpen(false);
      openRoomPicker();
    });
    if (el.miniBrowseRoomsBtn) el.miniBrowseRoomsBtn.addEventListener('click', openRoomPicker);
    if (el.miniRestoreBtn) el.miniRestoreBtn.addEventListener('click', () => {
      closeRoomPicker();
      setMiniMode(false);
    });
    if (el.roomPickerCloseBtn) el.roomPickerCloseBtn.addEventListener('click', closeRoomPicker);
    if (el.roomPickerRefreshBtn) el.roomPickerRefreshBtn.addEventListener('click', refreshRoomPicker);
    if (el.roomPickerSearch) el.roomPickerSearch.addEventListener('input', renderRoomPickerList);
    if (el.roomPickerList) el.roomPickerList.addEventListener('click', event => {
      const button = event.target && event.target.closest ? event.target.closest('[data-room-id]') : null;
      if (!button || button.disabled) return;
      const id = button.getAttribute('data-room-id') || '';
      const room = roomPickerRooms.find(item => String(item.id).toUpperCase() === String(id).toUpperCase());
      if (room) switchRoom(room);
    });
    if (el.roomPickerModal) el.roomPickerModal.addEventListener('click', event => {
      if (event.target === el.roomPickerModal) closeRoomPicker();
    });

    /* ---- نسخ ومشاركة ---- */
    /* الرابط يحمل كود الغرفة + رابط الفيديو، فيلتحق الصديق بنفس المشاهدة
       حتى لو تأخّرت حالة الغرفة في الوصول */
    const roomUrl = () => {
      const base = location.origin + location.pathname.replace(/[^/]*$/, '') + 'room.html?id=' + roomId;
      return st.url ? base + '&v=' + encodeURIComponent(st.url) : base;
    };
    const copy = async (text, okMsg) => {
      const done = await U.copyText(text);
      U.toast(done ? okMsg : 'تعذّر النسخ — انسخه يدوياً: ' + text, done ? 'success' : 'error', done ? 2200 : 6000);
    };
    el.copyCodeBtn.addEventListener('click', () => copy(roomId, 'تم نسخ كود الغرفة'));
    el.copyLinkBtn.addEventListener('click', () => copy(roomUrl(), 'تم نسخ رابط الغرفة'));

    if (navigator.share) {
      el.shareBtn.hidden = false;
      el.shareBtn.addEventListener('click', () => {
        navigator.share({ title: 'شاهدوا معي', text: 'انضم إلى غرفتي في WatchTogether', url: roomUrl() }).catch(() => { });
      });
    }

    /* ---- QR ---- */
    el.qrBtn.addEventListener('click', () => {
      const url = roomUrl();
      el.qrUrl.textContent = url;
      el.qrBox.innerHTML = '';
      try {
        if (window.qrcode) {
          const qr = window.qrcode(0, 'M');
          qr.addData(url);
          qr.make();
          el.qrBox.innerHTML = qr.createImgTag(5, 8);
        } else {
          el.qrBox.innerHTML = '<p style="color:#111;font-size:13px">مكتبة QR غير متوفرة</p>';
        }
      } catch (e) {
        el.qrBox.innerHTML = '<p style="color:#111;font-size:13px">تعذّر إنشاء QR</p>';
      }
      el.qrModal.hidden = false;
    });
    el.qrClose.addEventListener('click', () => { el.qrModal.hidden = true; });
    el.qrCopy.addEventListener('click', () => copy(roomUrl(), 'تم نسخ رابط الغرفة'));
    el.qrModal.addEventListener('click', (e) => { if (e.target === el.qrModal) el.qrModal.hidden = true; });

    /* ---- تشخيص الاتصال ---- */
    if (el.diagBtn) el.diagBtn.addEventListener('click', () => openDiag());
    if (el.diagCloseBtn) el.diagCloseBtn.addEventListener('click', () => closeDiag());
    if (el.diagRunBtn) el.diagRunBtn.addEventListener('click', () => runDiagnostics());
    if (el.diagModal) el.diagModal.addEventListener('click', (e) => { if (e.target === el.diagModal) closeDiag(); });
    if (el.diagReconnectBtn) el.diagReconnectBtn.addEventListener('click', async () => {
      closeDiag();
      await reconnect();
    });
    if (el.diagCopyBtn) el.diagCopyBtn.addEventListener('click', async () => {
      const r = session.lastReport;
      const sb = r && r.supabase;
      const lines = [
        'WatchTogether — تقرير تشخيص الاتصال',
        'التاريخ: ' + new Date().toLocaleString('ar-DZ'),
        'الغرفة: ' + roomId,
        'السيرفر المستخدم: ' + (r && r.active ? r.active.label : '—'),
        'المشروع: ' + (sb ? sb.url : '—'),
        'المفتاح: ' + (sb ? sb.key : '—'),
        'REST: ' + (sb && sb.rest && sb.rest.ok ? 'يعمل (' + sb.rest.ms + 'ms)' : 'فشل'),
        'جدول rooms: ' + (sb && sb.tables && sb.tables.rooms ? 'موجود' : 'مفقود'),
        'جدول messages: ' + (sb && sb.tables && sb.tables.messages ? 'موجود' : 'مفقود'),
        'عمود رابط الوسائط media_url: ' + (sb && sb.media && sb.media.columns ? 'موجود' : 'مفقود (اختياري — 08-room-media.sql)'),
        'عمود نصّ الرسالة: ' + (sb && sb.messageField ? sb.messageField : 'غير معروف (body المتوقع)'),
        'جدول room_members (الأدوار): ' + (sb && sb.tables && sb.tables.room_members ? 'موجود' : 'مفقود'),
        'جدول room_queue (قائمة التشغيل): ' + (sb && sb.tables && sb.tables.room_queue ? 'موجود' : 'مفقود'),
        'جدول presence (قديم/اختياري): ' + (sb && sb.tables && sb.tables.presence ? 'موجود' : 'مفقود'),
        'Realtime: ' + (sb && sb.realtime && sb.realtime.ok ? 'يعمل' : 'لا يعمل'),
        ''
      ];
      ((sb && (sb.problems || []).concat(sb.warnings || [])) || []).forEach(p => {
        lines.push('• ' + (p.title || ''), '  ' + (p.detail || ''), '  الحل: ' + (p.fix || ''), '');
      });
      await copy(lines.join('\n'), 'تم نسخ التقرير');
    });

    /* ---- الحساب ---- */
    el.sbMeBtn.addEventListener('click', () => { paintMe(); el.meModal.hidden = false; });
    el.meClose.addEventListener('click', () => { el.meModal.hidden = true; });
    el.meModal.addEventListener('click', (e) => { if (e.target === el.meModal) el.meModal.hidden = true; });
    el.meSave.addEventListener('click', async () => {
      const name = U.cleanName(el.meNameInput.value);
      if (name.length < 2) return U.toast('اسم قصير جداً', 'error');
      session.name = name;
      U.store.set('name', name);
      if (Auth && Auth.currentUser && Auth.currentUser() && !Auth.currentUser().guest) {
        try { await Auth.updateName(name); } catch (e) { /* غير حرج */ }
      }
      paintMe();
      addMember(session.clientId, name, { me: true });
      pingPresence(false);
      publish();
      el.meModal.hidden = true;
      U.toast('تم تحديث اسمك', 'success');
    });
    el.meSignout.addEventListener('click', async () => {
      if (Auth) await Auth.signOut();
      location.href = 'auth.html';
    });

    /* ---- مغادرة ---- */
    el.leaveBtn.addEventListener('click', async () => {
      if (!confirm('مغادرة الغرفة؟')) return;
      el.leaveBtn.disabled = true;
      const label = el.leaveBtn.querySelector('span:last-child');
      if (label) label.textContent = 'جارٍ إنهاء الاتصال…';
      try {
        await goodbye(false);
      } finally {
        location.href = 'rooms.html';
      }
    });

    /* ---- الرسائل ---- */
    el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitChat();
    });
    if (el.composerBarCancel) el.composerBarCancel.addEventListener('click', () => {
      const wasEdit = !!session.editing;
      clearComposer();
      /* إلغاء التعديل يمسح المسودة؛ إلغاء الرد يُبقي ما كتبه المستخدم */
      if (wasEdit && el.chatInput) { el.chatInput.value = ''; clearChatDraft(); autosize(); }
    });
    el.chatInput.addEventListener('input', () => {
      autosize();
      saveChatDraft();
      if (session.chatOpen) requestAnimationFrame(positionChatPanel);
      if (!String(el.chatInput.value || '').trim()) { stopTypingSignal(); return; }
      const now = Date.now();
      if (session.ready && session.transport && (!session.isTyping || now - session.lastTypingSent > 1600)) {
        session.lastTypingSent = now;
        session.isTyping = true;
        sendTypingSignal(true);
      }
    });
    el.chatInput.addEventListener('blur', stopTypingSignal);
    el.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitChat();
      }
    });
    el.clearChatBtn.addEventListener('click', () => {
      hideMsgMenu();
      pendingReactions.clear();
      el.chatBody.innerHTML = '';
      el.chatEmpty.style.display = '';
      el.chatBody.appendChild(el.chatEmpty);
      clearComposer();
      updateChatCount();
    });
    if (el.refreshChatBtn) el.refreshChatBtn.addEventListener('click', () => { refreshChat(); });

    /* ---- الوسائط: زر الإرفاق · اختيار الملفات · الإفلات · اللصق ---- */
    if (el.attachBtn && el.mediaInput) {
      el.attachBtn.addEventListener('click', () => {
        if (!mediaEnabled()) { U.toast('إرفاق الوسائط غير مفعّل', 'warn'); return; }
        try { el.mediaInput.click(); } catch (e) { }
      });
      el.mediaInput.addEventListener('change', () => {
        const files = el.mediaInput.files;
        handleFiles(files);
        try { el.mediaInput.value = ''; } catch (e) { }
      });
    }

    /* الإفلات فوق صندوق الرسائل */
    if (el.chat) {
      let dragDepth = 0;
      const carriesFiles = (e) => {
        const dt = e && e.dataTransfer;
        if (!dt) return false;
        const types = dt.types;
        if (!types) return false;
        for (let i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
        return false;
      };
      el.chat.addEventListener('dragenter', (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        dragDepth++;
        showDropOverlay(true);
      });
      el.chat.addEventListener('dragover', (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        if (e.dataTransfer) { try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { } }
      });
      el.chat.addEventListener('dragleave', (e) => {
        /* ما زال المؤشّر داخل الصندوق (تنقّل بين العناصر) → لا نخفي الطبقة */
        const to = e && e.relatedTarget;
        if (to && el.chat.contains && el.chat.contains(to)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) showDropOverlay(false);
      });
      el.chat.addEventListener('drop', (e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        dragDepth = 0;
        showDropOverlay(false);
        if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
      });
    }

    /* اللصق من الحافظة (صورة أو فيديو) */
    if (el.chatInput) {
      el.chatInput.addEventListener('paste', (e) => {
        const dt = e && e.clipboardData;
        if (!dt || !dt.files || !dt.files.length) return;
        const files = Array.from(dt.files).filter(f => f && typeof f.type === 'string' &&
          (f.type.indexOf('image/') === 0 || f.type.indexOf('video/') === 0));
        if (!files.length) return;
        e.preventDefault();
        handleFiles(files);
      });
    }

    /* منع المتصفح من فتح الملف عند الإفلات خارج صندوق الرسائل */
    ['dragover', 'drop'].forEach((name) => {
      window.addEventListener(name, (e) => {
        const dt = e && e.dataTransfer;
        if (!dt || !dt.types) return;
        let hasFiles = false;
        for (let i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') { hasFiles = true; break; }
        }
        if (!hasFiles) return;
        if (e.preventDefault) e.preventDefault();
        if (name === 'drop') showDropOverlay(false);
      });
    });

    updateMessagesBadge();
    bindMobileViewport();

    /* ---- اختصارات ---- */
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && el.roomPickerModal && !el.roomPickerModal.hidden) {
        e.preventDefault();
        closeRoomPicker();
        return;
      }
      if (e.key === 'Escape' && el.youtubeSearchModal && !el.youtubeSearchModal.hidden) {
        e.preventDefault();
        closeYoutubeSearch();
        return;
      }
      if (e.key === 'Escape' && session.msgMenu && !session.msgMenu.hidden) {
        e.preventDefault();
        hideMsgMenu(true);
        return;
      }
      if (e.key === 'Escape' && el.chatViewControls && !el.chatViewControls.hidden) {
        e.preventDefault();
        el.chatViewControls.hidden = true;
        if (el.chatViewBtn) el.chatViewBtn.setAttribute('aria-expanded', 'false');
        return;
      }
      const lightboxOpen = !!(Media && document.getElementById('mediaLightbox') && !document.getElementById('mediaLightbox').hidden);
      if (lightboxOpen) {
        if (e.key === 'Escape' && typeof Media.closeViewer === 'function') {
          e.preventDefault();
          Media.closeViewer();
          return;
        }
        if (e.key === 'ArrowLeft' && typeof Media.stepViewer === 'function') {
          e.preventDefault();
          Media.stepViewer(+1);
          return;
        }
        if (e.key === 'ArrowRight' && typeof Media.stepViewer === 'function') {
          e.preventDefault();
          Media.stepViewer(-1);
          return;
        }
        /* تكبير/تصغير العارض: + و- و0 */
        if ((e.key === '+' || e.key === '=') && typeof Media.stepViewerZoom === 'function') {
          e.preventDefault();
          Media.stepViewerZoom(1);
          return;
        }
        if ((e.key === '-' || e.key === '_') && typeof Media.stepViewerZoom === 'function') {
          e.preventDefault();
          Media.stepViewerZoom(-1);
          return;
        }
        if (e.key === '0' && typeof Media.resetViewerZoom === 'function') {
          e.preventDefault();
          Media.resetViewerZoom();
          return;
        }
      }
      const tag = (e.target.tagName || '').toLowerCase();
      const interactive = ['input', 'textarea', 'select', 'button', 'a', 'summary'].includes(tag) ||
        e.target.isContentEditable || (e.target.getAttribute && e.target.getAttribute('role') === 'slider');
      if (interactive && e.key !== 'Escape') return;
      if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key.toLowerCase() === 'c') copy(roomUrl(), 'تم نسخ رابط الغرفة');
      else if (e.key.toLowerCase() === 'd') setChatOpen(!session.chatOpen);
      else if (e.key === 'Escape') {
        if (Media && typeof Media.closeViewer === 'function') {
          const box = document.getElementById('mediaLightbox');
          if (box && !box.hidden) { Media.closeViewer(); return; }
        }
        if (!el.playlistModal.hidden) el.playlistModal.hidden = true;
        else if (el.diagModal && !el.diagModal.hidden) closeDiag();
        else if (!el.qrModal.hidden) el.qrModal.hidden = true;
        else if (!el.meModal.hidden) el.meModal.hidden = true;
        else if (el.drawer.classList.contains('is-open')) setDrawerOpen(false);
        else if (session.chatOpen) setChatOpen(false);
        else if (el.stage.classList.contains('is-app-fullscreen')) setAppFullscreen(false);
      }
    });

    /* ---- حفظ الحالة عند المغادرة (خروج آخر مستخدم) ---- */
    window.addEventListener('pagehide', () => { saveChatDraft(); goodbye(true); });
    window.addEventListener('beforeunload', () => { saveChatDraft(); goodbye(true); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        resetSyncPlaybackRate();
        goodbye(true, true); // Saving on tab switch is not leaving the room.
      } else if (session.ready) {
        if (!session.leaving) goodbyeTask = null; // A page restored from BFCache must start a fresh leave attempt.
        pingPresence(false);
        correctPlaybackDrift();
      }
    });
    window.addEventListener('focus', () => { if (session.chatOpen) { session.unread = 0; updateMessagesBadge(); } });
  }

  /* ============================== المشغّل المصغّر وتصفّح الغرف ============================== */
  let roomPickerRooms = [];
  let roomPickerRequest = 0;
  let roomSwitching = false;

  function roomIdentityFor(id) {
    let info = null;
    try { info = JSON.parse(sessionStorage.getItem('wt:create:' + id) || 'null'); } catch (_) { info = null; }
    const savedOwner = U.store.get('owner:' + id, '') || '';
    const owner = (info && info.ownerToken) || savedOwner || '';
    if (owner && !savedOwner) U.store.set('owner:' + id, owner);
    const key = 'wt:identity:' + id;
    let identity = null;
    try { identity = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (_) { identity = null; }
    const client = identity && identity.clientId || U.uid('c');
    const member = owner || (identity && identity.memberToken) || U.randomToken(32);
    if (!member) throw new Error('تعذّر إنشاء هوية آمنة للغرفة');
    try { sessionStorage.setItem(key, JSON.stringify({ clientId: client, memberToken: member })); } catch (_) { }
    return { info, savedOwner, owner, key, identity: { clientId: client, memberToken: member }, client, member };
  }

  function renderRoomPickerList() {
    if (!el.roomPickerList) return;
    const query = String(el.roomPickerSearch && el.roomPickerSearch.value || '').trim().toLowerCase();
    const rows = roomPickerRooms.filter(room => !query ||
      String(room.title || '').toLowerCase().includes(query) || String(room.id || '').toLowerCase().includes(query));
    el.roomPickerList.setAttribute('aria-busy', 'false');
    if (!rows.length) {
      el.roomPickerList.innerHTML = '<div class="room-picker__empty">' +
        (query ? 'لا توجد غرف تطابق البحث.' : 'لا توجد غرف متاحة حالياً.') + '</div>';
      return;
    }
    el.roomPickerList.innerHTML = rows.map(room => {
      const id = String(room.id || '').toUpperCase();
      const current = id === roomId;
      const count = room.presenceKnown && Number.isFinite(Number(room.participantCount))
        ? '<span class="room-picker__meta">' + U.esc(String(room.participantCount)) + ' مشارك</span>' : '';
      const video = room.videoUrl
        ? '<span class="room-picker__video"><span class="ic">' + IC.html('play', 13) + '</span> فيديو جارٍ</span>'
        : '<span class="room-picker__video is-empty"><span class="ic">' + IC.html('film', 13) + '</span> بانتظار فيديو</span>';
      return '<article class="room-picker__row" role="listitem">' +
        '<div class="room-picker__copy"><strong>' + U.esc(room.title || ('غرفة ' + id)) + '</strong>' +
        '<span class="room-picker__details"><code>' + U.esc(id) + '</code>' + count + '</span></div>' + video +
        '<button class="btn ' + (current ? 'btn--ghost' : 'btn--primary') + ' room-picker__join" type="button" data-room-id="' + U.esc(id) + '"' +
          (current || roomSwitching ? ' disabled' : '') + ' aria-label="' + (current ? 'أنت في هذه الغرفة' : 'الانتقال إلى ' + U.esc(room.title || id)) + '">' +
          (current ? 'أنت هنا' : 'انضم') + '</button>' +
        '</article>';
    }).join('');
  }

  async function refreshRoomPicker() {
    if (!el.roomPickerList || !el.roomPickerStatus) return;
    const request = ++roomPickerRequest;
    el.roomPickerStatus.textContent = 'جارٍ تحميل الغرف…';
    el.roomPickerList.setAttribute('aria-busy', 'true');
    el.roomPickerList.innerHTML = '<div class="room-picker__loading"><span class="spinner"></span> جارٍ تحميل الغرف…</div>';
    try {
      if (!window.WTRooms || typeof window.WTRooms.list !== 'function') throw new Error('قائمة الغرف غير متاحة');
      const result = await window.WTRooms.list();
      if (request !== roomPickerRequest) return;
      roomPickerRooms = Array.isArray(result && result.rooms) ? result.rooms : [];
      el.roomPickerStatus.textContent = roomPickerRooms.length
        ? 'اختر غرفة للانتقال إليها؛ سيبقى المشغّل ظاهراً طوال الوقت.'
        : 'لم نعثر على غرف متاحة في الوقت الحالي.';
      renderRoomPickerList();
    } catch (error) {
      if (request !== roomPickerRequest) return;
      roomPickerRooms = [];
      el.roomPickerStatus.textContent = error && error.message || 'تعذّر تحميل الغرف. تحقق من الاتصال ثم أعد المحاولة.';
      el.roomPickerList.setAttribute('aria-busy', 'false');
      el.roomPickerList.innerHTML = '<div class="room-picker__empty">تعذّر تحميل قائمة الغرف.</div>';
    }
  }

  function openRoomPicker() {
    setMiniMode(true);
    if (!el.roomPickerModal) return;
    el.roomPickerModal.hidden = false;
    if (el.roomPickerSearch) el.roomPickerSearch.value = '';
    refreshRoomPicker();
    if (el.roomPickerCloseBtn && el.roomPickerCloseBtn.focus) el.roomPickerCloseBtn.focus({ preventScroll: true });
  }

  function closeRoomPicker() {
    if (el.roomPickerModal) el.roomPickerModal.hidden = true;
    if (el.miniBrowseRoomsBtn && el.miniBrowseRoomsBtn.focus) el.miniBrowseRoomsBtn.focus({ preventScroll: true });
  }

  async function switchRoom(target) {
    const id = String(typeof target === 'string' ? target : target && target.id || '').toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(id)) {
      U.toast('رمز الغرفة غير صالح', 'error', 2600);
      return false;
    }
    if (id === roomId) { closeRoomPicker(); return true; }
    if (roomSwitching || enteringRoom) return false;

    let nextIdentity;
    try { nextIdentity = roomIdentityFor(id); }
    catch (error) {
      if (el.roomPickerStatus) el.roomPickerStatus.textContent = error.message || 'تعذّر تجهيز هوية الغرفة.';
      U.toast(error.message || 'تعذّر تجهيز هوية الغرفة', 'error', 3200);
      return false;
    }

    const roomInfo = typeof target === 'object' && target ? target : roomPickerRooms.find(room => room.id === id) || {};
    roomSwitching = true;
    setMiniMode(true);
    if (el.roomPickerStatus) el.roomPickerStatus.textContent = 'جارٍ الاتصال بغرفة ' + id + '…';
    if (el.roomPickerList) el.roomPickerList.querySelectorAll('[data-room-id]').forEach(button => { button.disabled = true; });

    saveChatDraft();
    saveChatPreferences();
    setChatOpen(false);
    const keepVideo = player.isReady();
    session.localMiniPlayback = keepVideo;
    clearAutoplayPrompt();
    try { await goodbye(false); } catch (_) { /* Continue with the destination room; cleanup is best effort. */ }
    clearInterval(session._persistTimer);
    clearInterval(session._pingTimer);
    clearInterval(session._uiTimer);
    clearInterval(session._driftTimer);
    clearTimeout(publishTimer);
    clearTimeout(playerUiHideTimer);
    if (session.transport && !transportClosed) {
      try { session.transport.close(); } catch (_) { }
    }
    if (!keepVideo && player && typeof player._clear === 'function') {
      try { player._clear(); } catch (_) { }
    }

    roomId = id;
    paramVideo = '';
    createInfo = nextIdentity.info;
    storedOwnerToken = nextIdentity.savedOwner;
    ownerToken = nextIdentity.owner;
    roomIdentityStorageKey = nextIdentity.key;
    roomIdentity = nextIdentity.identity;
    clientId = nextIdentity.client;
    memberToken = nextIdentity.member;
    session.clientId = clientId;
    session.memberToken = memberToken;
    session.ownerToken = ownerToken;
    session.transport = null;
    session.ready = false;
    session.leaving = false;
    session.role = 'viewer';
    session.isOwner = false;
    session.mode = '—';
    session.queue = [];
    session.roles = {};
    session.members = {};
    session.typingNames = Object.create(null);
    session.recentSent = {};
    session.replyTo = null;
    session.editing = null;
    session.msgMenu = null;
    session.unread = 0;
    session.isTyping = false;
    session.lastTypingSent = 0;
    session.lastChatSend = 0;
    session.lastAppliedRev = -1;
    session.lastAppliedAt = 0;
    session.lastRemoteAt = 0;
    session.revClock = 0;
    session.lastApplied = { rev: -1, by: '' };
    session.lastStateT = 0;
    session.clockOffset = 0;
    session.lastError = null;
    session.lastReport = null;
    session.pendingDrift = 0;
    session.applyingRemote = false;
    session.localMiniPlayback = keepVideo;
    session.attachments = [];
    if (!keepVideo) {
      session.videoParsed = null;
      session.videoTitle = '';
    }
    st = { url: '', kind: '', playing: false, pos: 0, t: 0, rev: 0, updatedBy: '', updatedByName: '' };
    if (!keepVideo) {
      mediaBuffering = false;
      renderPlayerPlaceholder();
    }
    goodbyeTask = null;
    transportClosed = false;
    session.leaving = false;

    session.roomTitle = String(roomInfo.title || U.store.get('roomTitle:' + id) || ('غرفة ' + id)).slice(0, 80);
    if (roomInfo.title) U.store.set('roomTitle:' + id, session.roomTitle);
    chatPreferencesKey = 'room-chat-layout:' + id;
    session.chatPreferences = readChatPreferences();
    chatDraftStorageKey = 'wt:chat-draft:' + id;
    if (el.chatInput) el.chatInput.value = '';
    clearComposer();
    try { restoreChatDraft(); } catch (_) { }
    if (el.chatBody) el.chatBody.innerHTML = '';
    if (el.chatEmpty) el.chatEmpty.style.display = '';
    session.chatOpen = false;
    session.chatDocked = false;
    if (el.chat) { el.chat.hidden = true; el.chat.setAttribute('aria-hidden', 'true'); }
    if (el.chatWidget) el.chatWidget.classList.remove('is-open', 'is-docked');
    renderMembers();
    renderQueue();
    renderTray();
    updateChatCount();
    updateMessagesBadge();
    updateControlAccess();
    updateMiniPlayerTitle();
    el.codeText.textContent = roomId;
    document.title = 'غرفة ' + roomId + ' — WatchTogether';
    if (el.roomSub) el.roomSub.textContent = 'جارٍ الاتصال بغرفة ' + roomId + '…';
    setStatus('connecting', 'جارٍ الاتصال بغرفة ' + roomId + '…');
    writeRoomAddress(false, roomInfo.mode || '', true);
    closeRoomPicker();

    try {
      await connect();
      if (!session.ready) {
        if (el.roomPickerStatus) el.roomPickerStatus.textContent = 'تعذّر إكمال الاتصال بالغرفة؛ المشغّل المصغّر ما زال يعمل.';
        U.toast('تعذّر الانضمام إلى الغرفة الجديدة؛ الفيديو الحالي مستمر', 'warn', 4200);
        return false;
      }
      U.toast('انتقلت إلى غرفة ' + roomId, 'success', 2200);
      return true;
    } finally {
      roomSwitching = false;
      updateMiniPlayerTitle();
    }
  }

  function openChangeBar() {
    el.changeBar.hidden = false;
    el.newUrl.value = '';
    el.newTitle.value = '';
    resetQueuePreview();
    el.newUrl.focus();
    el.changeBar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setVideoNow(raw) {
    if (!requireControl()) return false;
    const parsed = U.parseWatchUrl(raw);
    if (!parsed) { U.toast('رابط غير صالح — أدخل رابط يوتيوب أو mp4 أو m3u8', 'error'); return false; }
    st.url = parsed.src;
    st.kind = parsed.kind;
    st.pos = 0;
    st.playing = true;
    session.lastAppliedRev = -1;
    loadVideo(parsed);
    publish({ force: true });
    sysMessage('غيّر ' + session.name + ' الفيديو');
    return true;
  }

  /* ============================== الوداع وحفظ آخر حالة ============================== */
  let goodbyeTask = null;
  let transportClosed = false;
  function goodbye(keepAlive, saveOnly) {
    const t = session.transport;
    if (global.WTServer) global.WTServer.keepAlive(false);
    if (!t) return Promise.resolve(false);
    if (!keepAlive && !saveOnly && !session.leaving) {
      session.leaving = true;
      clearInterval(session._pingTimer);
      clearInterval(session._persistTimer);
      clearInterval(session._driftTimer);
      clearTimeout(publishTimer);
    }
    if (goodbyeTask) {
      return goodbyeTask.then(() => {
        if (!keepAlive && !transportClosed) {
          transportClosed = true;
          try { t.close(); } catch (e) { }
        }
        return true;
      });
    }

    const requests = [];
    /* ارفع الحالة الأخيرة بالتوازي مع حذف الحضور، لكن انتظر الطلبين قبل الإغلاق. */
    try {
      if (session.ready && player.isReady()) {
        const snapshot = Object.assign({}, st, {
          pos: player.canSync() ? player.getCurrentTime() : st.pos,
          playing: player.canSync() ? player.isPlaying() : st.playing,
          t: serverNow(),
          rev: (st.rev || 0) + 1,
          updatedBy: session.clientId,
          updatedByName: session.name,
          final: true
        });
        st = snapshot;
        const saved = t.publishState(snapshot, { keepalive: t.kind === 'supabase' || !!keepAlive });
        if (saved && typeof saved.then === 'function') requests.push(Promise.resolve(saved));
        session.lastPersistAt = Date.now();
      }
    } catch (_) { }

    if (saveOnly) return Promise.allSettled(requests).then(() => true);

    /* احذف/أعلن الحضور أولاً؛ إغلاق النقل لا يحدث حتى تنتهي محاولة التنظيف. */
    try {
      if (t.kind === 'supabase' && t._fetch) {
        requests.push(t._fetch('/rest/v1/presence?room_id=eq.' + encodeURIComponent(roomId) +
          '&client_id=eq.' + encodeURIComponent(session.clientId), { method: 'DELETE', keepalive: true }));
      } else if (t.kind === 'ws' && t._send) {
        const sent = t._send({ type: 'leave', clientId: session.clientId, room: roomId });
        if (sent && typeof sent.then === 'function') requests.push(Promise.resolve(sent));
      } else if (t.kind === 'local' && t._bc) {
        const sent = t._bc({ type: 'leave', clientId: session.clientId });
        if (sent && typeof sent.then === 'function') requests.push(Promise.resolve(sent));
      }
    } catch (_) { }

    const task = Promise.allSettled(requests).then(() => true);
    goodbyeTask = task;
    return task.then(() => {
      if (!keepAlive && !transportClosed) {
        transportClosed = true;
        try { t.close(); } catch (e) { }
      } else if (keepAlive && session.ready && !session.leaving && !document.hidden) {
        /* BFCache can restore a tab after its pagehide cleanup request started. */
        pingPresence(false);
      }
      setTimeout(() => { if (goodbyeTask === task) goodbyeTask = null; }, 5000);
      return true;
    });
  }

  /* ============================== واجهة المشغّل المخصصة ============================== */
  const PLAYER_UI_HIDE_DELAY_MS = 3000;
  let playerUiHideTimer = null;
  let progressDragging = false;
  let progressPointerId = null;
  let progressPreview = null;

  function progressDuration() {
    if (!player.isReady() || !player.canSync()) return 0;
    const duration = Number(player.getDuration());
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }

  function progressTimeAt(clientX) {
    const duration = progressDuration();
    if (!duration || !el.progressBar) return 0;
    const rect = el.progressBar.getBoundingClientRect();
    const width = Math.max(1, Number(rect.width) || 0);
    const fraction = Math.max(0, Math.min(1, (Number(clientX) - (Number(rect.left) || 0)) / width));
    return fraction * duration;
  }

  function setProgressTip(time, percent) {
    if (!el.progressTip || !el.progressBar) return;
    const duration = progressDuration();
    if (!duration || !canControl()) { el.progressTip.hidden = true; return; }
    const pct = Math.max(0, Math.min(100, Number(percent) || 0));
    el.progressTip.textContent = U.fmtTime(time) + ' / ' + U.fmtTime(duration);
    el.progressTip.style.left = pct + '%';
    el.progressTip.hidden = false;
  }

  function updateProgressUI() {
    if (!el.progressBar) return;
    const duration = progressDuration();
    const ready = player.isReady() && player.canSync();
    const locked = !canControl() || !ready || !duration;
    const rawCurrent = ready ? Number(player.getCurrentTime()) : 0;
    const actual = Number.isFinite(rawCurrent) ? Math.max(0, rawCurrent) : 0;
    const current = Math.min(duration || actual, progressDragging && progressPreview !== null ? progressPreview : actual);
    const percent = duration ? Math.max(0, Math.min(100, current / duration * 100)) : 0;
    let buffered = 0;
    try {
      if (player._video && player._video.buffered && player._video.buffered.length) {
        const end = Number(player._video.buffered.end(player._video.buffered.length - 1));
        if (Number.isFinite(end)) buffered = end;
      } else if (player._yt && typeof player._yt.getVideoLoadedFraction === 'function') {
        const fraction = Number(player._yt.getVideoLoadedFraction());
        if (Number.isFinite(fraction)) buffered = fraction * duration;
      }
    } catch (error) { /* buffering is decorative; an unavailable range must not affect seeking */ }
    const bufferedPercent = duration ? Math.max(percent, Math.min(100, Math.max(0, buffered / duration * 100))) : 0;

    el.progressBar.setAttribute('aria-disabled', locked ? 'true' : 'false');
    el.progressBar.setAttribute('aria-valuemax', String(Math.floor(duration || 0)));
    el.progressBar.setAttribute('aria-valuenow', String(Math.floor(current || 0)));
    el.progressBar.setAttribute('aria-valuetext', U.fmtTime(current) + ' من ' + U.fmtTime(duration));
    el.progressBar.setAttribute('tabindex', locked ? '-1' : '0');
    el.progressBar.title = locked ? 'سيظهر شريط التقدّم بعد تحميل فيديو قابل للتنقّل' : 'اسحب للتقديم أو الترجيع';
    el.progressBar.classList.toggle('is-locked', locked);
    if (el.progressFill) el.progressFill.style.width = percent + '%';
    if (el.progressBuffer) el.progressBuffer.style.width = bufferedPercent + '%';
    if (el.progressKnob) el.progressKnob.style.left = percent + '%';
  }

  function seekToPosition(sec) {
    if (!requireControl() || !player.isReady() || !player.canSync()) return false;
    const duration = progressDuration();
    if (!duration) return false;
    const to = Math.max(0, Math.min(duration, Number(sec) || 0));
    player.seek(to);
    st.pos = to;
    st.t = serverNow();
    if (el.player) el.player.classList.remove('is-youtube-ended');
    localControl('seek');
    updateProgressUI();
    return true;
  }

  function onProgressPointerDown(event) {
    if (!el.progressBar || el.progressBar.getAttribute('aria-disabled') === 'true') return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    pokeVideoUI();
    progressDragging = true;
    progressPointerId = event.pointerId === undefined ? null : event.pointerId;
    progressPreview = progressTimeAt(event.clientX);
    el.progressBar.classList.add('is-active');
    try { if (el.progressBar.setPointerCapture && progressPointerId !== null) el.progressBar.setPointerCapture(progressPointerId); } catch (error) { }
    updateProgressUI();
    setProgressTip(progressPreview, durationPercent(progressPreview));
  }

  function durationPercent(time) {
    const duration = progressDuration();
    return duration ? Math.max(0, Math.min(100, (Number(time) || 0) / duration * 100)) : 0;
  }

  function onProgressPointerMove(event) {
    if (!el.progressBar) return;
    if (progressDragging) {
      if (progressPointerId !== null && event.pointerId !== undefined && event.pointerId !== progressPointerId) return;
      pokeVideoUI();
      progressPreview = progressTimeAt(event.clientX);
      updateProgressUI();
      setProgressTip(progressPreview, durationPercent(progressPreview));
      return;
    }
    const time = progressTimeAt(event.clientX);
    setProgressTip(time, durationPercent(time));
  }

  function finishProgressPointer(event, cancelled) {
    if (!progressDragging || !el.progressBar) return;
    if (progressPointerId !== null && event && event.pointerId !== undefined && event.pointerId !== progressPointerId) return;
    const target = cancelled ? null : progressTimeAt(event && event.clientX !== undefined ? event.clientX : 0);
    const pointerId = progressPointerId;
    progressDragging = false;
    progressPointerId = null;
    progressPreview = null;
    el.progressBar.classList.remove('is-active');
    try { if (pointerId !== null && el.progressBar.releasePointerCapture) el.progressBar.releasePointerCapture(pointerId); } catch (error) { }
    if (target !== null) seekToPosition(target);
    if (el.progressTip) el.progressTip.hidden = true;
    updateProgressUI();
  }

  function onProgressKeyDown(event) {
    if (!el.progressBar || el.progressBar.getAttribute('aria-disabled') === 'true') return;
    const duration = progressDuration();
    const current = player.getCurrentTime();
    let target = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = current - (event.shiftKey ? 30 : 5);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = current + (event.shiftKey ? 30 : 5);
    else if (event.key === 'PageDown') target = current - 30;
    else if (event.key === 'PageUp') target = current + 30;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = duration;
    if (target === null) return;
    event.preventDefault();
    seekToPosition(target);
  }

  /* طبقة التحكم تابعة للموقع؛ لا نعتمد على عناصر يوتيوب الأصلية. */
  function clearPlayerUiHideTimer() {
    if (playerUiHideTimer === null) return;
    clearTimeout(playerUiHideTimer);
    playerUiHideTimer = null;
  }

  function setPlayerUIHidden(hidden) {
    const hide = !!hidden;
    if (el.player) el.player.classList.toggle('is-ui-hidden', hide);
    if (el.stage) el.stage.classList.toggle('is-ui-hidden', hide);
  }

  function showVideoUI() {
    clearPlayerUiHideTimer();
    setPlayerUIHidden(false);
  }

  function pokeVideoUI() {
    showVideoUI();
    if ((nativeIOSPlayer && !iosCustomSeek) || !el.player || mediaBuffering || !st.playing || !player.isReady() || !player.isPlaying()) return;
    playerUiHideTimer = setTimeout(() => {
      playerUiHideTimer = null;
      if (!mediaBuffering && st.playing && player.isReady() && player.isPlaying()) {
        setPlayerUIHidden(true);
      }
    }, PLAYER_UI_HIDE_DELAY_MS);
  }

  function updatePlayIcon() {
    if (!st.playing || !player.isReady()) clearAutoplayPrompt();
    const playing = session.localMiniPlayback && player.isReady() ? player.isPlaying() : !!st.playing;
    if (el.player) {
      el.player.classList.toggle('is-playing', playing);
      if (!playing) showVideoUI();
    }
    if (el.playPause) {
      const label = playing ? 'إيقاف الفيديو' : 'تشغيل الفيديو';
      el.playPause.setAttribute('aria-label', label);
      el.playPause.setAttribute('title', label);
      el.playPause.setAttribute('aria-pressed', playing ? 'true' : 'false');
      const icon = el.playPause.querySelector('.ic');
      if (icon) icon.innerHTML = IC.html(playing ? 'pause' : 'play', 28);
    }
  }

  /* ============================== تشغيل ============================== */
  /* ربط الواجهة مرة واحدة، قبل أي طلب شبكة أو تجديد لجلسة الحساب. */
  wireUI();
  updateControlAccess();
  if (miniMode) setMiniMode(true, false);
  Promise.resolve().then(initRoom);

  /* رابط تصحيح: يفيد الاختبارات الآلية، ويفيدك في الكونسول (WTRoom.state) */
  window.WTRoom = {
    get roomId() { return roomId; },
    session,
    setMiniMode,
    openRoomPicker,
    closeRoomPicker,
    switchRoom,
    player,
    el,
    get state() { return st; },
    publish,
    onRemoteState,
    canControl,
    canAutoAdvance,
    sysMessage,
    /** الانتقال الزمني الآمن — ينشر الحالة إن كان لدى المستخدم صلاحية التحكم */
    seekTo(sec) { return seekToPosition(sec); },
    /** تشغيل عنصر من قائمة التشغيل (يمرّ عبر بوابة الصلاحية نفسها) */
    playQueueItemById(id) {
      const item = (session.queue || []).find(x => String(x.id) === String(id));
      if (!item) return false;
      playQueueItem(item);
      return true;
    },
    /** إضافة دفعة (استيراد قائمة يوتيوب) — تُرجع عدد ما أُضيف */
    addQueueItems,
    getQueue() { return (session.queue || []).slice(); },
    /** معرّف فيديو يوتيوب الحالي (فارغ لغير يوتيوب) */
    videoId() {
      return session.videoParsed && session.videoParsed.kind === 'youtube' ? session.videoParsed.id : '';
    },
    diagnose: runDiagnostics,
    openDiag,
    closeDiag,
    reconnect,
    chat: {
      addChatMessage, setReplyTo, startEdit, deleteMessage, commitEdit,
      submitChat, clearComposer, encodeChatText, decodeChatText, findMsgRow, toggleMessageReaction, openMsgMenu,
      refreshChat
    },
    media: {
      handleFiles, addAttachment, removeAttachment, renderTray, waitUploads, sendWithMedia,
      openMediaViewer, showDropOverlay, mediaEnabled,
      clearAttachments() { session.attachments = []; renderTray(); },
      get attachments() { return session.attachments; },
      get uploading() { return session.mediaSending; }
    },
    setVideo(url) {
      const parsed = U.parseWatchUrl(url);
      if (!parsed) return false;
      st.url = parsed.src; st.kind = parsed.kind;
      loadVideo(parsed);
      publish({ force: true });
      return true;
    }
  };

})(window);
