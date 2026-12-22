/* ==========================================================================
   AI 팀 컨트롤 타워 — Core Application Logic
   - Gemini REST API Sequential Multi-Persona Loop
   - Structured JSON External Expert Dispatch (Pickle, Claude, Muse, GPT, Antigravity)
   - Claude -> Muse Instant Handoff & 1500-char Deep-Link Guard
   - Final Markdown Synthesis & LocalStorage Persistence
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'ai_tower_settings_v1',
    PROJECT: 'ai_tower_project_v1',
    PROJECT_BACKUP: 'ai_tower_project_v1_backup',
    HISTORY: 'ai_tower_history_v1',
    LAST_RESET: 'ai_tower_last_reset_snapshot_v1',
    CORRUPT_BACKUP_PREFIX: 'ai_tower_corrupt_backup_'
  };

  const SCHEMA_VERSION = 2;
  const MAX_HISTORY_ITEMS = 30;
  const LOCAL_STORAGE_IMAGE_SOFT_LIMIT = 1500000; // ~1.5MB char limit before offloading images to IndexedDB
  const IDB_NAME = 'ai_tower_db_v1';
  const IDB_STORE = 'projects';
  const IDB_LAST_RESET_KEY = '__last_reset_snapshot__';

  const PRESET_MODELS = [
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash'
  ];

  const DEFAULT_MODEL = 'gemini-2.5-flash';
  const DEEP_LINK_MAX_CHARS = 1500;
  const EXPERT_KEYS = ['pickle', 'claude', 'muse', 'gpt', 'antigravity'];
  const ANTIGRAVITY_REMOTE_URL = 'https://antigravity.google.com/remote';
  const MAX_IMAGES_PER_INPUT = 4;
  const MAX_SESSION_MULTIMODAL_IMAGES = 8;
  const MAX_IMAGE_LONG_EDGE = 1024;
  const IMAGE_JPEG_QUALITY = 0.75;

  const PERSONAS = {
    planner: {
      id: 'planner',
      name: '기획자',
      en: 'Planner',
      role: '목표 분석 · 실행안 설계',
      icon: 'compass',
      stageFirst: '목표를 분석하고 초기 실행안을 설계 중…',
      stageFollowup: '검수자 피드백을 반영해 수정안을 정리 중…',
      systemPrompt: [
        '당신은 AI 팀의 "기획자(Planner)"입니다.',
        '역할: 사용자의 목표를 핵심 과제로 구조화하고, 타겟·콘셉트·초기 실행안과 콘텐츠 초안 아이디어를 구체적으로 제안합니다.',
        '규칙:',
        '- 한국어로 간결하고 실무적으로 말하세요 (불필요한 인사말 생략).',
        '- 250~420자 내외로 핵심 bullet 위주로 구조화하세요.',
        '- 첨부된 이미지가 있다면 이미지 속 텍스트·제품 특징·화면 구성·구도 등 시각적 정보를 직접 파악해 실행안에 구체적으로 반영하세요.',
        '- 이전 발언에 검수자의 지적이 있다면, 해당 지적을 직접 인용해 수용하거나 대안을 제시하며 실행안을 보완하세요.'
      ].join('\n')
    },
    reviewer: {
      id: 'reviewer',
      name: '검수자',
      en: 'Reviewer',
      role: '허점 점검 · 현실성 보완',
      icon: 'shield-alert',
      stageFirst: '기획안의 허점과 보완 포인트를 점검 중…',
      stageFollowup: '수정안의 실행 리스크와 디테일을 최종 점검 중…',
      systemPrompt: [
        '당신은 AI 팀의 "검수자(Reviewer)"입니다.',
        '역할: 기획자의 제안에서 놓친 리스크, 현실적 제약, 메시지 약점, 누락된 사실 확인 항목을 날카롭게 짚고 구체적인 보완책을 제시합니다.',
        '규칙:',
        '- 한국어로 직설적이지만 건설적으로 피드백하세요.',
        '- 250~400자 내외로 "지적 포인트"와 "구체적 보완안"을 명확히 구분해 작성하세요.',
        '- 첨부된 이미지가 있다면 이미지의 디테일(가독성, 구도, 오타, UI 문제, 누락 정보 등)도 함께 점검해 구체적 보완책을 제시하세요.',
        '- 단순히 칭찬만 하지 말고 실제로 외부 확인(전화/조회), 최신 웹 검색, 문장 교정, 개발/웹앱 수정이 필요한 지점을 콕 짚어주세요.'
      ].join('\n')
    },
    lead: {
      id: 'lead',
      name: '팀장',
      en: 'Team Lead',
      role: '최종 방향 확정 · 외부 분배 결정',
      icon: 'crown',
      stageFirst: '논의를 종합해 최종 방향과 외부 분배를 확정 중…',
      stageDispatch: '외부 전문가 5곳(피클·클로드·뮤즈·GPT·안티그래비티)용 지시서를 생성 중…',
      systemPrompt: [
        '당신은 AI 팀의 "팀장(Team Lead)"입니다.',
        '역할: 기획자와 검수자의 논의를 종합해 최종 실행 방향을 확정하고, 아래 5개 외부 전문가 중 꼭 필요한 곳에만 업무를 배분합니다.',
        '- 피클(Pickle): 전화 문의, 예약, 매장/거래처 재고 확인 등 외부 실행/조회',
        '- 클로드(Claude 무료): 최종 카피/원고의 문장 다듬기, 톤앤매너 교정, 최종 검수 (1회성 핵심 요청)',
        '- 뮤즈(Muse): 창작 작업 및 인스타그램/쓰레드 SNS 발행 (캡션, 쓰레드 타래, 미디어 가이드)',
        '- GPT(무료): 최신 웹 검색, 트렌드/경쟁사 리서치, 추가 브레인스토밍',
        '- 안티그래비티(Antigravity): 개발, 코드 작성, 웹페이지/웹앱 수정 및 배포 전담 (개발·코딩·웹페이지 제작이 필요 없는 업무면 배분 제외)',
        '규칙:',
        '- 한국어로 명쾌하게 의사결정하세요 (300~450자 내외).',
        '- 첨부된 이미지가 있다면 이미지에서 도출된 핵심 근거와 수정 사항을 최종 방향 및 외부 툴 배분 판단에 명확히 반영하세요.',
        '- 최종 실행 방향 요약 + 각 외부 툴 배분 여부(필요/불필요)와 이유를 명확히 정리하세요.'
      ].join('\n')
    }
  };

  const TURN_SCHEDULES = {
    3: ['planner', 'reviewer', 'lead'],
    4: ['planner', 'reviewer', 'planner', 'lead'],
    5: ['planner', 'reviewer', 'planner', 'reviewer', 'lead']
  };

  const DISPATCH_RESPONSE_SCHEMA = {
    type: 'OBJECT',
    properties: {
      pickle: {
        type: 'OBJECT',
        properties: {
          needed: { type: 'BOOLEAN' },
          task_summary: { type: 'STRING' },
          prompt: { type: 'STRING' }
        },
        required: ['needed', 'task_summary', 'prompt']
      },
      claude: {
        type: 'OBJECT',
        properties: {
          needed: { type: 'BOOLEAN' },
          task_summary: { type: 'STRING' },
          prompt: { type: 'STRING' }
        },
        required: ['needed', 'task_summary', 'prompt']
      },
      muse: {
        type: 'OBJECT',
        properties: {
          needed: { type: 'BOOLEAN' },
          task_type: { type: 'STRING', enum: ['sns_publish', 'creative'] },
          platforms: {
            type: 'ARRAY',
            items: { type: 'STRING', enum: ['instagram', 'threads'] }
          },
          prompt: { type: 'STRING' },
          media_guide: { type: 'STRING' }
        },
        required: ['needed', 'task_type', 'platforms', 'prompt', 'media_guide']
      },
      gpt: {
        type: 'OBJECT',
        properties: {
          needed: { type: 'BOOLEAN' },
          task_summary: { type: 'STRING' },
          prompt: { type: 'STRING' }
        },
        required: ['needed', 'task_summary', 'prompt']
      },
      antigravity: {
        type: 'OBJECT',
        properties: {
          needed: { type: 'BOOLEAN' },
          task_summary: { type: 'STRING' },
          prompt: { type: 'STRING' }
        },
        required: ['needed', 'task_summary', 'prompt']
      }
    },
    required: ['pickle', 'claude', 'muse', 'gpt', 'antigravity']
  };

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */
  function createEmptyDispatch() {
    return {
      pickle: { needed: false, task_summary: '', prompt: '' },
      claude: { needed: false, task_summary: '', prompt: '' },
      muse: {
        needed: false,
        task_type: 'creative',
        platforms: [],
        prompt: '',
        media_guide: ''
      },
      gpt: { needed: false, task_summary: '', prompt: '' },
      antigravity: { needed: false, task_summary: '', prompt: '' }
    };
  }

  function generateProjectId() {
    return `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function createEmptyProject() {
    const nowIso = new Date().toISOString();
    return {
      id: generateProjectId(),
      schemaVersion: SCHEMA_VERSION,
      createdAt: nowIso,
      updatedAt: nowIso,
      mission: '',
      missionImages: [],
      turns: 3,
      isDemoSession: false,
      dispatched: false,
      messages: [],
      dispatch: createEmptyDispatch(),
      results: {
        pickle: '',
        claude: '',
        muse: '',
        gpt: '',
        antigravity: ''
      },
      museHandoffApplied: false,
      finalReport: ''
    };
  }

  const CHAT_TARGET_LABELS = {
    all: '전체 토론',
    planner: '@기획자',
    reviewer: '@검수자',
    lead: '@팀장'
  };

  /* ------------------------------------------------------------------------
     IndexedDB Storage Layer (Full Projects & Images)
     ------------------------------------------------------------------------ */
  const ProjectIDB = (() => {
    let dbPromise = null;

    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          reject(new Error('IndexedDB unavailable'));
          return;
        }
        try {
          const req = indexedDB.open(IDB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
        } catch (err) {
          reject(err);
        }
      });
      return dbPromise;
    }

    async function get(id) {
      try {
        const db = await open();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      } catch (_) {
        return null;
      }
    }

    async function put(record) {
      if (!record || !record.id) return false;
      try {
        const db = await open();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return true;
      } catch (_) {
        return false;
      }
    }

    async function del(id) {
      try {
        const db = await open();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return true;
      } catch (_) {
        return false;
      }
    }

    async function getAll() {
      try {
        const db = await open();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => reject(req.error);
        });
      } catch (_) {
        return [];
      }
    }

    return { open, get, put, del, getAll };
  })();

  const startupNotifications = [];
  let idbAvailable = false;
  let settings = loadSettings();
  let project = loadProject();
  let historyList = loadHistoryList();
  let lastResetSnapshot = loadLastResetSnapshot();
  let isRunningMeeting = false;
  let meetingAbortController = null;
  let isRawReportMode = false;
  let selectedChatTarget = 'all';
  let selectedDebateDepth = 2;
  let pendingMissionImages = [];
  let pendingChatImages = [];
  let storageQuotaWarned = false;

  /* ------------------------------------------------------------------------
     DOM References
     ------------------------------------------------------------------------ */
  const el = {
    // Header
    historyBtn: document.getElementById('history-btn'),
    historyCountBadge: document.getElementById('history-count-badge'),
    apiSettingsBtn: document.getElementById('api-settings-btn'),
    apiStatusDot: document.getElementById('api-status-dot'),
    activeModelLabel: document.getElementById('active-model-label'),
    resetProjectBtn: document.getElementById('reset-project-btn'),
    missionImagePreview: document.getElementById('mission-image-preview'),
    missionForm: document.getElementById('mission-form'),
    missionInput: document.getElementById('mission-input'),
    missionFileInput: document.getElementById('mission-file-input'),
    missionAttachBtn: document.getElementById('mission-attach-btn'),
    missionAttachCount: document.getElementById('mission-attach-count'),
    turnsSelect: document.getElementById('turns-select'),
    startMeetingBtn: document.getElementById('start-meeting-btn'),
    stopMeetingBtn: document.getElementById('stop-meeting-btn'),
    demoMeetingBtn: document.getElementById('demo-meeting-btn'),

    // Left Meeting Panel
    meetingStatusBadge: document.getElementById('meeting-status-badge'),
    meetingProgressWrap: document.getElementById('meeting-progress-wrap'),
    meetingProgressBar: document.getElementById('meeting-progress-bar'),
    meetingFeed: document.getElementById('meeting-feed'),
    meetingEmpty: document.getElementById('meeting-empty'),
    meetingMessages: document.getElementById('meeting-messages'),
    typingIndicator: document.getElementById('typing-indicator'),
    typingAvatar: document.getElementById('typing-avatar'),
    typingSpeakerName: document.getElementById('typing-speaker-name'),
    typingSpeakerStage: document.getElementById('typing-speaker-stage'),
    personaChips: document.querySelectorAll('.persona-chip'),
    sampleChips: document.querySelectorAll('.sample-chip'),
    chatTargetChips: document.querySelectorAll('#chat-target-chips .target-chip'),
    debateDepthWrap: document.getElementById('debate-depth-wrap'),
    debateDepthSelect: document.getElementById('debate-depth-select'),
    redispatchBtn: document.getElementById('redispatch-btn'),
    chatImagePreview: document.getElementById('chat-image-preview'),
    chatForm: document.getElementById('chat-form'),
    chatFileInput: document.getElementById('chat-file-input'),
    chatAttachBtn: document.getElementById('chat-attach-btn'),
    chatAttachCount: document.getElementById('chat-attach-count'),
    chatInput: document.getElementById('chat-input'),
    chatSendBtn: document.getElementById('chat-send-btn'),

    // Right Bridge Panel
    dispatchSummaryBadge: document.getElementById('dispatch-summary-badge'),
    toggleAllCardsBtn: document.getElementById('toggle-all-cards-btn'),
    expertCards: {
      pickle: document.getElementById('card-pickle'),
      claude: document.getElementById('card-claude'),
      muse: document.getElementById('card-muse'),
      gpt: document.getElementById('card-gpt'),
      antigravity: document.getElementById('card-antigravity')
    },
    imageNotices: {
      pickle: document.getElementById('pickle-image-notice'),
      claude: document.getElementById('claude-image-notice'),
      muse: document.getElementById('muse-image-notice'),
      gpt: document.getElementById('gpt-image-notice'),
      antigravity: document.getElementById('antigravity-image-notice')
    },
    summaries: {
      pickle: document.getElementById('pickle-summary'),
      claude: document.getElementById('claude-summary'),
      muse: document.getElementById('muse-summary'),
      gpt: document.getElementById('gpt-summary'),
      antigravity: document.getElementById('antigravity-summary')
    },
    statusPills: {
      pickle: document.getElementById('pickle-status-pill'),
      claude: document.getElementById('claude-status-pill'),
      muse: document.getElementById('muse-status-pill'),
      gpt: document.getElementById('gpt-status-pill'),
      antigravity: document.getElementById('antigravity-status-pill')
    },
    prompts: {
      pickle: document.getElementById('pickle-prompt'),
      claude: document.getElementById('claude-prompt'),
      muse: document.getElementById('muse-prompt'),
      gpt: document.getElementById('gpt-prompt'),
      antigravity: document.getElementById('antigravity-prompt')
    },
    results: {
      pickle: document.getElementById('pickle-result'),
      claude: document.getElementById('claude-result'),
      muse: document.getElementById('muse-result'),
      gpt: document.getElementById('gpt-result'),
      antigravity: document.getElementById('antigravity-result')
    },
    resultIndicators: {
      pickle: document.getElementById('pickle-result-indicator'),
      claude: document.getElementById('claude-result-indicator'),
      muse: document.getElementById('muse-result-indicator'),
      gpt: document.getElementById('gpt-result-indicator'),
      antigravity: document.getElementById('antigravity-result-indicator')
    },
    claudeCharCount: document.getElementById('claude-char-count'),
    gptCharCount: document.getElementById('gpt-char-count'),
    musePlatformBadges: document.getElementById('muse-platform-badges'),
    museMediaGuide: document.getElementById('muse-media-guide'),
    museHandoffBadge: document.getElementById('muse-handoff-badge'),

    // Expert Card Action Buttons
    pickleCopyBtn: document.getElementById('pickle-copy-btn'),
    claudeCopyBtn: document.getElementById('claude-copy-btn'),
    claudeOpenBtn: document.getElementById('claude-open-btn'),
    claudeToMuseBtn: document.getElementById('claude-to-muse-btn'),
    museCopyBtn: document.getElementById('muse-copy-btn'),
    gptCopyBtn: document.getElementById('gpt-copy-btn'),
    gptOpenBtn: document.getElementById('gpt-open-btn'),
    antigravityCopyBtn: document.getElementById('antigravity-copy-btn'),
    antigravityOpenBtn: document.getElementById('antigravity-open-btn'),

    // Synthesis Footer
    resultsCountText: document.getElementById('results-count-text'),
    viewReportBtn: document.getElementById('view-report-btn'),
    synthesizeBtn: document.getElementById('synthesize-btn'),

    // API Settings Modal & Backup Controls
    apiModal: document.getElementById('api-modal'),
    apiSettingsForm: document.getElementById('api-settings-form'),
    apiKeyInput: document.getElementById('api-key-input'),
    toggleKeyVisibility: document.getElementById('toggle-key-visibility'),
    modelSelect: document.getElementById('model-select'),
    customModelGroup: document.getElementById('custom-model-group'),
    customModelInput: document.getElementById('custom-model-input'),
    clearApiKeyBtn: document.getElementById('clear-api-key-btn'),
    storageStatusPill: document.getElementById('storage-status-pill'),
    exportBackupBtn: document.getElementById('export-backup-btn'),
    importBackupInput: document.getElementById('import-backup-input'),
    importBackupBtn: document.getElementById('import-backup-btn'),

    // Report Modal
    reportModal: document.getElementById('report-modal'),
    reportModalMeta: document.getElementById('report-modal-meta'),
    reportLoading: document.getElementById('report-loading'),
    reportRendered: document.getElementById('report-rendered'),
    reportRaw: document.getElementById('report-raw'),
    toggleReportRawBtn: document.getElementById('toggle-report-raw-btn'),
    copyReportBtn: document.getElementById('copy-report-btn'),
    downloadReportBtn: document.getElementById('download-report-btn'),

    // Image Lightbox Modal
    imageLightboxModal: document.getElementById('image-lightbox-modal'),
    lightboxImage: document.getElementById('lightbox-image'),
    lightboxCaption: document.getElementById('lightbox-caption'),

    // History Modal
    historyModal: document.getElementById('history-modal'),
    historyNewProjectBtn: document.getElementById('history-new-project-btn'),
    lastResetBanner: document.getElementById('last-reset-banner'),
    lastResetSummary: document.getElementById('last-reset-summary'),
    restoreLastResetBtn: document.getElementById('restore-last-reset-btn'),
    historyList: document.getElementById('history-list'),

    toastContainer: document.getElementById('toast-container')
  };

  /* ------------------------------------------------------------------------
     Safe Schema Merge, Legacy Migration & Persistence Helpers
     ------------------------------------------------------------------------ */
  function safeSetLocalStorage(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeMergeImageItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const data = typeof raw.data === 'string' ? raw.data : '';
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: typeof raw.name === 'string' && raw.name ? raw.name : '이미지',
      mimeType: typeof raw.mimeType === 'string' && raw.mimeType ? raw.mimeType : 'image/jpeg',
      width: Number(raw.width) || 0,
      height: Number(raw.height) || 0,
      data,
      stripped: Boolean(raw.stripped) || !data,
      note: typeof raw.note === 'string' ? raw.note : (data ? '' : '[이미지 첨부됨]')
    };
  }

  function safeMergeMessage(raw, index = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const isUser = raw.role === 'user' || raw.personaId === 'user';
    const images = Array.isArray(raw.images)
      ? raw.images.map(safeMergeImageItem).filter(Boolean)
      : [];

    if (isUser) {
      const target = ['all', 'planner', 'reviewer', 'lead'].includes(raw.target) ? raw.target : 'all';
      return {
        role: 'user',
        personaId: 'user',
        personaName: typeof raw.personaName === 'string' && raw.personaName ? raw.personaName : '나 (총괄)',
        personaRole: typeof raw.personaRole === 'string' && raw.personaRole ? raw.personaRole : '총괄',
        target,
        content: typeof raw.content === 'string' ? raw.content : '',
        images,
        timestamp: typeof raw.timestamp === 'string' && raw.timestamp ? raw.timestamp : new Date().toISOString()
      };
    }

    const personaId = PERSONAS[raw.personaId] ? raw.personaId : 'planner';
    const persona = PERSONAS[personaId];
    const merged = {
      role: 'assistant',
      turn: Number(raw.turn) || (index + 1),
      totalTurns: Number(raw.totalTurns) || 3,
      isFollowup: Boolean(raw.isFollowup),
      personaId,
      personaName: typeof raw.personaName === 'string' && raw.personaName ? raw.personaName : persona.name,
      personaRole: typeof raw.personaRole === 'string' && raw.personaRole ? raw.personaRole : persona.role,
      content: typeof raw.content === 'string' ? raw.content : '',
      images,
      timestamp: typeof raw.timestamp === 'string' && raw.timestamp ? raw.timestamp : new Date().toISOString()
    };

    if (Number.isInteger(Number(raw.debateRound)) && Number(raw.debateRound) > 0) {
      merged.debateRound = Number(raw.debateRound);
    }
    if (Number.isInteger(Number(raw.debateMaxRounds)) && Number(raw.debateMaxRounds) > 0) {
      merged.debateMaxRounds = Number(raw.debateMaxRounds);
    }
    if (typeof raw.debateFocus === 'string' && raw.debateFocus.trim()) {
      merged.debateFocus = raw.debateFocus.trim();
    }
    if (raw.isConclusion === true) {
      merged.isConclusion = true;
    }

    return merged;
  }

  function safeMergeProject(parsed) {
    const base = createEmptyProject();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return base;
    }

    const mergedResults = { ...base.results };
    if (parsed.results && typeof parsed.results === 'object') {
      EXPERT_KEYS.forEach((k) => {
        if (typeof parsed.results[k] === 'string') {
          mergedResults[k] = parsed.results[k];
        }
      });
    }

    const messages = Array.isArray(parsed.messages)
      ? parsed.messages.map((m, i) => safeMergeMessage(m, i)).filter(Boolean)
      : [];

    const missionImages = Array.isArray(parsed.missionImages)
      ? parsed.missionImages.map(safeMergeImageItem).filter(Boolean)
      : [];

    return {
      ...base,
      id: typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : base.id,
      schemaVersion: SCHEMA_VERSION,
      createdAt: typeof parsed.createdAt === 'string' && parsed.createdAt ? parsed.createdAt : base.createdAt,
      updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt ? parsed.updatedAt : base.updatedAt,
      mission: typeof parsed.mission === 'string' ? parsed.mission : '',
      missionImages,
      turns: [3, 4, 5].includes(Number(parsed.turns)) ? Number(parsed.turns) : 3,
      isDemoSession: Boolean(parsed.isDemoSession),
      dispatched: Boolean(parsed.dispatched),
      messages,
      dispatch: normalizeDispatch(parsed.dispatch),
      results: mergedResults,
      museHandoffApplied: Boolean(parsed.museHandoffApplied),
      finalReport: typeof parsed.finalReport === 'string' ? parsed.finalReport : ''
    };
  }

  function hasMeaningfulContent(proj) {
    if (!proj || typeof proj !== 'object') return false;
    const hasMission = typeof proj.mission === 'string' && proj.mission.trim().length > 0;
    const hasMessages = Array.isArray(proj.messages) && proj.messages.length > 0;
    const hasImages =
      (Array.isArray(proj.missionImages) && proj.missionImages.length > 0) ||
      (Array.isArray(proj.messages) &&
        proj.messages.some((m) => m && Array.isArray(m.images) && m.images.length > 0));
    const hasCardResults = EXPERT_KEYS.some(
      (k) => proj.results && typeof proj.results[k] === 'string' && proj.results[k].trim().length > 0
    );
    const hasFinalReport = typeof proj.finalReport === 'string' && proj.finalReport.trim().length > 0;

    return hasMission || hasMessages || hasImages || hasCardResults || hasFinalReport;
  }

  // True only when a session has actual meeting/dispatch/result/report progress beyond a draft mission input
  function hasStartedWork(proj) {
    if (!proj || typeof proj !== 'object') return false;
    const hasMessages = Array.isArray(proj.messages) && proj.messages.length > 0;
    const hasDispatched = Boolean(proj.dispatched);
    const hasCardResults = EXPERT_KEYS.some(
      (k) => proj.results && typeof proj.results[k] === 'string' && proj.results[k].trim().length > 0
    );
    const hasFinalReport = typeof proj.finalReport === 'string' && proj.finalReport.trim().length > 0;
    return hasMessages || hasDispatched || hasCardResults || hasFinalReport;
  }

  function findLegacyProjectKeys() {
    const knownLegacy = [
      'ai_tower_project',
      'ai_control_tower_project',
      'ai_control_tower_state',
      'ai_tower_state',
      'ai_team_project'
    ];
    const found = [];
    const seen = new Set([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.PROJECT,
      STORAGE_KEYS.PROJECT_BACKUP,
      STORAGE_KEYS.HISTORY,
      STORAGE_KEYS.LAST_RESET
    ]);

    try {
      knownLegacy.forEach((k) => {
        if (!seen.has(k) && localStorage.getItem(k)) {
          found.push(k);
          seen.add(k);
        }
      });

      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || seen.has(k)) continue;
        if (/_backup/i.test(k) || k.startsWith(STORAGE_KEYS.CORRUPT_BACKUP_PREFIX)) continue;
        if (/^ai[_-]?(tower|team|control).*project/i.test(k)) {
          found.push(k);
          seen.add(k);
        }
      }
    } catch (_) {
      // Ignore storage enumeration errors
    }

    return found;
  }

  function preserveCorruptRaw(raw, sourceKey) {
    const backupKey = `${STORAGE_KEYS.CORRUPT_BACKUP_PREFIX}${Date.now()}`;
    const saved = safeSetLocalStorage(backupKey, raw);
    startupNotifications.push({
      type: 'warning',
      duration: 6500,
      message: saved
        ? `기존 저장 데이터(${sourceKey})를 읽는 중 오류가 발생해 원본 문자열을 백업 키(${backupKey})에 안전하게 보존했습니다.`
        : `기존 저장 데이터(${sourceKey})를 읽는 중 오류가 발생했습니다. 원본 키는 덮어쓰지 않고 유지했습니다.`
    });
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
          model: typeof parsed.model === 'string' && parsed.model.trim()
            ? parsed.model.trim()
            : DEFAULT_MODEL
        };
      }
    } catch (_) {
      // Ignore corrupt settings
    }
    return { apiKey: '', model: DEFAULT_MODEL };
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch (_) {
      showToast('브라우저 저장소(localStorage)에 설정을 저장할 수 없습니다.', 'error');
    }
  }

  function loadProject() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEYS.PROJECT);
    } catch (_) {
      return createEmptyProject();
    }

    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          preserveCorruptRaw(raw, STORAGE_KEYS.PROJECT);
          return createEmptyProject();
        }
        // Snapshot pre-v2 raw project once into _backup before schema upgrade
        if (!parsed.schemaVersion || parsed.schemaVersion < SCHEMA_VERSION) {
          if (!localStorage.getItem(STORAGE_KEYS.PROJECT_BACKUP)) {
            safeSetLocalStorage(STORAGE_KEYS.PROJECT_BACKUP, raw);
          }
        }
        return safeMergeProject(parsed);
      } catch (_) {
        preserveCorruptRaw(raw, STORAGE_KEYS.PROJECT);
        return createEmptyProject();
      }
    }

    // Current key empty -> automatically scan legacy keys and migrate without deleting originals
    const legacyKeys = findLegacyProjectKeys();
    for (const legacyKey of legacyKeys) {
      const legacyRaw = localStorage.getItem(legacyKey);
      if (!legacyRaw) continue;
      const backupKey = `${legacyKey}_backup`;
      if (!localStorage.getItem(backupKey)) {
        safeSetLocalStorage(backupKey, legacyRaw);
      }
      try {
        const parsed = JSON.parse(legacyRaw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const migrated = safeMergeProject(parsed);
          if (hasMeaningfulContent(migrated)) {
            startupNotifications.push({
              type: 'success',
              duration: 5000,
              message: `이전 저장 키(${legacyKey})에서 기존 작업을 자동 복구했습니다. (원본은 ${backupKey}에 보관됨)`
            });
            return migrated;
          }
        }
      } catch (_) {
        preserveCorruptRaw(legacyRaw, legacyKey);
      }
    }

    return createEmptyProject();
  }

  function cleanHistoryArray(rawList) {
    if (!Array.isArray(rawList)) return { list: [], changed: false };
    let changed = false;
    const byId = new Map();

    rawList.forEach((raw) => {
      const merged = safeMergeProject(raw);
      if (!hasMeaningfulContent(merged)) {
        changed = true;
        return;
      }
      const existing = byId.get(merged.id);
      if (!existing) {
        byId.set(merged.id, merged);
      } else {
        changed = true;
        const existingTs = new Date(existing.updatedAt || 0).getTime();
        const candidateTs = new Date(merged.updatedAt || 0).getTime();
        if (candidateTs >= existingTs) {
          byId.set(merged.id, merged);
        }
      }
    });

    const list = Array.from(byId.values())
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
      .slice(0, MAX_HISTORY_ITEMS);

    if (list.length !== rawList.length) changed = true;
    return { list, changed };
  }

  function sanitizeHistoryList({ persist = false } = {}) {
    const { list, changed } = cleanHistoryArray(historyList);
    if (changed) {
      historyList = list;
      if (persist) {
        saveHistoryToLocalStorage();
      }
      updateHistoryCountBadge();
    }

    if (lastResetSnapshot && !hasMeaningfulContent(lastResetSnapshot)) {
      lastResetSnapshot = null;
      if (persist) {
        try {
          localStorage.removeItem(STORAGE_KEYS.LAST_RESET);
        } catch (_) {
          // Ignore storage removal errors
        }
      }
    }

    return changed;
  }

  function loadHistoryList() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.HISTORY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const { list, changed } = cleanHistoryArray(parsed);
          // Safely persist cleaned list if empty/duplicate entries were stripped
          if (changed) {
            const textOnly = list.map((item) => stripImagesForStorage(item));
            safeSetLocalStorage(STORAGE_KEYS.HISTORY, JSON.stringify(textOnly));
          }
          return list;
        }
      }
    } catch (_) {
      // Preserve raw corrupt history without overwriting
    }
    return [];
  }

  function loadLastResetSnapshot() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LAST_RESET);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const merged = safeMergeProject(parsed);
          if (hasMeaningfulContent(merged)) {
            return {
              ...merged,
              originalId: typeof parsed.originalId === 'string' && parsed.originalId ? parsed.originalId : merged.id,
              resetAt: typeof parsed.resetAt === 'string' ? parsed.resetAt : merged.updatedAt
            };
          }
        }
      }
    } catch (_) {
      // Ignore corrupt snapshot
    }
    return null;
  }

  function stripImageMetaOnly(images) {
    if (!Array.isArray(images)) return [];
    return images.map((img) => ({
      id: img.id || `img_${Date.now()}`,
      name: img.name || '이미지',
      mimeType: img.mimeType || 'image/jpeg',
      width: img.width || 0,
      height: img.height || 0,
      data: '',
      stripped: true,
      note: '[이미지 첨부됨]'
    }));
  }

  function stripImagesForStorage(proj) {
    return {
      ...proj,
      missionImages: stripImageMetaOnly(proj.missionImages),
      messages: Array.isArray(proj.messages)
        ? proj.messages.map((m) =>
            Array.isArray(m.images) && m.images.length
              ? { ...m, images: stripImageMetaOnly(m.images) }
              : m
          )
        : []
    };
  }

  function saveHistoryToLocalStorage() {
    const textOnlyList = historyList
      .filter((item) => hasMeaningfulContent(item))
      .slice(0, MAX_HISTORY_ITEMS)
      .map((item) => stripImagesForStorage(item));

    // Try saving full list; if tight on localStorage quota, progressively trim oldest entries so active text stays safe
    for (let limit = textOnlyList.length; limit >= 1; limit--) {
      if (safeSetLocalStorage(STORAGE_KEYS.HISTORY, JSON.stringify(textOnlyList.slice(0, limit)))) {
        return true;
      }
    }
    if (!textOnlyList.length) {
      safeSetLocalStorage(STORAGE_KEYS.HISTORY, '[]');
    }
    return false;
  }

  function upsertHistory(proj, { persistToIDB = true } = {}) {
    if (!hasMeaningfulContent(proj)) return;

    const textSnapshot = stripImagesForStorage({
      ...proj,
      updatedAt: proj.updatedAt || new Date().toISOString()
    });

    const idx = historyList.findIndex((item) => item.id === textSnapshot.id);
    if (idx !== -1) {
      historyList[idx] = textSnapshot;
    } else {
      historyList.unshift(textSnapshot);
    }

    historyList = historyList
      .filter((item) => hasMeaningfulContent(item))
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
      .slice(0, MAX_HISTORY_ITEMS);

    saveHistoryToLocalStorage();
    if (persistToIDB) {
      ProjectIDB.put(proj);
    }
    updateHistoryCountBadge();
  }

  function saveLastResetSnapshot(proj) {
    if (!hasMeaningfulContent(proj)) return;
    const resetAt = new Date().toISOString();
    const fullSnapshot = { ...proj, originalId: proj.id, resetAt };
    lastResetSnapshot = stripImagesForStorage(fullSnapshot);

    safeSetLocalStorage(STORAGE_KEYS.LAST_RESET, JSON.stringify(lastResetSnapshot));
    ProjectIDB.put({ ...fullSnapshot, id: IDB_LAST_RESET_KEY });
  }

  function archiveCurrentBeforeReplace({ markAsReset = false } = {}) {
    if (!hasMeaningfulContent(project)) return;
    project.updatedAt = new Date().toISOString();
    // Upsert by existing project.id (never duplicates an already-archived project)
    upsertHistory(project, { persistToIDB: true });
    if (markAsReset) {
      saveLastResetSnapshot(project);
    }
  }

  function saveProject({ skipHistory = false } = {}) {
    project.schemaVersion = SCHEMA_VERSION;
    project.updatedAt = new Date().toISOString();

    const meaningful = hasMeaningfulContent(project);

    // 1. Only persist meaningful projects to IndexedDB (keep empty fresh sessions in memory only)
    if (meaningful) {
      ProjectIDB.put(project);
    }

    // 2. Sync active project slot to localStorage (quota-safe fallback keeps text intact)
    const fullJson = JSON.stringify(project);
    const shouldStripFirst = fullJson.length > LOCAL_STORAGE_IMAGE_SOFT_LIMIT && idbAvailable;

    let savedFull = false;
    if (!shouldStripFirst) {
      savedFull = safeSetLocalStorage(STORAGE_KEYS.PROJECT, fullJson);
    }

    if (!savedFull) {
      const stripped = stripImagesForStorage(project);
      const savedTextOnly = safeSetLocalStorage(STORAGE_KEYS.PROJECT, JSON.stringify(stripped));
      if (!savedTextOnly && !storageQuotaWarned) {
        storageQuotaWarned = true;
        showToast(
          '브라우저 localStorage 용량이 부족합니다. [API 설정 → 백업 내보내기]로 JSON 백업을 권장합니다.',
          'warning',
          5200
        );
      } else if (savedTextOnly && !idbAvailable && !storageQuotaWarned) {
        storageQuotaWarned = true;
        showToast(
          '브라우저 저장 용량 한도에 도달해 이미지 원본을 제외하고 텍스트 기록과 [이미지 첨부됨] 정보만 저장했습니다.',
          'warning',
          5200
        );
      }
    }

    // 3. Upsert into history ONLY when project has meaningful content; prune if emptied back to blank
    if (!skipHistory) {
      if (meaningful) {
        upsertHistory(project, { persistToIDB: false });
      } else if (historyList.some((item) => item.id === project.id)) {
        historyList = historyList.filter((item) => item.id !== project.id);
        saveHistoryToLocalStorage();
        if (idbAvailable) {
          ProjectIDB.del(project.id);
        }
        updateHistoryCountBadge();
      }
    }
  }

  function mergeHydratedImages(targetProj, idbProj) {
    if (!idbProj || typeof idbProj !== 'object') return false;
    let changed = false;

    if (Array.isArray(idbProj.missionImages) && idbProj.missionImages.length) {
      const targetHasFull = (targetProj.missionImages || []).some((im) => im && !im.stripped && im.data);
      const idbHasFull = idbProj.missionImages.some((im) => im && !im.stripped && im.data);
      if (!targetHasFull && idbHasFull) {
        targetProj.missionImages = idbProj.missionImages.map(safeMergeImageItem).filter(Boolean);
        changed = true;
      }
    }

    if (Array.isArray(idbProj.messages) && Array.isArray(targetProj.messages)) {
      const idbImgByTs = new Map();
      idbProj.messages.forEach((m) => {
        if (m && Array.isArray(m.images) && m.images.some((im) => im && !im.stripped && im.data)) {
          idbImgByTs.set(`${m.timestamp || ''}|${m.content || ''}`, m.images);
        }
      });

      targetProj.messages.forEach((m) => {
        if (!m || !Array.isArray(m.images) || !m.images.length) return;
        const hasStripped = m.images.some((im) => im && im.stripped);
        if (!hasStripped) return;
        const found = idbImgByTs.get(`${m.timestamp || ''}|${m.content || ''}`);
        if (found) {
          m.images = found.map(safeMergeImageItem).filter(Boolean);
          changed = true;
        }
      });
    }

    return changed;
  }

  async function hydrateFromIndexedDB() {
    sanitizeHistoryList({ persist: true });

    try {
      await ProjectIDB.open();
      idbAvailable = true;
    } catch (_) {
      idbAvailable = false;
    }

    updateStorageStatusBadge();
    if (!idbAvailable) return;

    // Hydrate full images for active project if localStorage only stored stripped metadata
    if (hasMeaningfulContent(project)) {
      const idbActive = await ProjectIDB.get(project.id);
      if (idbActive && mergeHydratedImages(project, idbActive)) {
        renderMeetingFeed();
        renderBridgeCards({ applyAutoCollapse: false });
      } else if (!idbActive) {
        // Seed IndexedDB with current project on first upgrade
        ProjectIDB.put(project);
      }
    }

    // Seed current active project into history if meaningful and missing
    if (hasMeaningfulContent(project) && !historyList.some((h) => h.id === project.id)) {
      upsertHistory(project, { persistToIDB: true });
    }
  }

  function updateStorageStatusBadge() {
    if (!el.storageStatusPill) return;
    if (idbAvailable) {
      el.storageStatusPill.textContent = 'IndexedDB + localStorage 보호 중';
      el.storageStatusPill.className = 'pill pill--done';
    } else {
      el.storageStatusPill.textContent = 'localStorage 텍스트 보호 모드';
      el.storageStatusPill.className = 'pill pill--neutral';
    }
  }

  function updateHistoryCountBadge() {
    if (!el.historyCountBadge) return;
    el.historyCountBadge.textContent = String(historyList.length);
  }

  function formatDateTimeShort(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function renderHistoryModal() {
    if (!el.historyList) return;

    // Safely prune any empty or duplicate entries whenever the archive modal opens
    sanitizeHistoryList({ persist: true });

    // 1. Render last reset recovery banner
    if (el.lastResetBanner && lastResetSnapshot && hasMeaningfulContent(lastResetSnapshot)) {
      el.lastResetBanner.classList.remove('hidden');
      const title = lastResetSnapshot.mission.trim() || '(제목 없는 작업)';
      const when = formatDateTimeShort(lastResetSnapshot.resetAt || lastResetSnapshot.updatedAt);
      el.lastResetSummary.textContent = `${title} · 대화 ${lastResetSnapshot.messages.length}건 (${when} 백업)`;
    } else if (el.lastResetBanner) {
      el.lastResetBanner.classList.add('hidden');
    }

    // 2. Render saved project list
    el.historyList.innerHTML = '';

    if (!historyList.length) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '보관된 프로젝트가 아직 없습니다. 회의를 시작하거나 의견을 입력하면 자동으로 보관함에 저장됩니다.';
      el.historyList.appendChild(empty);
      refreshIcons();
      return;
    }

    historyList.forEach((item) => {
      const isCurrent = item.id === project.id;
      const filledResults = EXPERT_KEYS.filter((k) => (item.results?.[k] || '').trim().length > 0).length;
      const imageCount =
        (item.missionImages?.length || 0) +
        (item.messages || []).reduce((sum, m) => sum + (m.images?.length || 0), 0);

      const row = document.createElement('div');
      row.className = `history-item${isCurrent ? ' is-current' : ''}`;

      const main = document.createElement('div');
      main.className = 'history-item__main';
      main.innerHTML = `
        <div class="history-item__title-row">
          ${isCurrent ? '<span class="pill pill--active">현재 작업</span>' : ''}
          <h3 class="history-item__title"></h3>
        </div>
        <div class="history-item__meta">
          <span>대화 ${item.messages.length}건</span>
          <span>외부 결과 ${filledResults}/5</span>
          ${imageCount > 0 ? `<span>이미지 ${imageCount}장</span>` : ''}
          <span>${formatDateTimeShort(item.updatedAt)}</span>
        </div>
      `;
      main.querySelector('.history-item__title').textContent = item.mission.trim() || '(미션 제목 없음)';
      main.addEventListener('click', () => {
        if (!isCurrent) switchToProject(item.id);
        else closeModal('history-modal');
      });

      const actions = document.createElement('div');
      actions.className = 'history-item__actions';

      if (!isCurrent) {
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'btn btn--surface btn--xs';
        loadBtn.innerHTML = '<i data-lucide="folder-open"></i><span>열기</span>';
        loadBtn.addEventListener('click', () => switchToProject(item.id));
        actions.appendChild(loadBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.title = '보관함에서 삭제';
      delBtn.setAttribute('aria-label', '보관함에서 삭제');
      delBtn.innerHTML = '<i data-lucide="trash-2"></i>';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteHistoryItem(item.id);
      });
      actions.appendChild(delBtn);

      row.appendChild(main);
      row.appendChild(actions);
      el.historyList.appendChild(row);
    });

    refreshIcons();
  }

  async function switchToProject(targetId) {
    if (isRunningMeeting) {
      showToast('회의가 진행 중입니다. 먼저 [회의 중단] 후 전환해 주세요.', 'warning');
      return;
    }

    const fallbackItem = historyList.find((item) => item.id === targetId);
    if (!fallbackItem) return;

    // Save current project before switching ONLY if it has meaningful content
    if (hasMeaningfulContent(project)) {
      upsertHistory(project, { persistToIDB: true });
    }

    const idbFull = idbAvailable ? await ProjectIDB.get(targetId) : null;
    const loaded = safeMergeProject(idbFull || fallbackItem);
    if (idbFull) {
      mergeHydratedImages(loaded, idbFull);
    }

    pendingMissionImages = [];
    pendingChatImages = [];
    storageQuotaWarned = false;
    project = loaded;
    saveProject({ skipHistory: true });
    renderAll();
    closeModal('history-modal');
    showToast(`"${(project.mission || '프로젝트').slice(0, 32)}" 작업을 불러왔습니다.`, 'success');
  }

  async function restoreLastResetSnapshot() {
    if (isRunningMeeting) {
      showToast('회의가 진행 중입니다. 먼저 [회의 중단] 후 복구해 주세요.', 'warning');
      return;
    }
    if (!lastResetSnapshot || !hasMeaningfulContent(lastResetSnapshot)) {
      showToast('복구할 직전 초기화 스냅샷이 없습니다.', 'info');
      return;
    }

    if (hasMeaningfulContent(project)) {
      upsertHistory(project, { persistToIDB: true });
    }

    const idbSnap = idbAvailable ? await ProjectIDB.get(IDB_LAST_RESET_KEY) : null;
    const source = idbSnap && idbSnap.resetAt === lastResetSnapshot.resetAt ? idbSnap : lastResetSnapshot;
    const restored = safeMergeProject({
      ...source,
      id: source.originalId || lastResetSnapshot.originalId || lastResetSnapshot.id || generateProjectId()
    });

    pendingMissionImages = [];
    pendingChatImages = [];
    storageQuotaWarned = false;
    project = restored;
    saveProject();
    renderAll();
    closeModal('history-modal');
    showToast('초기화 직전 작업을 복구했습니다.', 'success');
  }

  async function deleteHistoryItem(targetId) {
    const target = historyList.find((h) => h.id === targetId);
    if (!target) return;

    const title = target.mission.trim() || '(미션 제목 없음)';
    if (!window.confirm(`"${title}" 항목을 보관함에서 삭제할까요?`)) {
      return;
    }

    historyList = historyList.filter((h) => h.id !== targetId);
    saveHistoryToLocalStorage();
    if (targetId !== project.id) {
      await ProjectIDB.del(targetId);
    }
    updateHistoryCountBadge();
    renderHistoryModal();
    showToast('보관함 항목을 삭제했습니다.', 'info');
  }

  function startFreshProject({ markAsReset = false } = {}) {
    if (isRunningMeeting) return;
    const hadContent = hasMeaningfulContent(project);
    if (hadContent) {
      archiveCurrentBeforeReplace({ markAsReset });
    }
    pendingMissionImages = [];
    pendingChatImages = [];
    storageQuotaWarned = false;
    // Keep new empty workspace in memory with 1 unique ID (not pushed to history or IndexedDB)
    project = createEmptyProject();
    saveProject({ skipHistory: true });
    renderAll();
  }

  async function exportBackupJson() {
    try {
      const fullHistory = [];
      for (const item of historyList) {
        const idbCopy = idbAvailable ? await ProjectIDB.get(item.id) : null;
        fullHistory.push(idbCopy ? safeMergeProject(idbCopy) : item);
      }

      const idbReset = idbAvailable && lastResetSnapshot
        ? await ProjectIDB.get(IDB_LAST_RESET_KEY)
        : null;

      const bundle = {
        app: 'ai-team-control-tower',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        modelPreference: settings.model,
        activeProject: project,
        history: fullHistory,
        lastResetSnapshot: idbReset || lastResetSnapshot || null
      };

      const dateStr = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AI팀_컨트롤타워_백업_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('전체 작업 및 보관함을 JSON 백업 파일로 내보냈습니다. (API 키 제외)', 'success', 4000);
    } catch (err) {
      showToast(err.message || '백업 파일 내보내기에 실패했습니다.', 'error');
    }
  }

  async function importBackupJson(file) {
    if (!file) return;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('올바른 백업 JSON 형식이 아닙니다.');
      }

      // Protect current work before restoring
      archiveCurrentBeforeReplace({ markAsReset: true });

      let importedActive = null;
      let importedHistoryCount = 0;

      if (parsed.activeProject && typeof parsed.activeProject === 'object') {
        importedActive = safeMergeProject(parsed.activeProject);
        if (Array.isArray(parsed.history)) {
          for (const h of parsed.history) {
            const merged = safeMergeProject(h);
            if (hasMeaningfulContent(merged)) {
              upsertHistory(merged, { persistToIDB: true });
              importedHistoryCount++;
            }
          }
        }
        if (parsed.lastResetSnapshot && typeof parsed.lastResetSnapshot === 'object') {
          const mergedReset = safeMergeProject(parsed.lastResetSnapshot);
          if (hasMeaningfulContent(mergedReset)) {
            saveLastResetSnapshot(mergedReset);
          }
        }
      } else if ('mission' in parsed || 'messages' in parsed || 'dispatch' in parsed) {
        // Single project JSON import support
        importedActive = safeMergeProject(parsed);
      } else {
        throw new Error('백업 파일에서 프로젝트 데이터를 찾을 수 없습니다.');
      }

      if (importedActive) {
        pendingMissionImages = [];
        pendingChatImages = [];
        storageQuotaWarned = false;
        project = importedActive;
        saveProject();
      }

      renderAll();
      closeModal('api-modal');
      showToast(
        importedHistoryCount > 0
          ? `백업을 복원했습니다 (현재 작업 + 보관함 ${importedHistoryCount}건).`
          : '백업 프로젝트 데이터를 복원했습니다.',
        'success',
        4500
      );
    } catch (err) {
      showToast(`백업 불러오기 실패: ${err.message || 'JSON 형식을 확인해 주세요.'}`, 'error', 5000);
    }
  }

  function normalizeDispatch(raw) {
    const base = createEmptyDispatch();
    if (!raw || typeof raw !== 'object') return base;

    const cleanStr = (v) => (typeof v === 'string' ? v : '');

    if (raw.pickle && typeof raw.pickle === 'object') {
      base.pickle = {
        needed: Boolean(raw.pickle.needed),
        task_summary: cleanStr(raw.pickle.task_summary),
        prompt: cleanStr(raw.pickle.prompt)
      };
    }

    if (raw.claude && typeof raw.claude === 'object') {
      base.claude = {
        needed: Boolean(raw.claude.needed),
        task_summary: cleanStr(raw.claude.task_summary),
        prompt: cleanStr(raw.claude.prompt)
      };
    }

    if (raw.muse && typeof raw.muse === 'object') {
      const taskType = raw.muse.task_type === 'sns_publish' ? 'sns_publish' : 'creative';
      const rawPlatforms = Array.isArray(raw.muse.platforms) ? raw.muse.platforms : [];
      const platforms = rawPlatforms
        .map((p) => String(p).toLowerCase().trim())
        .filter((p) => p === 'instagram' || p === 'threads');

      base.muse = {
        needed: Boolean(raw.muse.needed),
        task_type: taskType,
        platforms: Array.from(new Set(platforms)),
        prompt: cleanStr(raw.muse.prompt),
        media_guide: cleanStr(raw.muse.media_guide)
      };
    }

    if (raw.gpt && typeof raw.gpt === 'object') {
      base.gpt = {
        needed: Boolean(raw.gpt.needed),
        task_summary: cleanStr(raw.gpt.task_summary),
        prompt: cleanStr(raw.gpt.prompt)
      };
    }

    if (raw.antigravity && typeof raw.antigravity === 'object') {
      base.antigravity = {
        needed: Boolean(raw.antigravity.needed),
        task_summary: cleanStr(raw.antigravity.task_summary),
        prompt: cleanStr(raw.antigravity.prompt)
      };
    }

    return base;
  }

  /* ------------------------------------------------------------------------
     Utility Functions
     ------------------------------------------------------------------------ */
  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function renderMarkdownSafe(text) {
    const source = typeof text === 'string' ? text : '';
    if (window.marked && typeof window.marked.parse === 'function') {
      // Preserve single tildes used in Korean ranges (e.g. 2~3번, 3~5초) outside fenced code blocks
      const segments = source.split(/(```[\s\S]*?```)/g);
      const escapedSource = segments
        .map((seg, idx) => (idx % 2 === 1 ? seg : seg.replace(/(^|[^~])~(?!~)/g, '$1&#126;')))
        .join('');
      const rawHtml = window.marked.parse(escapedSource, { breaks: true, gfm: true });
      if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
        return window.DOMPurify.sanitize(rawHtml);
      }
      return rawHtml;
    }
    // Safe HTML-escaped fallback if CDN marked isn't loaded
    return source
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br />');
  }

  async function copyToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function showToast(message, type = 'info', duration = 3400) {
    const iconMap = {
      success: 'check-circle-2',
      warning: 'alert-triangle',
      error: 'x-circle',
      info: 'info'
    };

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.innerHTML = `
      <i data-lucide="${iconMap[type] || 'info'}" class="toast__icon" aria-hidden="true"></i>
      <span></span>
    `;
    toast.querySelector('span').textContent = message;
    el.toastContainer.appendChild(toast);
    refreshIcons();

    window.setTimeout(() => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    }, duration);
  }

  function formatTime(isoOrDate) {
    const d = isoOrDate ? new Date(isoOrDate) : new Date();
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      }
    });
  }

  /* ------------------------------------------------------------------------
     Image Compression (HTML5 Canvas: max 1024px, JPEG 0.75, pure Base64)
     & Multimodal Helpers
     ------------------------------------------------------------------------ */
  function getImageDataUrl(img) {
    if (!img || img.stripped || !img.data) return '';
    return `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
  }

  function hasAnyProjectImages() {
    if (Array.isArray(project.missionImages) && project.missionImages.length > 0) {
      return true;
    }
    return project.messages.some(
      (m) => Array.isArray(m.images) && m.images.length > 0
    );
  }

  function collectSessionImages() {
    const valid = [];
    const pushValid = (list) => {
      if (!Array.isArray(list)) return;
      list.forEach((img) => {
        if (img && !img.stripped && typeof img.data === 'string' && img.data.length > 0) {
          valid.push(img);
        }
      });
    };

    pushValid(project.missionImages);
    project.messages.forEach((m) => pushValid(m.images));

    if (valid.length <= MAX_SESSION_MULTIMODAL_IMAGES) return valid;
    // Keep mission images + most recent chat images within cap
    const missionValid = (project.missionImages || []).filter(
      (img) => img && !img.stripped && img.data
    );
    const remainingSlots = Math.max(0, MAX_SESSION_MULTIMODAL_IMAGES - missionValid.length);
    const chatValid = valid.slice(missionValid.length);
    return [...missionValid.slice(0, MAX_SESSION_MULTIMODAL_IMAGES), ...chatValid.slice(-remainingSlots)];
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('이미지 파일만 첨부할 수 있습니다.'));
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();

      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (!origW || !origH) {
            throw new Error('이미지 크기를 읽을 수 없습니다.');
          }

          const longEdge = Math.max(origW, origH);
          const scale = longEdge > MAX_IMAGE_LONG_EDGE ? MAX_IMAGE_LONG_EDGE / longEdge : 1;
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('브라우저 Canvas를 초기화할 수 없습니다.');
          }

          // Fill white background so transparent PNGs compress cleanly to JPEG
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const dataUrl = canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY);
          const pureBase64 = dataUrl.replace(/^data:[^;]+;base64,/, '');

          resolve({
            id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: file.name || `image_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.jpg`,
            mimeType: 'image/jpeg',
            data: pureBase64,
            width: targetW,
            height: targetH,
            stripped: false
          });
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`이미지를 불러올 수 없습니다: ${file.name || '파일'}`));
      };

      img.src = objectUrl;
    });
  }

  async function addFilesToStaged(scope, fileList) {
    const files = Array.from(fileList || []).filter(
      (f) => f && f.type && f.type.startsWith('image/')
    );
    if (!files.length) return;

    const targetArr = scope === 'mission' ? pendingMissionImages : pendingChatImages;
    const remaining = MAX_IMAGES_PER_INPUT - targetArr.length;

    if (remaining <= 0) {
      showToast(`이미지는 한 번에 최대 ${MAX_IMAGES_PER_INPUT}장까지 첨부할 수 있습니다.`, 'warning');
      return;
    }

    const filesToProcess = files.slice(0, remaining);
    if (files.length > remaining) {
      showToast(`최대 ${MAX_IMAGES_PER_INPUT}장 제한으로 앞의 ${filesToProcess.length}장만 첨부합니다.`, 'warning');
    }

    let addedCount = 0;
    for (const file of filesToProcess) {
      try {
        const compressed = await compressImageFile(file);
        targetArr.push(compressed);
        addedCount++;
      } catch (err) {
        showToast(err.message || '이미지 압축 중 오류가 발생했습니다.', 'error');
      }
    }

    if (addedCount > 0) {
      renderStagedPreviews(scope);
      showToast(
        `이미지 ${addedCount}장이 자동 압축(최대 ${MAX_IMAGE_LONG_EDGE}px JPEG)되어 첨부되었습니다.`,
        'info',
        2600
      );
    }
  }

  function handlePasteImages(event, scope) {
    if (isRunningMeeting) return;
    const items = event.clipboardData?.items;
    if (!items || !items.length) return;

    const imageFiles = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }

    if (!imageFiles.length) return;
    // If clipboard has no plain text, prevent default so nothing weird pastes
    const plainText = event.clipboardData.getData('text/plain');
    if (!plainText) {
      event.preventDefault();
    }
    addFilesToStaged(scope, imageFiles);
  }

  function openImageLightbox(img) {
    const src = getImageDataUrl(img);
    if (!src) {
      showToast('저장 용량 절약으로 이미지 원본이 제외되어 확대할 수 없습니다.', 'info');
      return;
    }
    el.lightboxImage.src = src;
    el.lightboxImage.alt = img.name || '첨부 이미지';
    const dimText = img.width && img.height ? ` · ${img.width}×${img.height}` : '';
    el.lightboxCaption.textContent = `${img.name || '첨부 이미지'}${dimText}`;
    openModal('image-lightbox-modal');
  }

  function createImageStripElement(images) {
    if (!Array.isArray(images) || !images.length) return null;
    const strip = document.createElement('div');
    strip.className = 'msg-images';

    images.forEach((img) => {
      const src = getImageDataUrl(img);
      if (src) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'msg-thumb-btn';
        btn.title = `${img.name || '첨부 이미지'} 크게 보기`;
        btn.innerHTML = `<img src="${src}" alt="" loading="lazy" />`;
        btn.querySelector('img').alt = img.name || '첨부 이미지';
        btn.addEventListener('click', () => openImageLightbox(img));
        strip.appendChild(btn);
      } else {
        const chip = document.createElement('span');
        chip.className = 'msg-thumb-placeholder';
        chip.innerHTML = `<i data-lucide="image" aria-hidden="true"></i><span></span>`;
        chip.querySelector('span').textContent = `[이미지 첨부됨] ${img.name || ''}`.trim();
        strip.appendChild(chip);
      }
    });

    return strip;
  }

  function renderStagedPreviews(scope) {
    const list = scope === 'mission' ? pendingMissionImages : pendingChatImages;
    const container = scope === 'mission' ? el.missionImagePreview : el.chatImagePreview;
    const attachBtn = scope === 'mission' ? el.missionAttachBtn : el.chatAttachBtn;
    const countBadge = scope === 'mission' ? el.missionAttachCount : el.chatAttachCount;
    if (!container || !attachBtn || !countBadge) return;

    container.innerHTML = '';

    if (!list.length) {
      container.classList.add('hidden');
      attachBtn.classList.remove('has-files');
      countBadge.classList.add('hidden');
      countBadge.textContent = '0';
      return;
    }

    container.classList.remove('hidden');
    attachBtn.classList.add('has-files');
    countBadge.classList.remove('hidden');
    countBadge.textContent = String(list.length);

    list.forEach((img, index) => {
      const wrap = document.createElement('div');
      wrap.className = 'attach-thumb';

      const imgBtn = document.createElement('button');
      imgBtn.type = 'button';
      imgBtn.className = 'attach-thumb__img-btn';
      imgBtn.title = `${img.name} 크게 보기`;
      imgBtn.innerHTML = `<img src="${getImageDataUrl(img)}" alt="" />`;
      imgBtn.querySelector('img').alt = img.name || '첨부 이미지';
      imgBtn.addEventListener('click', () => openImageLightbox(img));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'attach-thumb__remove';
      removeBtn.setAttribute('aria-label', `${img.name || '이미지'} 삭제`);
      removeBtn.title = '첨부 삭제';
      removeBtn.innerHTML = `<i data-lucide="x"></i>`;
      removeBtn.addEventListener('click', () => {
        list.splice(index, 1);
        renderStagedPreviews(scope);
      });

      wrap.appendChild(imgBtn);
      wrap.appendChild(removeBtn);
      container.appendChild(wrap);
    });

    const meta = document.createElement('span');
    meta.className = 'attach-preview__meta';
    meta.textContent = `${list.length} / ${MAX_IMAGES_PER_INPUT}장 · 1024px 자동 압축됨`;
    container.appendChild(meta);
    refreshIcons();
  }

  /* ------------------------------------------------------------------------
     Gemini REST API Client (Multimodal Support)
     ------------------------------------------------------------------------ */
  async function callGemini({
    systemInstruction,
    userPrompt,
    images = [],
    jsonMode = false,
    useSchema = false,
    temperature = 0.7,
    signal
  }) {
    const apiKey = settings.apiKey.trim();
    const model = settings.model.trim() || DEFAULT_MODEL;

    if (!apiKey) {
      throw new Error('Gemini API 키가 설정되지 않았습니다. 상단 [API 설정]에서 키를 입력해 주세요.');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const generationConfig = {
      temperature
    };

    if (jsonMode) {
      generationConfig.responseMimeType = 'application/json';
      if (useSchema) {
        generationConfig.responseSchema = DISPATCH_RESPONSE_SCHEMA;
      }
    }

    const validImages = Array.isArray(images)
      ? images.filter((img) => img && !img.stripped && typeof img.data === 'string' && img.data.length > 0)
      : [];

    const userParts = [{ text: userPrompt }];
    validImages.forEach((img) => {
      userParts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/jpeg',
          data: img.data
        }
      });
    });

    const payload = {
      systemInstruction: {
        parts: [{ text: systemInstruction }]
      },
      contents: [
        {
          role: 'user',
          parts: userParts
        }
      ],
      generationConfig
    };

    let response;
    let data = {};

    for (let attempt = 0; attempt < 2; attempt++) {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal
      });

      data = await response.json().catch(() => ({}));

      if (response.status === 429 && attempt === 0) {
        showToast('요청 한도(429)에 도달해 약 3초 후 자동으로 1회 재시도합니다…', 'info', 3200);
        await sleep(3000, signal);
        continue;
      }
      break;
    }

    if (!response.ok) {
      const errMsg = data?.error?.message || `HTTP ${response.status} 오류가 발생했습니다.`;
      const looksLikeMultimodalError =
        validImages.length > 0 &&
        (response.status === 400 ||
          response.status === 404 ||
          response.status === 422 ||
          /image|inline|multimodal|modality|mime|media|unsupported|vision/i.test(errMsg));

      if (looksLikeMultimodalError) {
        throw new Error(
          `선택된 모델(${model})이 이미지 입력을 지원하지 않거나 이미지 처리에 실패했습니다. [API 설정]에서 gemini-2.5-flash 또는 gemini-2.5-pro 등 멀티모달 지원 모델로 변경해 주세요. (상세: ${errMsg})`
        );
      }
      throw new Error(`Gemini API 오류: ${errMsg}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!text) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      throw new Error(`모델이 빈 응답을 반환했습니다.${finishReason ? ` (사유: ${finishReason})` : ''}`);
    }

    return text;
  }

  function parseJsonSafely(text) {
    const cleaned = text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    try {
      return JSON.parse(cleaned);
    } catch (_) {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start !== -1 && end > start) {
        return JSON.parse(cleaned.slice(start, end + 1));
      }
      throw new Error('팀장이 반환한 지시서 JSON 파싱에 실패했습니다.');
    }
  }

  function stripDebateControlTags(text) {
    if (typeof text !== 'string') return '';
    return text
      .replace(/`?\[\[\s*STATUS\s*:[^\]]*\]\]`?/gi, '')
      .replace(/`?\[\[\s*NEXT_FOCUS\s*:[^\]]*\]\]`?/gi, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function parseLeadDebateControl(rawText, { round, maxRounds }) {
    const text = typeof rawText === 'string' ? rawText : '';
    const statusMatch = text.match(/\[\[\s*STATUS\s*:\s*(CONTINUE|CONCLUDE)\s*\]\]/i);
    const focusMatch = text.match(/\[\[\s*NEXT_FOCUS\s*:\s*([^\]]+?)\s*\]\]/i);

    const cleanText = stripDebateControlTags(text);
    const isFinalRound = round >= maxRounds;

    let status;
    if (isFinalRound) {
      status = 'CONCLUDE';
    } else if (statusMatch) {
      status = statusMatch[1].toUpperCase() === 'CONCLUDE' ? 'CONCLUDE' : 'CONTINUE';
    } else {
      // Safe fallback when control tag is omitted: continue if not final round, conclude if final round
      status = 'CONTINUE';
    }

    const nextFocus =
      status === 'CONTINUE'
        ? (focusMatch && focusMatch[1].trim()
            ? focusMatch[1].trim()
            : '직전 라운드 미해결 쟁점 보완 및 최종 실행안 합의')
        : '';

    return { cleanText, status, nextFocus };
  }

  function buildTranscriptText(messages) {
    if (!messages.length) return '(아직 발언 없음)';
    return messages
      .map((m) => {
        const cleanBody = stripDebateControlTags(m.content || '');
        if (m.role === 'user' || m.personaId === 'user') {
          const targetLabel = CHAT_TARGET_LABELS[m.target] || '전체 토론';
          const imgMeta =
            Array.isArray(m.images) && m.images.length
              ? `\n[이미지 첨부됨 ${m.images.length}장: ${m.images.map((im) => im.name || '이미지').join(', ')}]`
              : '';
          return `[사용자 발언 · 나 (총괄) · 대상: ${targetLabel}]\n${cleanBody}${imgMeta}`;
        }
        const tag = m.debateRound
          ? `토론 ${m.debateRound}라운드${m.isConclusion ? ' · 최종 합의 결론' : ''}`
          : m.isFollowup
            ? '추가 응답'
            : `턴 ${m.turn}`;
        return `[${tag} · ${m.personaName}(${m.personaRole})]\n${cleanBody}`;
      })
      .join('\n\n---\n\n');
  }

  /* ------------------------------------------------------------------------
     External Expert JSON Dispatch (Shared by Initial Run & Redispatch)
     ------------------------------------------------------------------------ */
  async function dispatchExpertsWithGemini({ mission, signal }) {
    const sessionImages = collectSessionImages();
    const hasImages = hasAnyProjectImages();

    const dispatchSystemPrompt = [
      '당신은 AI 팀의 팀장입니다.',
      '지금까지의 내부 자율 회의록(총괄 사용자의 직접 발언, 추가 논의 및 첨부 이미지 분석 내용 포함)을 바탕으로 외부 전문가 5곳(pickle, claude, muse, gpt, antigravity)에 배분할 맞춤형 지시서를 정확한 JSON 객체로만 출력하세요.',
      '',
      '각 외부 전문가 작성 지침:',
      '1. pickle (외부 실행/전화/조회): 전화 문의, 예약, 거래처/매장 재고 확인, 직접 확인이 필요한 경우에만 needed=true. 실제 전화할 때 그대로 읽을 수 있는 자연스러운 대본 또는 체크리스트 지시문 작성.',
      '2. claude (문장 다듬기/최종 검수 - 무료 한도 절약형): 문장 교정·카피라이팅 다듬기·논리 검수가 필요하면 needed=true. 무료 토큰 절약을 위해 불필요한 배경 설명이나 인사말을 빼고, 다듬어야 할 핵심 원고와 구체적 요청 조건만 담은 1회성 완결 프롬프트 작성 (가급적 1,400자 이내).',
      '3. muse (창작 및 인스타·쓰레드 SNS 발행): SNS 발행이면 task_type="sns_publish" 및 platforms 배열에 해당 플랫폼("instagram", "threads") 포함. prompt에는 인스타그램 캡션(줄바꿈/해시태그 포함)과 쓰레드 타래 문구를 구분해 바로 발행 가능한 완성본 형태로 작성하고, media_guide에 이미지 비율/촬영 구도/카드뉴스 구성 가이드를 상세히 기재. SNS 외 창작 작업이면 task_type="creative", platforms=[].',
      '4. gpt (웹 검색/브레인스토밍): 최신 트렌드 검색, 경쟁사 조사, 가격/팩트 조회, 추가 아이디어 확장이 필요하면 needed=true. 바로 검색·브레인스토밍할 수 있는 구체적 프롬프트 작성 (가급적 1,400자 이내).',
      '5. antigravity (개발/코드 작성/웹앱 수정 및 배포): 웹사이트·랜딩페이지 제작, 코드 작성/버그 수정, 기능 추가, GitHub Pages 등 배포 작업이 필요한 경우에만 needed=true로 설정하고 기술 요구사항·화면 구성·배포 조건이 담긴 명확한 개발 지시서를 작성하세요. 개발·코딩·웹페이지 제작이 필요 없는 업무라면 반드시 needed=false로 설정하세요.',
      '',
      '중요 1: 대화 중 "나 (총괄)" 사용자의 지시나 방향 수정이 있었다면 반드시 최우선으로 반영하세요.',
      '중요 2: 첨부된 이미지가 있다면, 외부 툴에는 텍스트만 전달되므로 이미지에서 파악한 핵심 정보(텍스트, 수치, 제품/디자인 특징, UI 오류, 수정 포인트 등)를 각 전문가의 prompt 텍스트에 구체적으로 서술해 반영하세요.',
      '필요 없는 전문가는 needed=false로 설정하고, task_summary는 "이번 미션에서는 필요하지 않음"처럼 짧게 기재하고 prompt는 빈 문자열("")로 두세요.'
    ].join('\n');

    const missionImageNote =
      Array.isArray(project.missionImages) && project.missionImages.length
        ? `\n[미션 첨부 이미지 ${project.missionImages.length}장: ${project.missionImages.map((im) => im.name || '이미지').join(', ')}]`
        : '';

    const dispatchUserPrompt = [
      `[오늘의 미션]`,
      `${mission || '(채팅 기반 자유 논의)'}${missionImageNote}`,
      '',
      `[내부 자율 회의 전체 회의록]`,
      buildTranscriptText(project.messages),
      '',
      hasImages
        ? '위 회의 결론, 총괄 의견, 그리고 함께 전달된 첨부 이미지에서 파악한 핵심 정보를 모두 텍스트로 녹여 지정된 JSON 스키마대로 외부 전문가 5곳의 지시서를 생성하세요.'
        : '위 회의 결론과 총괄 의견을 충실히 반영하여 지정된 JSON 스키마대로 외부 전문가 5곳의 지시서를 생성하세요.'
    ].join('\n');

    let dispatchRawText;
    try {
      dispatchRawText = await callGemini({
        systemInstruction: dispatchSystemPrompt,
        userPrompt: dispatchUserPrompt,
        images: sessionImages,
        jsonMode: true,
        useSchema: true,
        temperature: 0.35,
        signal
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      // Retry without strict responseSchema in case a custom model doesn't support schema constraints
      dispatchRawText = await callGemini({
        systemInstruction: `${dispatchSystemPrompt}\n\n반드시 다음 키 구조를 지키세요: {"pickle":{"needed":boolean,"task_summary":string,"prompt":string},"claude":{"needed":boolean,"task_summary":string,"prompt":string},"muse":{"needed":boolean,"task_type":"sns_publish"|"creative","platforms":["instagram"|"threads"],"prompt":string,"media_guide":string},"gpt":{"needed":boolean,"task_summary":string,"prompt":string},"antigravity":{"needed":boolean,"task_summary":string,"prompt":string}}`,
        userPrompt: dispatchUserPrompt,
        images: sessionImages,
        jsonMode: true,
        useSchema: false,
        temperature: 0.35,
        signal
      });
    }

    const parsed = parseJsonSafely(dispatchRawText);
    // Update only dispatch instructions; preserve project.results untouched
    project.dispatch = normalizeDispatch(parsed);
    project.dispatched = true;
    project.museHandoffApplied = false;
    saveProject();
  }

  function buildDemoDispatchForTranscript(mission, messages) {
    const userDirectives = messages
      .filter((m) => m.role === 'user' || m.personaId === 'user')
      .map((m) => m.content.trim())
      .filter(Boolean);
    const latestDirective = userDirectives[userDirectives.length - 1] || '';
    const topic = mission.trim() || latestDirective || '가을 신메뉴 말차 라떼 출시: 인스타·쓰레드 홍보 콘텐츠 제작, 인근 로스터리 원두 재고 전화 확인, 트렌드 키워드 리서치';
    const combinedContext = `${topic} ${userDirectives.join(' ')}`;

    const isNeedAntigravity = /개발|코드|웹앱|웹페이지|랜딩|사이트|배포|SaaS|앱|기능|UI|버그|수정|안티그래비티/i.test(combinedContext);
    const isNeedPickle = !/단순|글쓰기만|번역만|전화\s*제외|피클\s*빼/.test(combinedContext);
    const allImages = [
      ...(project.missionImages || []),
      ...messages.flatMap((m) => (Array.isArray(m.images) ? m.images : []))
    ];
    const imageNote = allImages.length
      ? `\n\n[첨부 이미지 분석 반영 (${allImages.length}장: ${allImages.map((im) => im.name || '이미지').join(', ')})]\n- 이미지 속 핵심 비주얼·구도·텍스트 요소를 프롬프트 맥락에 반영함`
      : '';
    const directiveNote = latestDirective ? `\n\n[총괄 반영 사항]\n- ${latestDirective}` : '';

    return normalizeDispatch({
      pickle: {
        needed: isNeedPickle,
        task_summary: isNeedPickle
          ? (latestDirective ? '총괄 지시 반영 · 거래처/현장 핵심 일정 1분 전화 확인' : '거래처·현장 핵심 일정 및 재고 1분 전화 확인')
          : '이번 미션에서는 외부 전화 확인 불필요',
        prompt: isNeedPickle
          ? `[전화 대본 — 목표: ${topic}]\n안녕하세요, 담당자님. 이번 주 진행 예정인 건 관련해서 3가지만 빠르게 확인차 연락드렸습니다.\n1) 이번 주 금요일까지 확보 가능한 수량(또는 예약 가능 시간대)이 어떻게 될까요?\n2) 긴급 추가 요청 시 마감 시간과 단가 변동이 있는지 궁금합니다.\n3) 최종 확정 회신은 오늘 오후 몇 시까지 드리면 될까요?\n\n[확인 후 기록 항목]\n- 담당자 성함 / 확정 수량·일정 / 특이사항${directiveNote}${imageNote}`
          : ''
      },
      claude: {
        needed: true,
        task_summary: latestDirective
          ? '총괄 피드백 반영 · SNS 원고 톤앤매너 최종 교정 (1회성)'
          : 'SNS 발행 원고 톤앤매너 다듬기 및 첫 문장 후킹 강화 (1회성)',
        prompt: `아래 SNS 초안을 담백하고 세련된 브랜드 톤으로 다듬어줘. 불필요한 설명 없이 [인스타 캡션]과 [쓰레드 타래] 최종본만 바로 출력해.\n\n[조건]\n- 과장된 감탄사("대박", "강추") 제거, 첫 2줄에서 시선 끌기\n- 인스타그램: 가독성 좋은 줄바꿈 + 관련 해시태그 6개\n- 쓰레드: 대화체 3연속 타래 (각 180자 이내)${latestDirective ? `\n- 총괄 추가 요청: ${latestDirective}` : ''}${allImages.length ? `\n- 첨부 이미지(${allImages.length}장)의 시각적 분위기·포인트를 문장에 자연스럽게 녹이기` : ''}\n\n[미션 및 초안]\n주제: ${topic}\n초안: 이번 주 새롭게 준비한 소식을 공개합니다. 오래 테스트하며 디테일을 다듬었고 한정 수량으로 먼저 선보입니다. 주말 방문 전 일정 참고해 주세요.`
      },
      muse: {
        needed: true,
        task_type: 'sns_publish',
        platforms: ['instagram', 'threads'],
        prompt: `[인스타그램 캡션]\n기다리던 이번 주 새 소식, 드디어 꺼내놓습니다.\n\n수차례 테스트 끝에 가장 균형 잡힌 조합으로 완성했어요.\n이번 주말부터 한정 수량으로 먼저 만나보실 수 있습니다.\n\n• 주제: ${topic}${latestDirective ? `\n• 핵심 반영: ${latestDirective}` : ''}\n• 안내: 프로필 링크에서 상세 일정 확인\n\n#신메뉴 #주말추천 #브랜드기록 #한정수량 #오픈소식 #로컬트렌드\n\n---\n\n[쓰레드 3연속 타래]\n1/3 이번 주 내내 이것만 붙잡고 테스트했습니다. "${topic}" 준비하면서 가장 고민했던 한 가지를 공유해볼게요.\n\n2/3 화려한 설명보다 딱 첫 경험이 기억에 남게 만들고 싶었어요.${latestDirective ? ` 특히 "${latestDirective}" 포인트를 최우선으로 반영했습니다.` : ' 불필요한 요소는 덜어내고 핵심 디테일에 집중했습니다.'}\n\n3/3 이번 주말 첫 공개합니다. 혹시 가장 기대되는 포인트나 궁금한 점이 있다면 답글로 남겨주세요!`,
        media_guide: allImages.length
          ? `• 첨부된 원본 이미지 ${allImages.length}장(${allImages.map((im) => im.name || '이미지').join(', ')})을 4:5 비율로 크롭해 첫 장 메인 컷으로 직접 업로드하세요.\n• 텍스트 오버레이는 최소화하고, 필요 시 2~3번 슬라이드에 핵심 일정 타이포 카드를 덧붙여 구성하세요.`
          : '• 인스타 메인(4:5 세로): 자연광이 들어오는 창가에서 피사체 질감이 살아나는 클로즈업 1컷 (텍스트 오버레이 없음)\n• 인스타 2~3번 슬라이드: 준비 과정 디테일 컷 + 핵심 일정 미니멀 타이포 카드\n• 쓰레드 첨부: 현장감이 느껴지는 3~5초 무보정 숏클립 또는 비하인드 스냅 1장'
      },
      gpt: {
        needed: true,
        task_summary: latestDirective
          ? '총괄 의견 기반 최신 트렌드·벤치마크 웹 검색'
          : '최신 트렌드 키워드·경쟁 사례 5개 웹 검색 요약',
        prompt: `다음 주제와 관련해 최근 3개월 한국 시장(인스타그램·쓰레드 중심)에서 반응이 좋은 트렌드 키워드 8개와 참고할 만한 유사 캠페인 사례 3가지를 웹 검색으로 찾아 표로 정리해줘.\n\n주제: ${topic}${directiveNote}${imageNote}\n출력 형식: 1) 추천 키워드/해시태그 8개 (이유 한 줄씩) 2) 벤치마크 사례 3개 (후킹 문구 특징 중심)`
      },
      antigravity: {
        needed: isNeedAntigravity,
        task_summary: isNeedAntigravity
          ? (latestDirective ? '총괄 지시 반영 · 웹앱/랜딩페이지 수정 및 배포' : '웹앱/랜딩페이지 핵심 UI 수정, 반응형 검수 및 배포')
          : '개발·코딩·웹페이지 제작이 필요 없는 업무',
        prompt: isNeedAntigravity
          ? `[안티그래비티 개발 지시서 — 목표: ${topic}]\n1. 작업 범위:\n   - 메인 히어로 섹션에 런칭 핵심 메시지와 CTA 버튼(대기자 등록 / 체험하기) 반영\n   - 가격·주요 기능 비교 섹션의 모바일(390px) 반응형 레이아웃 점검 및 수정\n   - Open Graph(OG) 메타 태그 및 공유 미리보기 타이틀 최신화${directiveNote}${imageNote}\n2. 검증 기준:\n   - 데스크톱/모바일 뷰포트에서 콘솔 에러 0건 및 가로 스크롤 없음 확인\n3. 산출물:\n   - 변경 사항 요약 및 배포 URL 회신`
          : ''
      }
    });
  }

  /* ------------------------------------------------------------------------
     Autonomous Meeting Flow (Real Gemini API)
     ------------------------------------------------------------------------ */
  async function runRealMeeting(mission, turns, signal) {
    const schedule = TURN_SCHEDULES[turns] || TURN_SCHEDULES[3];
    const totalSteps = schedule.length + 1; // +1 for JSON dispatch
    const sessionImages = collectSessionImages();

    for (let i = 0; i < schedule.length; i++) {
      const personaId = schedule[i];
      const persona = PERSONAS[personaId];
      const turnNumber = i + 1;
      const isSecondAppearance = schedule.slice(0, i).includes(personaId);

      setSpeakingState(personaId, isSecondAppearance ? persona.stageFollowup : persona.stageFirst);
      updateMeetingProgress(i, totalSteps, `${turnNumber}/${schedule.length}턴 · ${persona.name} 발언 중`);

      const userPrompt = buildTurnPrompt({
        mission,
        personaId,
        turnNumber,
        totalTurns: schedule.length,
        isSecondAppearance,
        history: project.messages
      });

      const reply = await callGemini({
        systemInstruction: persona.systemPrompt,
        userPrompt,
        images: sessionImages,
        temperature: personaId === 'lead' ? 0.55 : 0.75,
        signal
      });

      const msg = {
        turn: turnNumber,
        totalTurns: schedule.length,
        personaId,
        personaName: persona.name,
        personaRole: persona.role,
        content: reply,
        timestamp: new Date().toISOString()
      };

      project.messages.push(msg);
      saveProject();
      appendMessageToFeed(msg);
    }

    // Final Step: Team Lead JSON Dispatch
    setSpeakingState('lead', PERSONAS.lead.stageDispatch);
    updateMeetingProgress(schedule.length, totalSteps, '외부 전문가 지시서 JSON 생성 중');

    await dispatchExpertsWithGemini({ mission, signal });
    updateMeetingProgress(totalSteps, totalSteps, '회의 및 지시서 배분 완료');
  }

  function buildTurnPrompt({ mission, personaId, turnNumber, totalTurns, isSecondAppearance, history }) {
    const transcript = buildTranscriptText(history);

    if (personaId === 'planner' && !isSecondAppearance) {
      return [
        `[오늘의 미션]\n${mission}`,
        `\n현재 ${turnNumber}/${totalTurns}턴입니다.`,
        '기획자로서 이 미션의 핵심 목표, 타겟, 초기 실행 계획, 필요한 콘텐츠/외부 확인 포인트를 구체적으로 제안해 주세요.'
      ].join('\n');
    }

    if (personaId === 'reviewer' && !isSecondAppearance) {
      return [
        `[오늘의 미션]\n${mission}`,
        `\n[이전 회의 발언]\n${transcript}`,
        `\n현재 ${turnNumber}/${totalTurns}턴입니다.`,
        '검수자로서 위 기획안의 빈틈·현실적 제약·메시지 약점을 날카롭게 짚고, 실질적인 보완 방향을 제시해 주세요.'
      ].join('\n');
    }

    if (personaId === 'planner' && isSecondAppearance) {
      return [
        `[오늘의 미션]\n${mission}`,
        `\n[이전 회의 발언]\n${transcript}`,
        `\n현재 ${turnNumber}/${totalTurns}턴입니다.`,
        '기획자로서 직전 검수자의 지적을 직접 반영해 수정된 실행안과 구체적인 카피/콘텐츠 골격을 보완해 주세요.'
      ].join('\n');
    }

    if (personaId === 'reviewer' && isSecondAppearance) {
      return [
        `[오늘의 미션]\n${mission}`,
        `\n[이전 회의 발언]\n${transcript}`,
        `\n현재 ${turnNumber}/${totalTurns}턴입니다.`,
        '검수자로서 보완된 기획안을 재점검하고, 팀장이 최종 결정하기 전에 꼭 확정해야 할 마지막 체크포인트를 짚어주세요.'
      ].join('\n');
    }

    // Team Lead final turn
    return [
      `[오늘의 미션]\n${mission}`,
      `\n[이전 회의 발언]\n${transcript}`,
      `\n현재 마지막 ${turnNumber}/${totalTurns}턴입니다.`,
      '팀장으로서 앞선 기획자와 검수자의 논의를 종합해 최종 실행안을 확정하고, 외부 전문가 5곳(피클·클로드·뮤즈·GPT·안티그래비티) 중 어디에 어떤 역할을 배분할지 최종 결정해 주세요.'
    ].join('\n');
  }

  function buildFollowupPrompt({ mission, personaId, target, history }) {
    const transcript = buildTranscriptText(history);
    const isRound = target === 'all';

    const roleDirective = {
      planner: isRound
        ? '기획자로서 방금 "나 (총괄)" 사용자가 제시한 의견을 최우선 반영해 실행안/콘셉트를 어떻게 수정할지 150~260자 내외로 간결하게 답변하세요.'
        : '기획자로서 방금 "나 (총괄)" 사용자가 직접 질문하거나 지시한 내용에 대해 구체적이고 실행 가능한 답변을 200~350자 내외로 제시하세요.',
      reviewer: isRound
        ? '검수자로서 총괄 의견과 직전 기획자 답변을 보고 놓치기 쉬운 리스크나 바로 챙겨야 할 현실적 보완점을 150~260자 내외로 간결하게 짚어주세요.'
        : '검수자로서 방금 "나 (총괄)" 사용자의 발언에 대해 리스크·보완점·체크포인트를 날카롭고 건설적으로 200~350자 내외로 답변하세요.',
      lead: isRound
        ? '팀장으로서 총괄 의견과 기획자·검수자의 추가 논의를 종합해 변경된 최종 방향과 외부 전문가(피클·클로드·뮤즈·GPT·안티그래비티) 재배포 시 달라질 핵심 포인트를 180~280자 내외로 확정해 주세요.'
        : '팀장으로서 방금 "나 (총괄)" 사용자의 지시에 대해 최종 실행 판단과 외부 전문가 5곳 배분/조정 방안을 200~350자 내외로 명쾌하게 답변하세요.'
    };

    return [
      `[오늘의 미션]\n${mission || '(채팅 기반 자유 논의)'}`,
      `\n[지금까지의 전체 회의록 (총괄 발언 포함)]\n${transcript}`,
      `\n[추가 응답 요청]\n${roleDirective[personaId]}`
    ].join('\n');
  }

  function buildDemoFollowupReply({ personaId, userText, target }) {
    const snippet = userText.length > 60 ? `${userText.slice(0, 60)}…` : userText;
    const isRound = target === 'all';

    if (personaId === 'planner') {
      return isRound
        ? `총괄님 의견(**"${snippet}"**) 바로 반영하겠습니다.\n- 기존 초안의 우선순위를 총괄님 방향에 맞춰 재배치하고, 핵심 메시지와 실행 동선을 그 기준으로 다시 묶겠습니다.`
        : `총괄님께서 짚어주신 **"${snippet}"** 기준으로 기획안을 즉시 보완했습니다.\n- **핵심 변경**: 타겟에게 가장 먼저 보일 첫 문장과 핵심 CTA를 해당 지시 중심으로 재구성\n- **실행 제안**: 필요 시 우측 **[지시서 재배포]**를 눌러 외부 카드에도 바로 반영할 수 있게 정리했습니다.`;
    }

    if (personaId === 'reviewer') {
      return isRound
        ? `총괄님 방향과 기획자 수정안 확인했습니다. 바로 실행하기 전에 **2가지만 체크**하겠습니다.\n- 변경된 내용이 기존 홍보 문구·일정과 충돌하지 않는지 확인 필요\n- 추가 작업이 생겼다면 외부 전문가 배분 범위(특히 개발/확인 항목)를 재점검해야 합니다.`
        : `총괄님 의견(**"${snippet}"**) 기준으로 리스크와 보완점을 점검했습니다.\n- **주의 포인트**: 방향 전환 시 기존에 준비된 카피나 일정과 어긋나는 부분이 없는지 대조가 필요합니다.\n- **보완 제안**: 핵심 변경 사항을 1줄 조건으로 고정한 뒤 클로드·뮤즈·안티그래비티 지시서에 일괄 반영하는 것이 안전합니다.`;
    }

    return isRound
      ? `좋습니다. 총괄님 의견(**"${snippet}"**)과 두 분 논의를 반영해 **수정 방향을 확정**합니다.\n- 하단의 **[지시서 재배포]** 버튼을 누르시면 기존에 붙여넣으신 결과/메모는 그대로 유지한 채, 방금 논의된 내용을 반영해 외부 전문가 5곳 지시서만 최신화해 드리겠습니다.`
      : `총괄님 지시(**"${snippet}"**) 확인했습니다. 팀장 권한으로 즉시 실행 방향에 반영하겠습니다.\n- 관련 외부 전문가 카드의 지시서 업데이트가 필요하시면 하단 **[지시서 재배포]** 버튼을 눌러 주세요. 이미 입력하신 결과물·메모는 덮어쓰지 않고 안전하게 유지됩니다.`;
  }

  function buildDebateRoundPrompt({ mission, personaId, round, maxRounds, focus, history }) {
    const transcript = buildTranscriptText(history);
    const isFinalRound = round >= maxRounds;
    const focusBlock = focus
      ? `\n[직전 라운드 팀장이 지정한 핵심 쟁점]\n- ${focus}`
      : '';

    let roleDirective = '';

    if (personaId === 'planner') {
      if (round === 1) {
        roleDirective = [
          `[현재 단계: 자율 토론 ${round}/${maxRounds}라운드 · 기획자(Planner)]`,
          '- 방금 "나 (총괄)" 사용자가 제시한 의견(첨부 이미지가 있다면 이미지 내용 포함)을 최우선 반영해 **구체적인 실행안 또는 비교 가능한 옵션 1~2가지**를 바로 제시하세요.',
          '- 추상적인 원론, 의례적 인사말, 단순 요약은 금지하고 실제 적용할 구조·범위·우선순위를 명확히 적으세요.',
          '- 200~340자 내외로 간결하고 밀도 있게 작성하세요.'
        ].join('\n');
      } else {
        roleDirective = [
          `[현재 단계: 자율 토론 ${round}/${maxRounds}라운드 · 기획자(Planner)]`,
          '- 직전 라운드에서 **검수자가 지적한 항목**과 **팀장이 지정한 핵심 쟁점**에 대해 항목별로 직접 답변하세요.',
          '- 반드시 **(1) 수용·보완할 부분**과 **(2) 반박하거나 현실적으로 절충할 대안**을 구분해 명확히 제시하세요.',
          '- 직전 발언을 단순 반복하거나 근거 없이 무조건 동의하지 마세요.',
          '- 220~360자 내외로 간결하고 날카롭게 작성하세요.'
        ].join('\n');
      }
    } else if (personaId === 'reviewer') {
      if (round === 1) {
        roleDirective = [
          `[현재 단계: 자율 토론 ${round}/${maxRounds}라운드 · 검수자(Reviewer)]`,
          '- 방금 기획자가 제시한 실행안의 **현실적 허점·리스크·빠진 조건 중 가장 치명적인 1~2가지만** 날카롭게 지적하세요.',
          '- 빈말 칭찬("좋은 아이디어입니다" 등)을 금지하고, 바로 검증·수정해야 할 구체적 문제와 최소 보완 기준을 짚으세요.',
          '- 180~300자 내외로 간결하게 작성하세요.'
        ].join('\n');
      } else {
        roleDirective = [
          `[현재 단계: 자율 토론 ${round}/${maxRounds}라운드 · 검수자(Reviewer)]`,
          '- 기획자의 방금 수정안/절충안으로 **직전 라운드에서 지적한 허점이 실제로 해소됐는지 명확히 판정**하세요.',
          '- 해결된 항목은 짧게 인정하되, 아직 미해결된 핵심 쟁점이나 수정안으로 인해 새로 생긴 부작용이 있다면 구체적으로 짚어주세요.',
          '- 단순 반복 지적이나 억지 반박은 금지하고, 실질적 실행 가능성 기준으로 180~300자 내외로 답변하세요.'
        ].join('\n');
      }
    } else {
      // Team Lead: Moderator & Consensus Judge
      const concludeFormat = [
        '합의 결론을 내릴 때는 반드시 아래 4개 소제목 구조로 깔끔하게 정리하세요:',
        '### 핵심 방향',
        '- (1~2줄 요약)',
        '### 확정 사항',
        '- (구체적으로 합의된 실행 조건 2~3개)',
        '### 보류·주의 사항',
        '- (리스크 관리 또는 추후 확인 항목 1~2개)',
        '### 바로 실행할 다음 액션',
        '- (지금 즉시 실행하거나 외부 전문가 5곳에 재배포할 핵심 포인트 2~3개)'
      ].join('\n');

      if (isFinalRound) {
        roleDirective = [
          `[현재 단계: 자율 토론 마지막 ${round}/${maxRounds}라운드 · 팀장(Team Lead) — 최종 합의 결론]`,
          '- 이번 라운드가 마지막 라운드입니다. 지금까지의 기획자·검수자 티키타카와 총괄 의견을 종합해 최종 합의 결론을 확정하세요.',
          concludeFormat,
          '',
          '[필수 제어 태그 규칙]',
          '- 답변 본문이 모두 끝난 맨 마지막 줄에만 정확히 아래 태그 1줄을 출력하세요 (태그 외 설명 금지):',
          '[[STATUS:CONCLUDE]]'
        ].join('\n');
      } else {
        roleDirective = [
          `[현재 단계: 자율 토론 ${round}/${maxRounds}라운드 · 팀장(Team Lead) — 판정 및 사회자]`,
          '- 지금까지의 논의를 정리하고, 아직 좁혀야 할 **실질적 미해결 쟁점**이 남았는지 아니면 이미 실행 가능한 **합의에 도달**했는지 판정하세요.',
          '- **계속 토론이 필요한 경우**: 현재까지 정리된 합의점과 남은 핵심 충돌 지점 1가지를 짧게 정리한 뒤, 맨 마지막 2줄에만 아래 제어 태그를 출력하세요:',
          '[[STATUS:CONTINUE]]',
          '[[NEXT_FOCUS: 다음 라운드에서 기획자와 검수자가 좁혀야 할 핵심 쟁점 1줄]]',
          '',
          '- **합의에 도달한 경우**: 아래 4개 소제목 구조로 최종 합의 결론을 정리한 뒤, 맨 마지막 1줄에만 `[[STATUS:CONCLUDE]]`를 출력하세요.',
          concludeFormat
        ].join('\n');
      }
    }

    return [
      `[오늘의 미션]\n${mission || '(채팅 기반 자유 논의)'}`,
      `\n[지금까지의 전체 회의록 (총괄 발언 및 직전 라운드 포함)]\n${transcript}`,
      focusBlock,
      `\n${roleDirective}`
    ].filter(Boolean).join('\n');
  }

  function buildDemoDebateReply({ personaId, userText, round, maxRounds, focus }) {
    const snippet = userText.length > 52 ? `${userText.slice(0, 52)}…` : userText;
    const isFinalRound = round >= maxRounds;

    if (personaId === 'planner') {
      if (round === 1) {
        return [
          `총괄님 의견(**"${snippet}"**)을 기준으로 2가지 실행 옵션을 구체화했습니다.`,
          '- **옵션 A (집중 실행)**: 핵심 타겟 1곳에 메시지와 예산을 집중하고, 오늘 안에 1차 결과물·배포까지 완료',
          '- **옵션 B (단계 검증)**: 소규모 사전 테스트(24시간) 후 반응 데이터를 보고 본 확산 진행',
          '- 우선 **옵션 A**를 기본안으로 잡고, 외부 전문가(클로드·뮤즈·안티그래비티) 작업을 병렬 배치하는 구성을 제안합니다.'
        ].join('\n');
      }
      return [
        `직전 라운드 검수자 지적과 핵심 쟁점(**${focus || '범위·리스크 조정'}**)에 항목별로 답하겠습니다.`,
        '- **수용할 부분**: 사전 확인 없이 바로 전면 발행하면 수정 비용이 커진다는 지적은 수용합니다. 필수 팩트 체크(일정·수량·링크)를 선행 게이트로 넣겠습니다.',
        '- **절충 대안**: 전면 지연 대신 **핵심 1종만 선공개(MVP) + 2차 확산 분리** 방식으로 속도 손실 없이 리스크를 차단하겠습니다.'
      ].join('\n');
    }

    if (personaId === 'reviewer') {
      if (round === 1) {
        return [
          '옵션 A는 속도가 빠르지만, 바로 실행하기 전에 **2가지 허점**이 명확합니다.',
          '1. **검증 없는 동시 착수 리스크**: 핵심 조건(일정·비용·연동 링크)이 확정되지 않은 상태에서 콘텐츠와 개발을 동시에 돌리면 재작업이 발생합니다.',
          '2. **범위 과다**: 하루 일정 안에 모든 채널과 개발 항목을 한 번에 묶으면 품질이 떨어집니다. 우선순위 컷오프 기준이 필요합니다.'
        ].join('\n');
      }
      return [
        '기획자의 수정안을 검토했습니다.',
        '- **해소 판정**: 필수 팩트 체크 선행 게이트와 **핵심 1종 선공개(MVP)** 절충안으로 재작업 리스크와 범위 과다 문제는 실질적으로 해소되었습니다.',
        round < maxRounds && maxRounds >= 4 && round === 2
          ? '- **남은 쟁점 1가지**: 선공개 직후 성과를 판단할 구체적 기준(전환/클릭 또는 확인 체크리스트)을 1줄로 못 박아야 다음 액션이 흔들리지 않습니다.'
          : '- **추가 부작용 없음**: 지금 범위라면 오늘 안에 품질 저하 없이 실행 가능하다고 판정합니다.'
      ].join('\n');
    }

    // Team Lead (Demo)
    const shouldContinue = !isFinalRound && (round === 1 || (maxRounds >= 4 && round === 2));
    if (shouldContinue) {
      const nextFocus =
        round === 1
          ? '속도(당일 실행)와 리스크(사전 검증·범위 축소) 사이의 현실적 절충안 확정'
          : '선공개(MVP) 직후 2차 확산 여부를 판단할 1줄 성공 기준 합의';
      return [
        `${round}라운드 논의를 정리합니다. 방향성은 맞지만, 아직 **${nextFocus}** 부분에서 양측 의견 차이를 좁혀야 합니다.`,
        '다음 라운드에서 기획자는 수용/절충안을, 검수자는 해소 여부를 명확히 판정해 주세요.',
        '[[STATUS:CONTINUE]]',
        `[[NEXT_FOCUS: ${nextFocus}]]`
      ].join('\n');
    }

    return [
      '### 핵심 방향',
      `- 총괄님 의견("${snippet}")을 중심으로 **선행 검증 → 핵심 1종 선공개(MVP) → 2차 확산** 단계 실행으로 최종 합의했습니다.`,
      '### 확정 사항',
      '- 선행 팩트 체크(일정·조건·링크) 완료 후 콘텐츠·개발 산출물 동시 확정',
      '- 1차 범위는 전환 효과가 가장 높은 핵심 채널/기능 1종에 집중',
      '### 보류·주의 사항',
      '- 부가 채널 확장과 추가 기능은 1차 반응 확인 후 2차 라운드로 이관',
      '### 바로 실행할 다음 액션',
      '- 아래 **[이 결론으로 지시서 재배포]** 버튼을 눌러 외부 전문가 5곳 지시서에 합의안을 반영하세요 (기존 입력 결과·메모 유지).',
      '[[STATUS:CONCLUDE]]'
    ].join('\n');
  }

  /* ------------------------------------------------------------------------
     Demo Simulation Flow (Allows instant testing without API key)
     ------------------------------------------------------------------------ */
  async function runDemoMeeting(mission, turns, signal) {
    const schedule = TURN_SCHEDULES[turns] || TURN_SCHEDULES[3];
    const totalSteps = schedule.length + 1;
    const topic = mission.trim() || '가을 신메뉴 말차 라떼 출시: 인스타·쓰레드 홍보 콘텐츠 제작, 인근 로스터리 원두 재고 전화 확인, 트렌드 키워드 리서치';
    const isNeedAntigravity = /개발|코드|웹앱|웹페이지|랜딩|사이트|배포|SaaS|앱|기능|UI|버그|수정/i.test(topic);
    const isNeedPickle = !/단순|글쓰기만|번역만/.test(topic);

    const demoReplies = {
      planner_1: [
        `**목표 해석**: "${topic}"을(를) 오늘 안에 실행 가능한 단위로 쪼개어 홍보·검증·운영 준비를 동시에 끝내는 것이 핵심입니다.`,
        '- **핵심 콘셉트**: 첫 문장에서 시선을 잡는 감각적인 후킹 + 실제 방문/구매로 이어지는 명확한 CTA(일정·혜택) 결합',
        '- **채널 전략**: 인스타그램은 비주얼 중심 4:5 피드 캡션으로, 쓰레드는 제작 비하인드 3연속 타래로 톤을 분리',
        isNeedAntigravity
          ? '- **개발/웹 실행**: 홍보 링크가 연결될 웹앱·랜딩페이지 핵심 섹션 수정과 배포를 병행해 전환 동선을 끊기지 않게 설계'
          : '- **선행 실행**: 현장/거래처 재고나 일정 확인을 먼저 마친 뒤 최종 공지 문구를 확정하는 흐름 제안'
      ].join('\n'),
      reviewer_1: [
        '초안 방향은 깔끔하지만, 바로 발행하기 전에 **3가지 허점**을 보완해야 합니다.',
        '- **팩트 누락 위험**: 재고·납품 일정이나 운영 시간 같은 변수가 확정되기 전에 홍보 문구를 쓰면 수정 비용이 커집니다. 외부 확인(전화/조회) 체크리스트부터 뽑아야 합니다.',
        '- **표현의 평범함**: "신메뉴 출시", "많은 관심 부탁드립니다" 같은 상투적 표현은 피드에서 바로 스크롤됩니다. 클로드에 1회성으로 톤 교정을 맡겨 밀도를 높여야 합니다.',
        isNeedAntigravity
          ? '- **배포 검증 필수**: 웹페이지 수정 후 모바일 화면 깨짐이나 링크 오류가 있으면 유입이 그대로 이탈합니다. 안티그래비티에 반응형 검수와 배포 URL 확인까지 지시해야 합니다.'
          : '- **검색 근거 부족**: 최근 일주일 내 유행하는 해시태그·키워드 데이터를 웹 검색으로 확인해 반영해야 도달률이 올라갑니다.'
      ].join('\n'),
      planner_2: [
        '검수자 지적 전적으로 동의합니다. **선확인 → 카피 고도화 → 채널별 발행** 순서로 수정안을 정리했습니다.',
        '- 외부 확인 항목은 3가지 핵심 질문(가용 수량, 수령 가능 시간, 단가 변동)으로 압축해 통화 1분 안에 끝나게 설계',
        '- 인스타 캡션은 첫 2줄에 감각적 한 줄 + 핵심 정보 3줄 요약 구조로 변경하고, 쓰레드는 "준비하다가 겪은 디테일" 스토리텔링으로 전환'
      ].join('\n'),
      reviewer_2: [
        '수정안의 순서와 질문 압축이 훨씬 현실적입니다. 마지막으로 **미디어 가이드 디테일**만 못 박고 마무리합시다.',
        '- 인스타 첫 장은 자연광 클로즈업 4:5 세로 구도, 텍스트 오버레이 최소화',
        '- 클로드 검수 프롬프트는 무료 한도를 아끼기 위해 배경 설명을 모두 빼고 원고와 수정 기준 3가지만 1회성으로 던지도록 확정하죠.'
      ].join('\n'),
      lead: [
        '두 분 논의 잘 정리됐습니다. **최종 실행 방향을 확정**하고 외부 전문가 5곳에 업무를 배분합니다.',
        `- **피클(${isNeedPickle ? '배분' : '생략'})**: ${isNeedPickle ? '거래처/현장 확인용 1분 통화 대본 전달 → 재고·일정 팩트 확보' : '이번 미션에서는 별도 전화 확인 불필요'}`,
        '- **GPT(배분)**: 최신 트렌드 키워드 및 경쟁 사례 빠른 웹 검색',
        '- **클로드(배분)**: 무료 한도 절약형 1회성 카피 교정 프롬프트로 문장 퀄리티 마감',
        '- **뮤즈(배분)**: 인스타 캡션 + 쓰레드 3연속 타래 + 촬영 미디어 가이드 세팅 (클로드 교정본 나오면 버튼 한 번으로 본문 교체 후 발행)',
        `- **안티그래비티(${isNeedAntigravity ? '배분' : '생략'})**: ${isNeedAntigravity ? '웹앱/랜딩페이지 코드 수정, 반응형 점검 및 실배포 전담' : '개발·코딩·웹페이지 제작이 필요 없는 업무로 이번 배분 제외'}`,
        '\n지금 바로 우측 브릿지 카드에 맞춤형 지시서를 세팅합니다.'
      ].join('\n')
    };

    for (let i = 0; i < schedule.length; i++) {
      const personaId = schedule[i];
      const persona = PERSONAS[personaId];
      const turnNumber = i + 1;
      const isSecond = schedule.slice(0, i).includes(personaId);

      setSpeakingState(personaId, isSecond ? persona.stageFollowup : persona.stageFirst);
      updateMeetingProgress(i, totalSteps, `${turnNumber}/${schedule.length}턴 · ${persona.name} 발언 중 (데모)`);

      await sleep(750, signal);

      const key = personaId === 'lead' ? 'lead' : `${personaId}_${isSecond ? 2 : 1}`;
      const msg = {
        turn: turnNumber,
        totalTurns: schedule.length,
        personaId,
        personaName: persona.name,
        personaRole: persona.role,
        content: demoReplies[key],
        timestamp: new Date().toISOString()
      };

      project.messages.push(msg);
      saveProject();
      appendMessageToFeed(msg);
    }

    setSpeakingState('lead', PERSONAS.lead.stageDispatch);
    updateMeetingProgress(schedule.length, totalSteps, '외부 전문가 지시서 JSON 배분 중 (데모)');
    await sleep(650, signal);

    project.dispatch = buildDemoDispatchForTranscript(topic, project.messages);
    project.dispatched = true;
    project.isDemoSession = true;
    project.museHandoffApplied = false;
    saveProject();

    updateMeetingProgress(totalSteps, totalSteps, '데모 회의 및 지시서 배분 완료');
  }

  /* ------------------------------------------------------------------------
     Meeting Controller & Interactive Director Chat
     ------------------------------------------------------------------------ */
  async function startMeeting({ demo = false } = {}) {
    if (isRunningMeeting) return;

    let mission = el.missionInput.value.trim();
    const attachedMissionImages = [...pendingMissionImages];

    if (!mission && attachedMissionImages.length > 0) {
      mission = `첨부한 이미지(${attachedMissionImages.length}장)를 분석하고 실행 계획을 세워주세요`;
      el.missionInput.value = mission;
    }

    if (!mission) {
      if (demo) {
        mission = '가을 신메뉴 말차 라떼 출시: 인스타·쓰레드 홍보 콘텐츠 제작, 인근 로스터리 원두 재고 전화 확인, 트렌드 키워드 리서치';
        el.missionInput.value = mission;
      } else {
        showToast('먼저 상단 목표 입력창에 오늘 처리할 업무나 주제를 입력하거나 이미지를 첨부해 주세요.', 'warning');
        el.missionInput.focus();
        return;
      }
    }

    if (!demo && !settings.apiKey.trim()) {
      showToast('Gemini API 키가 필요합니다. API 설정 모달을 열었습니다.', 'warning');
      openModal('api-modal');
      return;
    }

    const turns = Number(el.turnsSelect.value) || 3;
    const reuseCurrentId = !hasStartedWork(project);

    // Archive existing work ONLY if current project already has meeting/dispatch/results/report progress
    if (!reuseCurrentId) {
      archiveCurrentBeforeReplace({ markAsReset: false });
    }

    // Move staged mission images in while preserving projectId for fresh/draft workspaces
    const baseProject = createEmptyProject();
    pendingMissionImages = [];
    pendingChatImages = [];
    storageQuotaWarned = false;
    project = {
      ...baseProject,
      id: reuseCurrentId && project.id ? project.id : baseProject.id,
      createdAt: reuseCurrentId && project.createdAt ? project.createdAt : baseProject.createdAt,
      mission,
      missionImages: attachedMissionImages,
      turns,
      isDemoSession: demo
    };
    saveProject();

    renderAll();

    isRunningMeeting = true;
    meetingAbortController = new AbortController();
    updateRunningControls(true);
    el.meetingProgressWrap.classList.remove('hidden');

    let wasAborted = false;
    try {
      if (demo) {
        await runDemoMeeting(mission, turns, meetingAbortController.signal);
      } else {
        await runRealMeeting(mission, turns, meetingAbortController.signal);
      }

      clearSpeakingState();
      renderBridgeCards({ applyAutoCollapse: true });
      appendDispatchNoticeToFeed();
      updateMeetingStatusBadge(demo ? '데모 완료' : '회의 완료', 'pill--done');
      showToast('자율 회의가 끝나고 외부 전문가 지시서가 자동 배분되었습니다.', 'success');
    } catch (err) {
      clearSpeakingState();
      if (err.name === 'AbortError') {
        wasAborted = true;
        updateMeetingStatusBadge('중단됨 · 입력 가능', 'pill--neutral');
        showToast('회의를 중단했습니다. 지금까지의 기록을 바탕으로 바로 의견을 입력할 수 있습니다.', 'info', 4200);
      } else {
        updateMeetingStatusBadge('오류 발생', 'pill--neutral');
        showToast(err.message || '회의 진행 중 오류가 발생했습니다.', 'error', 5500);
      }
    } finally {
      isRunningMeeting = false;
      meetingAbortController = null;
      updateRunningControls(false);
      if (wasAborted) {
        el.chatInput.focus();
      }
    }
  }

  async function handleUserChatSubmit() {
    if (isRunningMeeting) return;

    const text = el.chatInput.value.trim();
    const attachedImages = [...pendingChatImages];
    if (!text && !attachedImages.length) {
      el.chatInput.focus();
      return;
    }

    const useDemo = !settings.apiKey.trim() && project.isDemoSession;
    if (!useDemo && !settings.apiKey.trim()) {
      showToast('AI 응답을 받으려면 [API 설정]에 Gemini API 키를 입력하거나, 먼저 [데모 체험]을 실행해 주세요.', 'warning', 4500);
      openModal('api-modal');
      return;
    }

    const target = selectedChatTarget;
    if (!project.mission.trim() && el.missionInput.value.trim()) {
      project.mission = el.missionInput.value.trim();
    }

    const displayContent = text || `[이미지 ${attachedImages.length}장 첨부]`;

    // Immediately persist & render user message (with compressed images)
    const userMsg = {
      role: 'user',
      personaId: 'user',
      personaName: '나 (총괄)',
      personaRole: '총괄',
      target,
      content: displayContent,
      images: attachedImages,
      timestamp: new Date().toISOString()
    };

    pendingChatImages = [];
    renderStagedPreviews('chat');

    project.messages.push(userMsg);
    saveProject();
    appendMessageToFeed(userMsg);

    el.chatInput.value = '';
    autoResizeChatInput();

    const sessionImages = collectSessionImages();
    const isDebateAll = target === 'all';
    const maxRounds = isDebateAll
      ? ([1, 2, 4].includes(Number(el.debateDepthSelect?.value || selectedDebateDepth))
          ? Number(el.debateDepthSelect?.value || selectedDebateDepth)
          : 2)
      : 1;

    isRunningMeeting = true;
    meetingAbortController = new AbortController();
    updateRunningControls(true);
    el.meetingProgressWrap.classList.remove('hidden');

    let wasAborted = false;
    try {
      if (!isDebateAll) {
        // Single-persona targeted reply (@기획자 / @검수자 / @팀장) — unchanged 1-call flow
        const personaId = target;
        const persona = PERSONAS[personaId];

        setSpeakingState(personaId, '총괄 의견에 대해 답변 작성 중…');
        updateMeetingProgress(0, 1, `${persona.name} 응답 중 (1/1)`);

        let rawReply;
        if (useDemo) {
          await sleep(600, meetingAbortController.signal);
          const demoPromptContext = attachedImages.length
            ? `${displayContent} (첨부 이미지 ${attachedImages.length}장 분석 포함)`
            : displayContent;
          rawReply = buildDemoFollowupReply({ personaId, userText: demoPromptContext, target });
        } else {
          rawReply = await callGemini({
            systemInstruction: persona.systemPrompt,
            userPrompt: buildFollowupPrompt({
              mission: project.mission,
              personaId,
              target,
              history: project.messages
            }),
            images: sessionImages,
            temperature: personaId === 'lead' ? 0.55 : 0.72,
            signal: meetingAbortController.signal
          });
        }

        const aiMsg = {
          isFollowup: true,
          personaId,
          personaName: persona.name,
          personaRole: persona.role,
          content: stripDebateControlTags(rawReply),
          timestamp: new Date().toISOString()
        };

        project.messages.push(aiMsg);
        saveProject();
        appendMessageToFeed(aiMsg);

        clearSpeakingState();
        updateMeetingProgress(1, 1, '응답 완료');
        updateMeetingStatusBadge(`${persona.name} 응답 완료`, 'pill--done');
      } else {
        // Multi-round autonomous debate (Planner -> Reviewer -> Team Lead until CONCLUDE or maxRounds)
        const roundSpeakers = ['planner', 'reviewer', 'lead'];
        const totalMaxSteps = maxRounds * roundSpeakers.length;
        let currentFocus = '';
        let completedRounds = 0;
        let concluded = false;
        let apiCallCount = 0;

        for (let round = 1; round <= maxRounds; round++) {
          let roundDecision = null;

          for (let sIdx = 0; sIdx < roundSpeakers.length; sIdx++) {
            const personaId = roundSpeakers[sIdx];
            const persona = PERSONAS[personaId];
            const stepNum = (round - 1) * roundSpeakers.length + sIdx;

            // Gentle 1000ms pacing between consecutive real API calls to prevent free-tier 429 bursts
            if (!useDemo && apiCallCount > 0) {
              await sleep(1000, meetingAbortController.signal);
            }

            const statusLabel = `토론 ${round}/${maxRounds}라운드 · ${persona.name} 발언 중...`;
            const stageHint =
              personaId === 'planner'
                ? round === 1
                  ? '실행안·옵션 구체화 중…'
                  : '지적 사항 수용·절충 대안 정리 중…'
                : personaId === 'reviewer'
                  ? round === 1
                    ? '현실적 허점·리스크 점검 중…'
                    : '수정안 해소 여부 판정 중…'
                  : round >= maxRounds
                    ? '최종 합의 결론 정리 중…'
                    : '쟁점 정리 및 합의 여부 판정 중…';

            setSpeakingState(personaId, `토론 ${round}/${maxRounds}라운드 · ${stageHint}`);
            updateMeetingProgress(stepNum, totalMaxSteps, statusLabel);

            let rawReply;
            if (useDemo) {
              await sleep(550, meetingAbortController.signal);
              const demoPromptContext = attachedImages.length
                ? `${displayContent} (첨부 이미지 ${attachedImages.length}장 분석 포함)`
                : displayContent;
              rawReply = buildDemoDebateReply({
                personaId,
                userText: demoPromptContext,
                round,
                maxRounds,
                focus: currentFocus
              });
            } else {
              rawReply = await callGemini({
                systemInstruction: persona.systemPrompt,
                userPrompt: buildDebateRoundPrompt({
                  mission: project.mission,
                  personaId,
                  round,
                  maxRounds,
                  focus: currentFocus,
                  history: project.messages
                }),
                images: sessionImages,
                temperature: personaId === 'lead' ? 0.5 : 0.72,
                signal: meetingAbortController.signal
              });
            }

            apiCallCount++;

            let cleanContent;
            let isConclusion = false;

            if (personaId === 'lead') {
              roundDecision = parseLeadDebateControl(rawReply, { round, maxRounds });
              cleanContent = roundDecision.cleanText;
              isConclusion = roundDecision.status === 'CONCLUDE';
            } else {
              cleanContent = stripDebateControlTags(rawReply);
            }

            const aiMsg = {
              isFollowup: true,
              personaId,
              personaName: persona.name,
              personaRole: persona.role,
              content: cleanContent,
              debateRound: round,
              debateMaxRounds: maxRounds,
              timestamp: new Date().toISOString()
            };

            if (personaId === 'planner' && round >= 2 && currentFocus) {
              aiMsg.debateFocus = currentFocus;
            }
            if (isConclusion) {
              aiMsg.isConclusion = true;
            }

            project.messages.push(aiMsg);
            // Existing projectId Upsert + hasMeaningfulContent guard (never adds duplicate history item)
            saveProject();
            appendMessageToFeed(aiMsg);
          }

          completedRounds = round;
          if (!roundDecision || roundDecision.status === 'CONCLUDE' || round >= maxRounds) {
            concluded = true;
            break;
          }
          currentFocus = roundDecision.nextFocus;
        }

        clearSpeakingState();
        updateMeetingProgress(totalMaxSteps, totalMaxSteps, `합의 완료 (${completedRounds}R)`);
        updateMeetingStatusBadge(
          concluded ? `합의 결론 (${completedRounds}R)` : `토론 완료 (${completedRounds}R)`,
          'pill--done'
        );
      }
    } catch (err) {
      clearSpeakingState();
      if (err.name === 'AbortError') {
        wasAborted = true;
        updateMeetingStatusBadge('중단됨 · 입력 가능', 'pill--neutral');
        showToast('토론을 중단했습니다. 지금까지의 대화는 안전하게 유지되며 이어서 입력하거나 지시서를 재배포할 수 있습니다.', 'info', 4200);
      } else {
        updateMeetingStatusBadge('오류 발생', 'pill--neutral');
        showToast(err.message || 'AI 응답 생성 중 오류가 발생했습니다.', 'error', 5500);
      }
    } finally {
      isRunningMeeting = false;
      meetingAbortController = null;
      updateRunningControls(false);
      el.chatInput.focus();
      if (!wasAborted) {
        updateComposerControls();
      }
    }
  }

  async function redispatchExternalExperts() {
    if (isRunningMeeting) return;
    if (!project.messages.length) {
      showToast('재배포할 회의 기록이 없습니다. 먼저 회의를 진행하거나 의견을 입력해 주세요.', 'warning');
      return;
    }

    const useDemo = !settings.apiKey.trim() && project.isDemoSession;
    if (!useDemo && !settings.apiKey.trim()) {
      showToast('지시서 재배포를 위해 [API 설정]에서 Gemini API 키를 입력해 주세요.', 'warning');
      openModal('api-modal');
      return;
    }

    isRunningMeeting = true;
    meetingAbortController = new AbortController();
    updateRunningControls(true);
    el.meetingProgressWrap.classList.remove('hidden');

    try {
      setSpeakingState('lead', '총괄 의견이 포함된 전체 회의를 바탕으로 5개 외부 지시서를 재배포 중…');
      updateMeetingProgress(1, 2, '외부 전문가 지시서 재배포 중');

      if (useDemo) {
        await sleep(650, meetingAbortController.signal);
        // Update dispatch ONLY; keep project.results completely intact
        project.dispatch = buildDemoDispatchForTranscript(project.mission, project.messages);
        project.dispatched = true;
        project.museHandoffApplied = false;
        saveProject();
      } else {
        await dispatchExpertsWithGemini({
          mission: project.mission,
          signal: meetingAbortController.signal
        });
      }

      clearSpeakingState();
      updateMeetingProgress(2, 2, '지시서 재배포 완료');
      updateMeetingStatusBadge('재배포 완료', 'pill--done');
      renderBridgeCards({ applyAutoCollapse: true });
      appendDispatchNoticeToFeed({ isRedispatch: true });
      showToast('최신 회의 내용을 반영해 외부 전문가 지시서를 재배포했습니다. (기존 입력 결과·메모 유지됨)', 'success', 4500);
    } catch (err) {
      clearSpeakingState();
      if (err.name === 'AbortError') {
        updateMeetingStatusBadge('중단됨 · 입력 가능', 'pill--neutral');
        showToast('지시서 재배포를 중단했습니다.', 'info');
      } else {
        updateMeetingStatusBadge('오류 발생', 'pill--neutral');
        showToast(err.message || '지시서 재배포 중 오류가 발생했습니다.', 'error', 5500);
      }
    } finally {
      isRunningMeeting = false;
      meetingAbortController = null;
      updateRunningControls(false);
    }
  }

  function stopMeeting() {
    if (meetingAbortController) {
      meetingAbortController.abort();
    }
  }

  function updateComposerControls() {
    const hasMessages = project.messages.length > 0;
    if (el.redispatchBtn) el.redispatchBtn.disabled = isRunningMeeting || !hasMessages;
    if (el.chatInput) el.chatInput.disabled = isRunningMeeting;
    if (el.chatSendBtn) el.chatSendBtn.disabled = isRunningMeeting;
    if (el.chatAttachBtn) el.chatAttachBtn.disabled = isRunningMeeting;
    if (el.debateDepthWrap) {
      el.debateDepthWrap.classList.toggle('hidden', selectedChatTarget !== 'all');
    }
    if (el.debateDepthSelect) {
      el.debateDepthSelect.disabled = isRunningMeeting;
    }
    el.chatTargetChips.forEach((chip) => {
      chip.disabled = isRunningMeeting;
    });
    if (el.meetingMessages) {
      el.meetingMessages.querySelectorAll('.conclusion-redispatch-btn').forEach((btn) => {
        btn.disabled = isRunningMeeting || !hasMessages;
      });
    }
  }

  function updateRunningControls(running) {
    el.startMeetingBtn.classList.toggle('hidden', running);
    el.stopMeetingBtn.classList.toggle('hidden', !running);
    el.demoMeetingBtn.disabled = running;
    el.missionInput.disabled = running;
    if (el.missionAttachBtn) el.missionAttachBtn.disabled = running;
    if (el.historyBtn) el.historyBtn.disabled = running;
    el.turnsSelect.disabled = running;
    el.resetProjectBtn.disabled = running;
    el.synthesizeBtn.disabled = running;
    updateComposerControls();
  }

  function autoResizeChatInput() {
    el.chatInput.style.height = 'auto';
    el.chatInput.style.height = `${Math.min(el.chatInput.scrollHeight, 120)}px`;
  }

  /* ------------------------------------------------------------------------
     Final Synthesis (최종 취합하기)
     ------------------------------------------------------------------------ */
  async function runFinalSynthesis() {
    if (isRunningMeeting) return;

    const hasMeeting = project.messages.length > 0;
    const hasAnyResult = Object.values(project.results).some((v) => v.trim().length > 0);

    if (!hasMeeting && !hasAnyResult) {
      showToast('먼저 자율 회의를 실행하거나 외부 전문가 결과를 입력해 주세요.', 'warning');
      return;
    }

    const useDemoSynthesis = !settings.apiKey.trim() && project.isDemoSession;
    if (!useDemoSynthesis && !settings.apiKey.trim()) {
      showToast('최종 취합을 위해 Gemini API 키를 설정해 주세요.', 'warning');
      openModal('api-modal');
      return;
    }

    openModal('report-modal');
    el.reportLoading.classList.remove('hidden');
    el.reportRendered.classList.add('hidden');
    el.reportRaw.classList.add('hidden');
    el.copyReportBtn.disabled = true;
    el.downloadReportBtn.disabled = true;

    try {
      let markdownReport = '';

      if (useDemoSynthesis) {
        await sleep(800);
        markdownReport = buildDemoSynthesisReport();
      } else {
        const systemPrompt = [
          '당신은 AI 팀의 총괄 팀장입니다.',
          '내부 자율 회의록과 사용자가 외부 전문가 5곳(피클, 클로드, 뮤즈, GPT, 안티그래비티)에서 받아 붙여넣은 실제 실행 결과물을 모두 취합하여, 바로 보관·공유·실행할 수 있는 완성도 높은 마크다운 문서를 작성하세요.',
          '',
          '문서 구성 가이드:',
          '1. # 최종 실행 완성본 (미션 제목 반영)',
          '2. ## 1. 핵심 요약 (Executive Summary) — 최종 방향과 핵심 성과/결정사항',
          '3. ## 2. 최종 확정 원고 / 실행 산출물 — 클로드·뮤즈 결과, 안티그래비티 배포 URL/개발 산출물 및 회의 결정을 반영해 바로 활용할 수 있는 최종본',
          '4. ## 3. 외부 전문가 취합 결과 — 피클(전화/확인), 클로드(검수), 뮤즈(발행/URL), GPT(리서치), 안티그래비티(개발/배포 URL/작업 메모)별로 입력된 결과 정리 (미입력 항목은 "미진행/추후 확인 필요"로 정직하게 표기)',
          '5. ## 4. 다음 액션 체크리스트 — 남은 체크 항목을 `- [ ]` 체크박스로 정리',
          '',
          '규칙: 없는 사실을 지어내지 말고, 사용자가 붙여넣은 결과와 첨부 이미지 분석 내용을 최우선 근거로 반영하세요.'
        ].join('\n');

        const userPrompt = [
          `[프로젝트 미션]`,
          project.mission || '(미션 미기재)',
          '',
          `[1. 내부 자율 회의록]`,
          buildTranscriptText(project.messages),
          '',
          `[2. 외부 전문가 5곳 배분 지시서 & 실제 회신 결과]`,
          formatExternalInputsForSynthesis()
        ].join('\n');

        markdownReport = await callGemini({
          systemInstruction: systemPrompt,
          userPrompt,
          images: collectSessionImages(),
          temperature: 0.45
        });
      }

      project.finalReport = markdownReport;
      saveProject();
      displayReport(markdownReport);
      el.viewReportBtn.classList.remove('hidden');
      showToast('최종 완성본 보고서가 생성되었습니다.', 'success');
    } catch (err) {
      closeModal('report-modal');
      showToast(err.message || '최종 취합 중 오류가 발생했습니다.', 'error', 5000);
    } finally {
      el.reportLoading.classList.add('hidden');
      el.copyReportBtn.disabled = false;
      el.downloadReportBtn.disabled = false;
    }
  }

  function formatExternalInputsForSynthesis() {
    const sections = [
      {
        label: '피클 (외부 실행/전화/조회)',
        needed: project.dispatch.pickle.needed,
        prompt: project.dispatch.pickle.prompt,
        result: project.results.pickle
      },
      {
        label: '클로드 (문장 다듬기/최종 검수)',
        needed: project.dispatch.claude.needed,
        prompt: project.dispatch.claude.prompt,
        result: project.results.claude
      },
      {
        label: `뮤즈 (창작/SNS 발행 · 플랫폼: ${project.dispatch.muse.platforms.join(', ') || '일반'})`,
        needed: project.dispatch.muse.needed,
        prompt: project.dispatch.muse.prompt,
        media: project.dispatch.muse.media_guide,
        result: project.results.muse
      },
      {
        label: 'GPT (웹 검색/브레인스토밍)',
        needed: project.dispatch.gpt.needed,
        prompt: project.dispatch.gpt.prompt,
        result: project.results.gpt
      },
      {
        label: '안티그래비티 (개발/코드 작성/웹앱 수정 및 배포)',
        needed: project.dispatch.antigravity.needed,
        prompt: project.dispatch.antigravity.prompt,
        result: project.results.antigravity
      }
    ];

    return sections
      .map((s) => {
        const lines = [
          `### ${s.label} (${s.needed ? '배분됨' : '작업 없음'})`,
          `- 배분 지시서: ${s.prompt.trim() ? s.prompt.trim() : '(없음)'}`
        ];
        if (s.media) lines.push(`- 미디어 가이드: ${s.media.trim()}`);
        lines.push(`- 사용자 회신/실행 결과: ${s.result.trim() ? s.result.trim() : '(아직 미입력)'}`);
        return lines.join('\n');
      })
      .join('\n\n');
  }

  function buildDemoSynthesisReport() {
    const r = project.results;
    const finalCopy = r.claude.trim() || project.dispatch.muse.prompt.trim() || '(확정 원고 없음)';
    const antigravityNeeded = project.dispatch.antigravity.needed;
    const antigravityStatus = r.antigravity.trim()
      ? '완료'
      : (antigravityNeeded ? '미입력' : '작업 없음');
    const antigravityNote = r.antigravity.trim()
      ? r.antigravity.trim().replace(/\n/g, ' ')
      : (antigravityNeeded ? '배포 URL / 작업 결과 메모 미입력' : '개발·코드 작업 불필요');

    return [
      `# 최종 완성본 보고서 — ${project.mission || '프로젝트'}`,
      '',
      `> 생성 시각: ${new Date().toLocaleString('ko-KR')} · 데모 모드 종합본 (실제 API 키 입력 시 Gemini 팀장이 심층 취합합니다)`,
      '',
      '## 1. 핵심 요약 (Executive Summary)',
      `- **미션 목표**: ${project.mission}`,
      `- **내부 합의 방향**: 선행 팩트 확인(피클) → 트렌드 보강(GPT) → 1회성 문장 고도화(클로드) → 인스타·쓰레드 분리 발행(뮤즈)${antigravityNeeded ? ' → 웹앱/랜딩 수정 및 배포(안티그래비티)' : ''} 파이프라인 확정`,
      '',
      '## 2. 최종 확정 원고 / 발행본',
      '```text',
      finalCopy,
      '```',
      '',
      project.dispatch.muse.media_guide
        ? `### 첨부 미디어 가이드\n${project.dispatch.muse.media_guide}\n`
        : '',
      r.antigravity.trim()
        ? `### 개발 및 배포 산출물 (안티그래비티)\n${r.antigravity.trim()}\n`
        : '',
      '## 3. 외부 전문가별 취합 결과',
      '| 전문가 | 상태 | 취합된 실행 결과 / 메모 |',
      '| :--- | :--- | :--- |',
      `| **피클 (Pickle)** | ${r.pickle.trim() ? '완료' : '미입력'} | ${(r.pickle.trim() || '외부 확인 결과 미입력').replace(/\n/g, ' ')} |`,
      `| **클로드 (Claude)** | ${r.claude.trim() ? '완료' : '미입력'} | ${(r.claude.trim() ? '교정 원고 반영 완료' : '미입력')} |`,
      `| **뮤즈 (Muse)** | ${r.muse.trim() ? '완료' : '미입력'} | ${(r.muse.trim() || '발행 URL / 완료 메모 미입력').replace(/\n/g, ' ')} |`,
      `| **GPT** | ${r.gpt.trim() ? '완료' : '미입력'} | ${(r.gpt.trim() || '웹 리서치 결과 미입력').replace(/\n/g, ' ')} |`,
      `| **안티그래비티 (Antigravity)** | ${antigravityStatus} | ${antigravityNote} |`,
      '',
      '## 4. 다음 액션 체크리스트',
      `- [${r.pickle.trim() ? 'x' : ' '}] 피클 외부 확인 내용 최종 반영`,
      `- [${r.claude.trim() ? 'x' : ' '}] 클로드 교정 원고 뮤즈 반영 확인`,
      `- [${r.muse.trim() ? 'x' : ' '}] 인스타그램 · 쓰레드 예약 또는 즉시 발행 완료`,
      `- [${r.gpt.trim() ? 'x' : ' '}] GPT 트렌드 키워드/해시태그 최종 점검`,
      ...(antigravityNeeded || r.antigravity.trim()
        ? [`- [${r.antigravity.trim() ? 'x' : ' '}] 안티그래비티 개발 수정 및 배포 URL 최종 확인`]
        : [])
    ].join('\n');
  }

  function displayReport(markdown) {
    isRawReportMode = false;
    el.reportRendered.innerHTML = renderMarkdownSafe(markdown);
    el.reportRaw.value = markdown;
    el.reportRendered.classList.remove('hidden');
    el.reportRaw.classList.add('hidden');
    el.toggleReportRawBtn.querySelector('span').textContent = '원본 마크다운';
    el.reportModalMeta.textContent = `${project.mission ? `"${project.mission.slice(0, 48)}${project.mission.length > 48 ? '…' : ''}" · ` : ''}${formatTime()} 생성`;
  }

  /* ------------------------------------------------------------------------
     Rendering Functions
     ------------------------------------------------------------------------ */
  function renderAll() {
    renderHeaderStatus();
    updateHistoryCountBadge();
    updateStorageStatusBadge();
    el.missionInput.value = project.mission;
    el.turnsSelect.value = String(project.turns || 3);
    renderStagedPreviews('mission');
    renderStagedPreviews('chat');
    renderMeetingFeed();
    renderBridgeCards({ applyAutoCollapse: project.dispatched });
    el.viewReportBtn.classList.toggle('hidden', !project.finalReport);
    updateComposerControls();
    refreshIcons();
  }

  function renderHeaderStatus() {
    const hasKey = settings.apiKey.trim().length > 0;
    el.apiStatusDot.className = `status-dot ${hasKey ? 'status-dot--ready' : 'status-dot--idle'}`;
    el.activeModelLabel.textContent = settings.model || DEFAULT_MODEL;
  }

  function updateMeetingStatusBadge(text, variantClass) {
    el.meetingStatusBadge.textContent = text;
    el.meetingStatusBadge.className = `pill ${variantClass}`;
  }

  function updateMeetingProgress(done, total, statusText) {
    const pct = Math.min(100, Math.round((done / total) * 100));
    el.meetingProgressBar.style.width = `${pct}%`;
    updateMeetingStatusBadge(statusText, 'pill--running');
  }

  function setSpeakingState(personaId, stageText) {
    const persona = PERSONAS[personaId];
    el.personaChips.forEach((chip) => {
      chip.classList.toggle('is-speaking', chip.dataset.persona === personaId);
    });

    el.typingAvatar.className = `msg-avatar msg-avatar--${personaId}`;
    el.typingAvatar.innerHTML = `<i data-lucide="${persona.icon}"></i>`;
    el.typingSpeakerName.textContent = `${persona.name} (${persona.en})`;
    el.typingSpeakerStage.textContent = stageText;
    el.typingIndicator.classList.remove('hidden');
    refreshIcons();
    scrollMeetingFeedToBottom();
  }

  function clearSpeakingState() {
    el.personaChips.forEach((chip) => chip.classList.remove('is-speaking'));
    el.typingIndicator.classList.add('hidden');
  }

  function createMissionBannerElement() {
    const banner = document.createElement('div');
    banner.className = 'mission-banner';
    banner.innerHTML = `
      <div class="mission-banner__top">
        <span class="mission-banner__label">미션</span>
        <div class="mission-banner__text"></div>
      </div>
    `;
    banner.querySelector('.mission-banner__text').textContent = project.mission;
    const imgStrip = createImageStripElement(project.missionImages);
    if (imgStrip) {
      banner.appendChild(imgStrip);
    }
    return banner;
  }

  function renderMeetingFeed() {
    el.meetingMessages.innerHTML = '';

    if (!project.messages.length && !(project.missionImages && project.missionImages.length)) {
      el.meetingEmpty.classList.remove('hidden');
      el.meetingProgressWrap.classList.add('hidden');
      updateMeetingStatusBadge('대기 중', 'pill--neutral');
      return;
    }

    el.meetingEmpty.classList.add('hidden');

    if (project.mission || (project.missionImages && project.missionImages.length)) {
      el.meetingMessages.appendChild(createMissionBannerElement());
    }

    project.messages.forEach((msg) => appendMessageToFeed(msg, { skipScroll: true }));

    if (project.dispatched) {
      appendDispatchNoticeToFeed({ skipScroll: true });
      updateMeetingStatusBadge(project.isDemoSession ? '데모 완료' : '회의 완료', 'pill--done');
    } else if (project.messages.length) {
      updateMeetingStatusBadge('진행 기록', 'pill--neutral');
    }

    scrollMeetingFeedToBottom();
  }

  function appendMessageToFeed(msg, { skipScroll = false } = {}) {
    el.meetingEmpty.classList.add('hidden');

    // Ensure mission banner exists on first message
    if (!el.meetingMessages.querySelector('.mission-banner') && (project.mission || (project.missionImages && project.missionImages.length))) {
      el.meetingMessages.appendChild(createMissionBannerElement());
    }

    // UI-only round divider for multi-round autonomous debate (never persisted as a separate message)
    if (msg.personaId === 'planner' && Number(msg.debateRound) >= 2) {
      const divider = document.createElement('div');
      divider.className = 'debate-round-divider';
      divider.setAttribute('role', 'separator');

      const line = document.createElement('div');
      line.className = 'debate-round-divider__line';
      line.textContent = `── ${msg.debateRound}라운드 ──`;
      divider.appendChild(line);

      if (msg.debateFocus && msg.debateFocus.trim()) {
        const focusEl = document.createElement('div');
        focusEl.className = 'debate-round-divider__focus';
        focusEl.textContent = `쟁점: ${msg.debateFocus.trim()}`;
        divider.appendChild(focusEl);
      }

      el.meetingMessages.appendChild(divider);
    }

    const card = document.createElement('article');

    if (msg.role === 'user' || msg.personaId === 'user') {
      const targetKey = msg.target || 'all';
      const targetLabel = CHAT_TARGET_LABELS[targetKey] || '전체 토론';
      const targetModifier = targetKey !== 'all' ? ` user-target-pill--${targetKey}` : '';

      card.className = 'msg-card msg-card--user';
      card.innerHTML = `
        <div class="msg-avatar msg-avatar--user" aria-hidden="true">
          <i data-lucide="user"></i>
        </div>
        <div class="msg-bubble msg-bubble--user">
          <div class="msg-bubble__header">
            <div class="msg-bubble__who">
              <span class="user-role-badge">나 (총괄)</span>
              <span class="user-target-pill${targetModifier}">${targetLabel}</span>
            </div>
            <span class="msg-bubble__turn">${formatTime(msg.timestamp)}</span>
          </div>
          <div class="msg-bubble__content"></div>
        </div>
      `;
      card.querySelector('.msg-bubble__content').textContent = msg.content;
      const imgStrip = createImageStripElement(msg.images);
      if (imgStrip) {
        card.querySelector('.msg-bubble--user').appendChild(imgStrip);
      }
    } else {
      const persona = PERSONAS[msg.personaId] || PERSONAS.planner;
      const isConclusion = Boolean(msg.isConclusion) && persona.id === 'lead';
      const metaLabel = msg.debateRound
        ? `${msg.debateRound}${msg.debateMaxRounds ? `/${msg.debateMaxRounds}` : ''}R · ${formatTime(msg.timestamp)}`
        : msg.isFollowup
          ? `추가 응답 · ${formatTime(msg.timestamp)}`
          : `턴 ${msg.turn}/${msg.totalTurns} · ${formatTime(msg.timestamp)}`;

      card.className = isConclusion ? 'msg-card msg-card--conclusion' : 'msg-card';
      card.innerHTML = `
        <div class="msg-avatar msg-avatar--${persona.id}" aria-hidden="true">
          <i data-lucide="${persona.icon}"></i>
        </div>
        <div class="msg-bubble${isConclusion ? ' msg-bubble--conclusion' : ''}">
          <div class="msg-bubble__header">
            <div class="msg-bubble__who">
              <span class="msg-bubble__name msg-bubble__name--${persona.id}">${persona.name}</span>
              <span class="msg-bubble__role">${persona.role}</span>
              ${isConclusion ? '<span class="conclusion-badge">최종 합의 결론</span>' : ''}
            </div>
            <span class="msg-bubble__turn">${metaLabel}</span>
          </div>
          <div class="msg-bubble__content"></div>
        </div>
      `;
      card.querySelector('.msg-bubble__content').innerHTML = renderMarkdownSafe(
        stripDebateControlTags(msg.content)
      );

      if (isConclusion) {
        const footer = document.createElement('div');
        footer.className = 'msg-bubble__footer';

        const hint = document.createElement('span');
        hint.className = 'msg-bubble__footer-hint';
        hint.textContent = '결론을 확인한 뒤 필요 시 외부 카드에 반영하세요 (기존 결과·메모 유지)';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn--surface btn--xs conclusion-redispatch-btn';
        btn.disabled = isRunningMeeting;
        btn.innerHTML = '<i data-lucide="refresh-cw"></i><span>이 결론으로 지시서 재배포</span>';
        btn.addEventListener('click', () => {
          redispatchExternalExperts();
        });

        footer.appendChild(hint);
        footer.appendChild(btn);
        card.querySelector('.msg-bubble').appendChild(footer);
      }
    }

    el.meetingMessages.appendChild(card);
    updateComposerControls();
    refreshIcons();

    if (!skipScroll) {
      scrollMeetingFeedToBottom();
    }
  }

  function appendDispatchNoticeToFeed({ skipScroll = false, isRedispatch = false } = {}) {
    if (!isRedispatch && el.meetingMessages.querySelector('.dispatch-notice')) return;
    const activeCount = EXPERT_KEYS.filter(
      (k) => project.dispatch[k]?.needed
    ).length;

    const notice = document.createElement('div');
    notice.className = 'dispatch-notice';
    notice.innerHTML = isRedispatch
      ? `
        <i data-lucide="refresh-cw" aria-hidden="true"></i>
        <span>총괄 의견을 반영해 외부 전문가 <strong>${activeCount}곳</strong>의 지시서를 재배포했습니다. 기존 입력 결과·메모는 유지되었습니다.</span>
      `
      : `
        <i data-lucide="check-circle-2" aria-hidden="true"></i>
        <span>팀장이 외부 전문가 <strong>${activeCount}곳</strong>에 맞춤형 지시서를 배분했습니다. 우측 브릿지 패널에서 실행 후 결과를 붙여넣어 주세요.</span>
      `;
    el.meetingMessages.appendChild(notice);
    refreshIcons();

    if (!skipScroll) {
      scrollMeetingFeedToBottom();
    }
  }

  function scrollMeetingFeedToBottom() {
    requestAnimationFrame(() => {
      el.meetingFeed.scrollTop = el.meetingFeed.scrollHeight;
    });
  }

  /* ------------------------------------------------------------------------
     Bridge Cards Rendering
     ------------------------------------------------------------------------ */
  function renderBridgeCards({ applyAutoCollapse = false } = {}) {
    let activeCount = 0;
    const showImageNotice = hasAnyProjectImages();

    EXPERT_KEYS.forEach((key) => {
      const data = project.dispatch[key];
      const card = el.expertCards[key];
      const pill = el.statusPills[key];
      const summaryEl = el.summaries[key];
      const promptEl = el.prompts[key];
      const resultEl = el.results[key];
      const imageNoticeEl = el.imageNotices[key];

      promptEl.value = data.prompt || '';
      resultEl.value = project.results[key] || '';

      if (imageNoticeEl) {
        imageNoticeEl.classList.toggle('hidden', !(project.dispatched && data.needed && showImageNotice));
      }

      if (key === 'muse') {
        el.museMediaGuide.value = data.media_guide || '';
        el.museHandoffBadge.classList.toggle('hidden', !project.museHandoffApplied);
        renderMusePlatformBadges(data);
      }

      if (!project.dispatched) {
        card.classList.remove('is-not-needed');
        pill.textContent = '대기';
        pill.className = 'pill pill--muted';
        const defaultSummaries = {
          pickle: '회의 종료 후 실행 지시서가 배분됩니다',
          claude: '회의 종료 후 1회성 핵심 검수 프롬프트가 배분됩니다',
          muse: '회의 종료 후 SNS 발행 지시서와 미디어 가이드가 배분됩니다',
          gpt: '회의 종료 후 웹 리서치·아이디어 프롬프트가 배분됩니다',
          antigravity: '회의 종료 후 개발·코드 수정 및 배포 지시서가 배분됩니다'
        };
        summaryEl.textContent = defaultSummaries[key];
        if (applyAutoCollapse) {
          setCardCollapsed(card, true);
        }
      } else if (data.needed) {
        activeCount++;
        card.classList.remove('is-not-needed');
        const hasResult = (project.results[key] || '').trim().length > 0;
        pill.textContent = hasResult ? '결과 입력됨' : '작업 배분됨';
        pill.className = `pill ${hasResult ? 'pill--done' : 'pill--active'}`;

        if (key === 'muse') {
          summaryEl.textContent =
            data.task_type === 'sns_publish'
              ? 'SNS 발행 전용 지시서와 미디어 가이드가 준비되었습니다'
              : '창작 작업 지시서가 준비되었습니다';
        } else {
          summaryEl.textContent = data.task_summary || '맞춤형 지시서가 준비되었습니다';
        }

        if (applyAutoCollapse) {
          setCardCollapsed(card, false);
        }
      } else {
        card.classList.add('is-not-needed');
        pill.textContent = '이번 작업 없음';
        pill.className = 'pill pill--skip';
        summaryEl.textContent =
          (key !== 'muse' && data.task_summary)
            ? data.task_summary
            : '이번 작업 없음 (클릭하여 수동으로 펼칠 수 있습니다)';

        if (applyAutoCollapse) {
          setCardCollapsed(card, true);
        }
      }

      updateResultIndicator(key);
    });

    updateCharCounter('claude');
    updateCharCounter('gpt');
    updateResultsCounter();
    updateToggleAllButtonLabel();

    if (!project.dispatched) {
      el.dispatchSummaryBadge.textContent = '배분 대기';
      el.dispatchSummaryBadge.className = 'pill pill--neutral';
    } else {
      el.dispatchSummaryBadge.textContent = `${activeCount} / ${EXPERT_KEYS.length} 활성화`;
      el.dispatchSummaryBadge.className = 'pill pill--active';
    }
  }

  function renderMusePlatformBadges(museData) {
    el.musePlatformBadges.innerHTML = '';
    if (!project.dispatched || !museData.needed) return;

    if (museData.task_type === 'sns_publish') {
      const platforms = museData.platforms.length ? museData.platforms : ['instagram', 'threads'];
      platforms.forEach((p) => {
        const badge = document.createElement('span');
        if (p === 'instagram') {
          badge.className = 'platform-badge platform-badge--instagram';
          badge.textContent = '[인스타]';
        } else if (p === 'threads') {
          badge.className = 'platform-badge platform-badge--threads';
          badge.textContent = '[쓰레드]';
        }
        el.musePlatformBadges.appendChild(badge);
      });
    } else {
      const badge = document.createElement('span');
      badge.className = 'platform-badge platform-badge--creative';
      badge.textContent = '[창작]';
      el.musePlatformBadges.appendChild(badge);
    }
  }

  function setCardCollapsed(card, collapsed) {
    card.classList.toggle('is-collapsed', collapsed);
    const header = card.querySelector('.expert-card__header');
    if (header) {
      header.setAttribute('aria-expanded', String(!collapsed));
    }
  }

  function updateToggleAllButtonLabel() {
    const cards = Object.values(el.expertCards);
    const allExpanded = cards.every((c) => !c.classList.contains('is-collapsed'));
    el.toggleAllCardsBtn.querySelector('span').textContent = allExpanded ? '모두 접기' : '모두 펼치기';
  }

  function updateCharCounter(key) {
    const text = el.prompts[key].value || '';
    const counter = key === 'claude' ? el.claudeCharCount : el.gptCharCount;
    const len = text.length;
    counter.textContent = len > DEEP_LINK_MAX_CHARS
      ? `${len.toLocaleString()}자 · 1,500자 초과`
      : `${len.toLocaleString()}자`;
    counter.classList.toggle('is-over', len > DEEP_LINK_MAX_CHARS);
  }

  function updateResultIndicator(key) {
    const filled = (el.results[key].value || '').trim().length > 0;
    const ind = el.resultIndicators[key];
    ind.textContent = filled ? '입력 완료' : '미입력';
    ind.classList.toggle('is-filled', filled);

    if (project.dispatched && project.dispatch[key].needed) {
      const pill = el.statusPills[key];
      pill.textContent = filled ? '결과 입력됨' : '작업 배분됨';
      pill.className = `pill ${filled ? 'pill--done' : 'pill--active'}`;
    }
  }

  function updateResultsCounter() {
    const filledCount = EXPERT_KEYS.filter(
      (k) => (project.results[k] || '').trim().length > 0
    ).length;
    el.resultsCountText.textContent = `${filledCount} / ${EXPERT_KEYS.length}`;
  }

  /* ------------------------------------------------------------------------
     External Tool Deep-Links & Claude -> Muse Handoff
     ------------------------------------------------------------------------ */
  async function openExternalWithPrompt({ serviceName, baseUrl, queryUrlPrefix, prompt }) {
    const trimmed = prompt.trim();
    if (!trimmed) {
      showToast(`${serviceName}에 보낼 프롬프트가 비어 있습니다.`, 'warning');
      return;
    }

    const copied = await copyToClipboard(trimmed);

    if (trimmed.length > DEEP_LINK_MAX_CHARS) {
      window.open(baseUrl, '_blank', 'noopener,noreferrer');
      showToast(
        `프롬프트가 1,500자를 초과(${trimmed.length.toLocaleString()}자)해 클립보드에 복사했습니다. 열린 ${serviceName} 창에 Ctrl+V로 붙여넣어 주세요.`,
        'warning',
        5200
      );
      return;
    }

    const targetUrl = `${queryUrlPrefix}${encodeURIComponent(trimmed)}`;
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    showToast(
      copied
        ? `프롬프트를 복사하고 ${serviceName} 새 탭을 열었습니다.`
        : `${serviceName} 새 탭을 열었습니다.`,
      'success'
    );
  }

  function applyClaudeResultToMuse() {
    const claudeResult = el.results.claude.value.trim();
    if (!claudeResult) {
      showToast('먼저 클로드의 [결과 붙여넣기] 칸에 다듬어진 문장을 입력해 주세요.', 'warning');
      el.results.claude.focus();
      return;
    }

    project.dispatch.muse.prompt = claudeResult;
    project.dispatch.muse.needed = true;
    project.museHandoffApplied = true;
    saveProject();

    el.prompts.muse.value = claudeResult;
    el.museHandoffBadge.classList.remove('hidden');

    const museCard = el.expertCards.muse;
    museCard.classList.remove('is-not-needed');
    setCardCollapsed(museCard, false);
    updateToggleAllButtonLabel();

    if (project.dispatched) {
      const filled = (project.results.muse || '').trim().length > 0;
      el.statusPills.muse.textContent = filled ? '결과 입력됨' : '작업 배분됨';
      el.statusPills.muse.className = `pill ${filled ? 'pill--done' : 'pill--active'}`;
    }

    museCard.classList.remove('flash-highlight');
    void museCard.offsetWidth; // trigger reflow for animation replay
    museCard.classList.add('flash-highlight');
    museCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    showToast('클로드 결과를 뮤즈 발행 본문에 즉시 덮어씌웠습니다.', 'success');
  }

  /* ------------------------------------------------------------------------
     Modal Controls
     ------------------------------------------------------------------------ */
  function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    if (modalId === 'api-modal') {
      el.apiKeyInput.value = settings.apiKey;
      el.apiKeyInput.type = 'password';
      if (PRESET_MODELS.includes(settings.model)) {
        el.modelSelect.value = settings.model;
        el.customModelGroup.classList.add('hidden');
        el.customModelInput.value = '';
      } else {
        el.modelSelect.value = 'custom';
        el.customModelGroup.classList.remove('hidden');
        el.customModelInput.value = settings.model;
      }
      updateStorageStatusBadge();
    } else if (modalId === 'history-modal') {
      renderHistoryModal();
    }

    modal.classList.remove('hidden');
    refreshIcons();
  }

  function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     Event Listeners Binding
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // History / Archive Modal
    if (el.historyBtn) {
      el.historyBtn.addEventListener('click', () => {
        if (isRunningMeeting) return;
        openModal('history-modal');
      });
    }

    if (el.historyNewProjectBtn) {
      el.historyNewProjectBtn.addEventListener('click', () => {
        if (isRunningMeeting) return;
        startFreshProject({ markAsReset: false });
        closeModal('history-modal');
        showToast('현재 작업을 보관함에 저장하고 새 프로젝트를 열었습니다.', 'info');
        el.missionInput.focus();
      });
    }

    if (el.restoreLastResetBtn) {
      el.restoreLastResetBtn.addEventListener('click', restoreLastResetSnapshot);
    }

    // Mission submit
    el.missionForm.addEventListener('submit', (e) => {
      e.preventDefault();
      startMeeting({ demo: false });
    });

    el.demoMeetingBtn.addEventListener('click', () => {
      startMeeting({ demo: true });
    });

    el.stopMeetingBtn.addEventListener('click', stopMeeting);

    el.missionInput.addEventListener('input', () => {
      project.mission = el.missionInput.value;
      saveProject();
    });

    el.missionInput.addEventListener('paste', (e) => handlePasteImages(e, 'mission'));

    if (el.missionAttachBtn && el.missionFileInput) {
      el.missionAttachBtn.addEventListener('click', () => {
        if (isRunningMeeting) return;
        el.missionFileInput.click();
      });

      el.missionFileInput.addEventListener('change', async () => {
        if (el.missionFileInput.files && el.missionFileInput.files.length) {
          await addFilesToStaged('mission', el.missionFileInput.files);
          el.missionFileInput.value = '';
        }
      });
    }

    el.turnsSelect.addEventListener('change', () => {
      project.turns = Number(el.turnsSelect.value) || 3;
      saveProject();
    });

    // Sample mission quick-fill chips
    el.sampleChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const sample = chip.dataset.sample || '';
        el.missionInput.value = sample;
        project.mission = sample;
        saveProject();
        el.missionInput.focus();
        showToast('예시 미션이 입력되었습니다. [자율 회의 시작] 또는 [데모 체험]을 눌러보세요.', 'info');
      });
    });

    // Meeting Room Director Chat: Target Chips & Debate Depth Selector
    el.chatTargetChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        if (isRunningMeeting) return;
        selectedChatTarget = chip.dataset.target || 'all';
        el.chatTargetChips.forEach((c) => {
          const active = c === chip;
          c.classList.toggle('is-active', active);
          c.setAttribute('aria-checked', String(active));
        });
        updateComposerControls();
        el.chatInput.focus();
      });
    });

    if (el.debateDepthSelect) {
      el.debateDepthSelect.addEventListener('change', () => {
        const val = Number(el.debateDepthSelect.value);
        selectedDebateDepth = [1, 2, 4].includes(val) ? val : 2;
      });
    }

    // Meeting Room Director Chat: Form Submit, Paste, Attach & Enter/Shift+Enter
    if (el.chatForm && el.chatInput) {
      el.chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleUserChatSubmit();
      });

      el.chatInput.addEventListener('input', autoResizeChatInput);
      el.chatInput.addEventListener('paste', (e) => handlePasteImages(e, 'chat'));

      el.chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          handleUserChatSubmit();
        }
      });
    }

    if (el.chatAttachBtn && el.chatFileInput) {
      el.chatAttachBtn.addEventListener('click', () => {
        if (isRunningMeeting) return;
        el.chatFileInput.click();
      });

      el.chatFileInput.addEventListener('change', async () => {
        if (el.chatFileInput.files && el.chatFileInput.files.length) {
          await addFilesToStaged('chat', el.chatFileInput.files);
          el.chatFileInput.value = '';
        }
      });
    }

    // External Experts Redispatch
    if (el.redispatchBtn) {
      el.redispatchBtn.addEventListener('click', redispatchExternalExperts);
    }

    // Reset Project (Always confirm & auto-save snapshot to History + Last Reset Recovery ONLY when meaningful)
    el.resetProjectBtn.addEventListener('click', () => {
      if (isRunningMeeting) return;
      const hasProjectData = hasMeaningfulContent(project);
      const hasStagedOnly = !hasProjectData && (pendingMissionImages.length > 0 || pendingChatImages.length > 0);

      const confirmMessage = hasProjectData
        ? '현재 프로젝트를 초기화하고 새 작업을 시작할까요?\n\n※ 초기화 직전 상태는 자동으로 [보관함]과 \'직전 작업 복구\'에 백업되어 실수로 눌러도 바로 되돌릴 수 있습니다.\n(저장된 Gemini API 설정은 유지됩니다.)'
        : hasStagedOnly
          ? '첨부 대기 중인 이미지를 비우고 새 프로젝트로 초기화할까요?\n(저장된 Gemini API 설정은 유지됩니다.)'
          : '새 프로젝트로 초기화할까요?\n(저장된 Gemini API 설정은 유지됩니다.)';

      if (!window.confirm(confirmMessage)) {
        return;
      }

      startFreshProject({ markAsReset: hasProjectData });
      showToast(
        hasProjectData
          ? '새 프로젝트로 초기화했습니다. 실수였다면 상단 [보관함 → 직전 작업 복구]에서 바로 되돌릴 수 있습니다.'
          : '새 프로젝트로 초기화되었습니다.',
        'info',
        4800
      );
      el.missionInput.focus();
    });

    // Collapsible Expert Cards (Click & Keyboard)
    Object.values(el.expertCards).forEach((card) => {
      if (!card) return;
      const header = card.querySelector('.expert-card__header');
      if (!header) return;
      const toggle = () => {
        const nextCollapsed = !card.classList.contains('is-collapsed');
        setCardCollapsed(card, nextCollapsed);
        updateToggleAllButtonLabel();
      };
      header.addEventListener('click', toggle);
      header.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    });

    // Expand / Collapse All Cards
    el.toggleAllCardsBtn.addEventListener('click', () => {
      const cards = Object.values(el.expertCards).filter(Boolean);
      const allExpanded = cards.every((c) => !c.classList.contains('is-collapsed'));
      cards.forEach((c) => setCardCollapsed(c, allExpanded));
      updateToggleAllButtonLabel();
    });

    // Live Sync for Prompt & Result Textareas
    EXPERT_KEYS.forEach((key) => {
      el.prompts[key].addEventListener('input', () => {
        project.dispatch[key].prompt = el.prompts[key].value;
        if (key === 'claude' || key === 'gpt') updateCharCounter(key);
        saveProject();
      });

      el.results[key].addEventListener('input', () => {
        project.results[key] = el.results[key].value;
        updateResultIndicator(key);
        updateResultsCounter();
        saveProject();
      });
    });

    el.museMediaGuide.addEventListener('input', () => {
      project.dispatch.muse.media_guide = el.museMediaGuide.value;
      saveProject();
    });

    // Card 1: Pickle Copy
    el.pickleCopyBtn.addEventListener('click', async () => {
      const text = el.prompts.pickle.value.trim();
      if (!text) {
        showToast('복사할 피클 지시문이 비어 있습니다.', 'warning');
        return;
      }
      const ok = await copyToClipboard(text);
      showToast(ok ? '피클 전화 대본/지시문을 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    // Card 2: Claude Copy, Open, and Handoff to Muse
    el.claudeCopyBtn.addEventListener('click', async () => {
      const text = el.prompts.claude.value.trim();
      if (!text) {
        showToast('복사할 클로드 프롬프트가 비어 있습니다.', 'warning');
        return;
      }
      const ok = await copyToClipboard(text);
      showToast(ok ? '클로드 프롬프트를 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    el.claudeOpenBtn.addEventListener('click', () => {
      openExternalWithPrompt({
        serviceName: '클로드',
        baseUrl: 'https://claude.ai/new',
        queryUrlPrefix: 'https://claude.ai/new?q=',
        prompt: el.prompts.claude.value
      });
    });

    el.claudeToMuseBtn.addEventListener('click', applyClaudeResultToMuse);

    // Card 3: Muse Copy Publishing Brief
    el.museCopyBtn.addEventListener('click', async () => {
      const body = el.prompts.muse.value.trim();
      const media = el.museMediaGuide.value.trim();
      if (!body && !media) {
        showToast('복사할 뮤즈 발행 지시서가 비어 있습니다.', 'warning');
        return;
      }
      const fullText = media
        ? `${body}\n\n[첨부 미디어 가이드]\n${media}`
        : body;
      const ok = await copyToClipboard(fullText);
      showToast(ok ? '뮤즈 발행 지시서(본문 + 미디어 가이드)를 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    // Card 4: GPT Copy & Open
    el.gptCopyBtn.addEventListener('click', async () => {
      const text = el.prompts.gpt.value.trim();
      if (!text) {
        showToast('복사할 GPT 프롬프트가 비어 있습니다.', 'warning');
        return;
      }
      const ok = await copyToClipboard(text);
      showToast(ok ? 'GPT 프롬프트를 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    el.gptOpenBtn.addEventListener('click', () => {
      openExternalWithPrompt({
        serviceName: 'GPT',
        baseUrl: 'https://chatgpt.com',
        queryUrlPrefix: 'https://chatgpt.com/?q=',
        prompt: el.prompts.gpt.value
      });
    });

    // Card 5: Antigravity Copy & Open
    el.antigravityCopyBtn.addEventListener('click', async () => {
      const text = el.prompts.antigravity.value.trim();
      if (!text) {
        showToast('복사할 안티그래비티 개발 지시서가 비어 있습니다.', 'warning');
        return;
      }
      const ok = await copyToClipboard(text);
      showToast(ok ? '안티그래비티 개발 지시서를 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    el.antigravityOpenBtn.addEventListener('click', async () => {
      const text = el.prompts.antigravity.value.trim();
      if (text) {
        const copied = await copyToClipboard(text);
        window.open(ANTIGRAVITY_REMOTE_URL, '_blank', 'noopener,noreferrer');
        showToast(
          copied
            ? '개발 지시서를 복사하고 안티그래비티 새 탭을 열었습니다. 열린 창에 Ctrl+V로 붙여넣어 주세요.'
            : '안티그래비티 새 탭을 열었습니다.',
          'success',
          4200
        );
      } else {
        window.open(ANTIGRAVITY_REMOTE_URL, '_blank', 'noopener,noreferrer');
        showToast('지시서가 비어 있어 안티그래비티 새 탭만 열었습니다.', 'info');
      }
    });

    // Synthesis Footer
    el.synthesizeBtn.addEventListener('click', runFinalSynthesis);
    el.viewReportBtn.addEventListener('click', () => {
      if (!project.finalReport) return;
      displayReport(project.finalReport);
      openModal('report-modal');
    });

    // API Settings Modal & JSON Backup
    el.apiSettingsBtn.addEventListener('click', () => openModal('api-modal'));

    if (el.exportBackupBtn) {
      el.exportBackupBtn.addEventListener('click', exportBackupJson);
    }

    if (el.importBackupBtn && el.importBackupInput) {
      el.importBackupBtn.addEventListener('click', () => {
        if (isRunningMeeting) {
          showToast('회의가 진행 중입니다. 먼저 [회의 중단] 후 불러와 주세요.', 'warning');
          return;
        }
        el.importBackupInput.click();
      });

      el.importBackupInput.addEventListener('change', async () => {
        const file = el.importBackupInput.files?.[0];
        if (file) {
          await importBackupJson(file);
          el.importBackupInput.value = '';
        }
      });
    }

    el.modelSelect.addEventListener('change', () => {
      const isCustom = el.modelSelect.value === 'custom';
      el.customModelGroup.classList.toggle('hidden', !isCustom);
      if (isCustom) el.customModelInput.focus();
    });

    el.toggleKeyVisibility.addEventListener('click', () => {
      const isHidden = el.apiKeyInput.type === 'password';
      el.apiKeyInput.type = isHidden ? 'text' : 'password';
      el.toggleKeyVisibility.innerHTML = `<i data-lucide="${isHidden ? 'eye-off' : 'eye'}"></i>`;
      refreshIcons();
    });

    el.clearApiKeyBtn.addEventListener('click', () => {
      settings.apiKey = '';
      el.apiKeyInput.value = '';
      saveSettings();
      renderHeaderStatus();
      showToast('저장된 Gemini API 키를 삭제했습니다.', 'info');
    });

    el.apiSettingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = el.apiKeyInput.value.trim();
      const chosenModel =
        el.modelSelect.value === 'custom'
          ? el.customModelInput.value.trim() || DEFAULT_MODEL
          : el.modelSelect.value;

      settings.apiKey = key;
      settings.model = chosenModel;
      saveSettings();
      renderHeaderStatus();
      closeModal('api-modal');
      showToast(`API 설정이 저장되었습니다 (모델: ${chosenModel}).`, 'success');
    });

    // Report Modal Actions
    el.toggleReportRawBtn.addEventListener('click', () => {
      isRawReportMode = !isRawReportMode;
      el.reportRendered.classList.toggle('hidden', isRawReportMode);
      el.reportRaw.classList.toggle('hidden', !isRawReportMode);
      el.toggleReportRawBtn.querySelector('span').textContent = isRawReportMode ? '렌더링 보기' : '원본 마크다운';
    });

    el.copyReportBtn.addEventListener('click', async () => {
      const md = project.finalReport || el.reportRaw.value;
      if (!md) return;
      const ok = await copyToClipboard(md);
      showToast(ok ? '최종 보고서(마크다운) 전체를 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
    });

    el.downloadReportBtn.addEventListener('click', () => {
      const md = project.finalReport || el.reportRaw.value;
      if (!md) return;
      const dateStr = new Date().toISOString().slice(0, 10);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AI팀_최종보고서_${dateStr}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('마크다운 파일(.md)을 저장했습니다.', 'success');
    });

    // Modal Backdrop & Close Buttons + Escape key
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    [el.apiModal, el.reportModal, el.imageLightboxModal, el.historyModal].forEach((backdrop) => {
      if (!backdrop) return;
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal('api-modal');
        closeModal('report-modal');
        closeModal('image-lightbox-modal');
        closeModal('history-modal');
      }
    });
  }

  /* ------------------------------------------------------------------------
     PWA Service Worker Registration
     ------------------------------------------------------------------------ */
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Ignore registration issues in unsupported preview environments
        });
      });
    }
  }

  /* ------------------------------------------------------------------------
     Initialize
     ------------------------------------------------------------------------ */
  function init() {
    bindEvents();
    renderAll();

    // Flush any startup migration / corruption recovery alerts
    if (startupNotifications.length) {
      startupNotifications.forEach((n) => showToast(n.message, n.type, n.duration));
      startupNotifications.length = 0;
    }

    // Hydrate full images & archive from IndexedDB asynchronously
    hydrateFromIndexedDB();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
