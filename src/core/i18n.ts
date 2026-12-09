// src/core/i18n.ts

export type Lang = 'en' | 'zh';

const LANG_STORAGE_KEY = 'vector_slash_lang_v1';

export function loadSavedLang(): Lang {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    return raw === 'zh' ? 'zh' : 'en';
  } catch {
    return 'en';
  }
}

export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage restrictions
  }
}

export interface TranslationPack {
  langBtn: string;
  score: string;
  best: string;
  wave: string;
  overdrive: string;
  combo: string;
  armor: string;
  sfxOn: string;
  sfxOff: string;
  modeStandard: string;
  modeDaily: string;
  protocolStandard: string;
  protocolDaily: string;
  pauseBtn: string;
  jamBanner: string;
  overdriveBanner: string;
  titleKicker: string;
  titleBestStandard: string;
  titleBestDaily: string;
  briefingControlsTag: string;
  briefingControlsDesc: string;
  briefingAegisTag: string;
  briefingAegisDesc: string;
  briefingThreatsTag: string;
  briefingThreatsDesc: string;
  startBtn: string;
  pauseKicker: string;
  pauseTitle: string;
  pauseWave: string;
  pauseScore: string;
  pauseCombo: string;
  resumeBtn: string;
  pauseMuteOn: string;
  pauseMuteOff: string;
  pauseRestartBtn: string;
  draftKicker: string;
  draftTitle: string;
  rankLabel: string;
  slotsLabel: string;
  slotsFullTag: string;
  emptySlotLabel: string;
  fusionSynergyTag: string;
  fusionUnlockedPopup: (name: string) => string;
  armoryBtn: string;
  armoryKicker: string;
  armoryTitle: string;
  armoryTabFusions: string;
  armoryTabModules: string;
  armoryTabHostiles: string;
  skinEquippedLabel: string;
  skinEquipBtn: string;
  skinLockedLabel: string;
  rarity: Record<'COMMON' | 'RARE' | 'OVERCLOCK', string>;
  newRecordBadge: string;
  gameOverKicker: string;
  gameOverTitle: string;
  gradeLabel: string;
  finalScore: string;
  finalWave: string;
  finalCombo: string;
  finalKills: string;
  seedProtocol: string;
  shareRunBtn: string;
  shareCopiedImg: string;
  shareSavedImg: string;
  shareShared: string;
  restartBtn: string;
  rankBtn: string;
  rankKicker: string;
  rankTitle: string;
  callsignLabel: string;
  callsignPlaceholder: string;
  saveCallsignBtn: string;
  tabDaily: string;
  tabStandard: string;
  colRank: string;
  colPlayer: string;
  colScore: string;
  colWave: string;
  colCombo: string;
  loadingScores: string;
  noScoresYet: string;
  liveBadge: string;
  submitScoreBtn: string;
  scoreSynced: string;
  scoreSyncFailed: string;
  enterNameToPost: string;
  closeBtn: string;
  slingshotHint: string;
  footerHint: string;
  waveClearPopup: (wave: number) => string;
  armorBlockPopup: string;
  shieldBreakPopup: string;
  chronoFreezePopup: string;
  streakPopup: (kills: number) => string;
  lvlPrefix: string;
  xpReady: string;
  levelUpPopup: (lvl: number) => string;
  bossIncomingPopup: string;
  bossPhase2Popup: string;
  bossPlateBreakPopup: string;
  bossNames: Record<number, string>;
  states: Record<string, string>;
}

export const I18N: Record<Lang, TranslationPack> = {
  en: {
    langBtn: 'EN / 中文',
    score: 'SCORE',
    best: 'BEST',
    wave: 'WAVE',
    overdrive: 'OVERDRIVE',
    combo: 'COMBO',
    armor: 'ARMOR',
    sfxOn: 'SFX: ON',
    sfxOff: 'SFX: OFF',
    modeStandard: 'MODE: STANDARD',
    modeDaily: 'MODE: DAILY',
    protocolStandard: 'STANDARD',
    protocolDaily: 'DAILY',
    pauseBtn: 'PAUSE',
    jamBanner: 'ANCHOR FIELD: BULLET-TIME JAMMED',
    overdriveBanner: 'OVERDRIVE UNLOCKED — ENDLESS ESCALATION',
    titleKicker: 'TACTICAL VECTOR ARENA',
    titleBestStandard: 'STANDARD BEST',
    titleBestDaily: 'DAILY BEST',
    briefingControlsTag: 'SLINGSHOT CONTROLS',
    briefingControlsDesc:
      '<strong>Pull back</strong> inside the bottom pad to enter bullet-time &amp; aim opposite. <strong>Release</strong> to launch. Release in center ring to cancel.',
    briefingAegisTag: 'AEGIS SHIELD',
    briefingAegisDesc:
      'Frontal slashes <strong>shatter</strong> the amber shield in 1 hit with zero stun; follow up or wall-bank behind it to finish.',
    briefingThreatsTag: 'THREATS',
    briefingThreatsDesc:
      '<strong>Sniper</strong> locks a laser beam. <strong>Splitter</strong> divides into two fast shards. <strong>Anchor</strong> jams slow-mo inside its ring.',
    startBtn: 'INITIATE RUN',
    pauseKicker: 'SIMULATION SUSPENDED',
    pauseTitle: 'PAUSED',
    pauseWave: 'WAVE',
    pauseScore: 'SCORE',
    pauseCombo: 'COMBO',
    resumeBtn: 'RESUME',
    pauseMuteOn: 'AUDIO: ON [M]',
    pauseMuteOff: 'AUDIO: MUTED [M]',
    pauseRestartBtn: 'ABORT & RESTART [R]',
    draftKicker: 'LEVEL UP · SELECT MODULE',
    draftTitle: 'SKILL EVOLUTION',
    rankLabel: 'LV.',
    slotsLabel: 'SLOTS',
    slotsFullTag: 'SLOTS FULL · UPGRADING EQUIPPED',
    emptySlotLabel: 'OPEN SLOT',
    fusionSynergyTag: '★ COMPLETES FUSION',
    fusionUnlockedPopup: (name) => `FUSION & FX UNLOCKED: ${name}`,
    armoryBtn: 'ARMORY',
    armoryKicker: 'TACTICAL MATRIX // FUSIONS & TRAIL FX',
    armoryTitle: 'ARMORY',
    armoryTabFusions: 'FUSIONS',
    armoryTabModules: 'MODULES',
    armoryTabHostiles: 'HOSTILES',
    skinEquippedLabel: 'EQUIPPED',
    skinEquipBtn: 'EQUIP FX',
    skinLockedLabel: 'LOCKED',
    rarity: {
      COMMON: 'CORE',
      RARE: 'TACTICAL',
      OVERCLOCK: 'OVERCLOCK',
    },
    newRecordBadge: 'NEW HIGH SCORE',
    gameOverKicker: 'CONTAINMENT BREACHED',
    gameOverTitle: 'SYSTEM OFFLINE',
    gradeLabel: 'RANK',
    finalScore: 'FINAL SCORE',
    finalWave: 'WAVE REACHED',
    finalCombo: 'MAX COMBO',
    finalKills: 'HOSTILES CUT',
    seedProtocol: 'PROTOCOL:',
    shareRunBtn: 'SHARE RUN',
    shareCopiedImg: 'COPIED IMAGE ✓',
    shareSavedImg: 'SAVED PNG ✓',
    shareShared: 'SHARED ✓',
    restartBtn: 'REDEPLOY',
    rankBtn: 'RANK',
    rankKicker: 'GLOBAL TELEMETRY · REAL-TIME SYNC',
    rankTitle: 'LEADERBOARD',
    callsignLabel: 'CALLSIGN',
    callsignPlaceholder: 'ENTER NAME (MAX 16)',
    saveCallsignBtn: 'SAVE',
    tabDaily: 'DAILY SEED',
    tabStandard: 'ALL-TIME',
    colRank: '#',
    colPlayer: 'PILOT',
    colScore: 'SCORE',
    colWave: 'WAVE',
    colCombo: 'COMBO',
    loadingScores: 'SYNCING TELEMETRY...',
    noScoresYet: 'NO RUNS RECORDED YET — BE FIRST!',
    liveBadge: 'LIVE',
    submitScoreBtn: 'POST SCORE',
    scoreSynced: 'SCORE UPLOADED TO LIVE RANKINGS',
    scoreSyncFailed: 'UPLOAD FAILED — CHECK CONNECTION',
    enterNameToPost: 'SET CALLSIGN TO POST RUN:',
    closeBtn: 'CLOSE',
    slingshotHint: 'SLINGSHOT PAD · PULL BACK TO AIM · RELEASE TO SLASH',
    footerHint:
      'PULL BACK IN PAD TO AIM · RELEASE TO LAUNCH · [M] MUTE · [ESC] PAUSE',
    waveClearPopup: (w) => `WAVE ${w} CLEAR`,
    armorBlockPopup: 'SHIELD NOVA!',
    shieldBreakPopup: 'SHIELD BREAK +50',
    chronoFreezePopup: 'CHRONO OVERCLOCK!',
    streakPopup: (k) =>
      k >= 5
        ? `OVERKILL x${k}!`
        : k === 4
          ? 'QUAD SLASH!'
          : k === 3
            ? 'TRIPLE SLASH!'
            : 'DOUBLE SLASH!',
    lvlPrefix: 'LVL',
    xpReady: 'LEVEL UP READY!',
    levelUpPopup: (lvl) => `LEVEL ${lvl} UP!`,
    bossIncomingPopup: 'WARNING: BOSS DETECTED',
    bossPhase2Popup: 'BOSS OVERDRIVE!',
    bossPlateBreakPopup: 'ARMOR PLATE SHATTERED!',
    bossNames: {
      1: 'WARDEN CORE',
      2: 'PRISM OVERLORD',
      3: 'OMEGA NEXUS',
    },
    states: {
      TITLE: 'TITLE',
      IDLE: 'READY',
      AIMING: 'AIMING',
      DASHING: 'SLASH',
      RECOVERING: 'COOLDOWN',
      DRAFTING: 'UPGRADE',
      PAUSED: 'PAUSED',
      DEAD: 'OFFLINE',
    },
  },
  zh: {
    langBtn: '中文 / EN',
    score: '得分',
    best: '最高',
    wave: '波次',
    overdrive: '超载波次',
    combo: '连击',
    armor: '护盾',
    sfxOn: '音效: 开',
    sfxOff: '音效: 关',
    modeStandard: '标准模式',
    modeDaily: '每日挑战',
    protocolStandard: '标准模式',
    protocolDaily: '每日挑战',
    pauseBtn: '暂停',
    jamBanner: '干扰力场：子弹时间已失效',
    overdriveBanner: '超载模式解锁 — 无限难度升级',
    titleKicker: '战术矢量竞技场',
    titleBestStandard: '标准模式最高分',
    titleBestDaily: '每日挑战最高分',
    briefingControlsTag: '弹弓操作方式',
    briefingControlsDesc:
      '在下方操控区<strong>按住向后拉动</strong>进入子弹时间并反方向瞄准，<strong>松手弹射斩击</strong>；拖回中心虚线圆环内松手可取消。',
    briefingAegisTag: '神盾装甲机制',
    briefingAegisDesc:
      '正面斩击可<strong>一击震碎</strong>金色护盾且无硬直，随后追加斩击或利用墙壁反弹绕后即可击杀。',
    briefingThreatsTag: '特殊敌方单位',
    briefingThreatsDesc:
      '<strong>狙击手</strong>锁定激光路径；<strong>分裂体</strong>被斩杀后会分裂为两个高速碎片；<strong>干扰锚点</strong>在白圈内禁用子弹时间。',
    startBtn: '开始行动',
    pauseKicker: '模拟已暂停',
    pauseTitle: '游戏暂停',
    pauseWave: '当前波次',
    pauseScore: '当前得分',
    pauseCombo: '当前连击',
    resumeBtn: '继续游戏',
    pauseMuteOn: '音效：开启 [M]',
    pauseMuteOff: '音效：静音 [M]',
    pauseRestartBtn: '放弃并重新开始 [R]',
    draftKicker: '升级就绪 · 选择武装模组',
    draftTitle: '技能进化',
    rankLabel: '等级',
    slotsLabel: '槽位',
    slotsFullTag: '核心槽位已满 · 仅刷新已装备技能升阶',
    emptySlotLabel: '空余槽位',
    fusionSynergyTag: '★ 触发武器融合',
    fusionUnlockedPopup: (name) => `解锁新融合与拖尾特效：${name}`,
    armoryBtn: '武装库',
    armoryKicker: '战术矩阵 // 融合配方与拖尾特效',
    armoryTitle: '武装库',
    armoryTabFusions: '融合配方',
    armoryTabModules: '核心模组',
    armoryTabHostiles: '敌方图鉴',
    skinEquippedLabel: '已装备特效',
    skinEquipBtn: '装备特效',
    skinLockedLabel: '未解锁',
    rarity: {
      COMMON: '基础强化',
      RARE: '战术武装',
      OVERCLOCK: '超频奥义',
    },
    newRecordBadge: '刷新最高纪录',
    gameOverKicker: '防线已被突破',
    gameOverTitle: '系统离线',
    gradeLabel: '评级',
    finalScore: '最终得分',
    finalWave: '抵达波次',
    finalCombo: '最高连击',
    finalKills: '累计击杀',
    seedProtocol: '当前模式：',
    shareRunBtn: '秀出你的战绩',
    shareCopiedImg: '已复制战绩图 ✓',
    shareSavedImg: '已保存战绩图 ✓',
    shareShared: '已分享战绩 ✓',
    restartBtn: '重新出击',
    rankBtn: '排行',
    rankKicker: '实时云端战绩 · 自动同步',
    rankTitle: '实时排行榜',
    callsignLabel: '玩家代号',
    callsignPlaceholder: '输入昵称（最多16字）',
    saveCallsignBtn: '保存',
    tabDaily: '每日同图挑战',
    tabStandard: '历史总榜',
    colRank: '排名',
    colPlayer: '玩家',
    colScore: '得分',
    colWave: '波次',
    colCombo: '连击',
    loadingScores: '正在同步排行榜...',
    noScoresYet: '暂无战绩记录 — 快来抢占榜首！',
    liveBadge: '实时同步',
    submitScoreBtn: '上传战绩',
    scoreSynced: '战绩已实时同步至排行榜',
    scoreSyncFailed: '上传失败，请检查网络连接',
    enterNameToPost: '输入代号以上传本局成绩：',
    closeBtn: '关闭',
    slingshotHint: '弹弓操控区 · 向后拉动瞄准 · 松手弹射斩击',
    footerHint: '在下方操控区向后拉动瞄准 · 松手弹射 · [M] 静音 · [ESC] 暂停',
    waveClearPopup: (w) => `第 ${w} 波清空`,
    armorBlockPopup: '脉冲护盾反击！',
    shieldBreakPopup: '破盾 +50',
    chronoFreezePopup: '时停超频触发！',
    streakPopup: (k) =>
      k >= 5
        ? `超神灭杀 x${k}！`
        : k === 4
          ? '四连斩！'
          : k === 3
            ? '三连斩！'
            : '双连斩！',
    lvlPrefix: '等级',
    xpReady: '升级已就绪！',
    levelUpPopup: (lvl) => `升级！等级 ${lvl}`,
    bossIncomingPopup: '警告：首领实体降临',
    bossPhase2Popup: '首领进入暴走阶段！',
    bossPlateBreakPopup: '首领装甲板击碎！',
    bossNames: {
      1: '哨戒核心',
      2: '棱镜霸主',
      3: '欧米茄中枢',
    },
    states: {
      TITLE: '待命',
      IDLE: '就绪',
      AIMING: '拉弓瞄准',
      DASHING: '高速斩击',
      RECOVERING: '收刀硬直',
      DRAFTING: '技能选择',
      PAUSED: '已暂停',
      DEAD: '已离线',
    },
  },
};