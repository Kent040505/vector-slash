// src/systems/upgrades.ts
import type { SeededRNG } from '../core/rng';

export type UpgradeRarity = 'COMMON' | 'RARE' | 'OVERCLOCK';

export const MAX_CORE_SLOTS = 4;

export type SkinId =
  | 'VECTOR_CYAN'
  | 'ARC_STORM'
  | 'VOID_RIFT'
  | 'CHRONO_GOLD'
  | 'PRISM_SPECTRUM'
  | 'CRIMSON_KATANA';

export interface SkinDef {
  id: SkinId;
  name: string;
  nameZh: string;
  accentColor: string;
  unlockHint: string;
  unlockHintZh: string;
}

export const SKIN_CATALOG: readonly SkinDef[] = [
  {
    id: 'VECTOR_CYAN',
    name: 'VECTOR CYAN',
    nameZh: '矢量青锋',
    accentColor: '#00F0FF',
    unlockHint: 'DEFAULT STANDARD ISSUE',
    unlockHintZh: '初始制式涂装',
  },
  {
    id: 'ARC_STORM',
    name: 'ARC STORM',
    nameZh: '雷暴电弧',
    accentColor: '#38BDF8',
    unlockHint: 'FUSE: ARC-LANCE',
    unlockHintZh: '合成融合技【电弧光矛】解锁',
  },
  {
    id: 'VOID_RIFT',
    name: 'VOID RIFT',
    nameZh: '虚空奇点',
    accentColor: '#A855F7',
    unlockHint: 'FUSE: RIFT-BOUNCE',
    unlockHintZh: '合成融合技【弹射黑洞】解锁',
  },
  {
    id: 'CHRONO_GOLD',
    name: 'CHRONO GOLD',
    nameZh: '时停日冕',
    accentColor: '#FFB800',
    unlockHint: 'FUSE: CHRONO-BLADE',
    unlockHintZh: '合成融合技【时停刃阵】解锁',
  },
  {
    id: 'PRISM_SPECTRUM',
    name: 'PRISM SPECTRUM',
    nameZh: '棱镜光谱',
    accentColor: '#34D399',
    unlockHint: 'FUSE: PRISM STORM',
    unlockHintZh: '合成融合技【棱镜风暴】解锁',
  },
  {
    id: 'CRIMSON_KATANA',
    name: 'CRIMSON KATANA',
    nameZh: '猩红太刀',
    accentColor: '#FF2A54',
    unlockHint: 'FUSE SOLAR FLARE / EVENT HORIZON OR 5x SINGLE-DASH KILL',
    unlockHintZh: '合成【日冕反冲】/【视界终结】或单次冲刺 5 连杀解锁',
  },
];

export interface FusionRecipeDef {
  id: string;
  name: string;
  nameZh: string;
  components: readonly [string, string];
  desc: string;
  descZh: string;
  rewardSkinId: SkinId;
}

export const FUSION_RECIPES: readonly FusionRecipeDef[] = [
  {
    id: 'ARC_LANCE',
    name: 'ARC-LANCE',
    nameZh: '电弧光矛',
    components: ['ARC_LIGHTNING', 'RAIL_LANCE'],
    desc: 'Lingering Rail-Lance beams continuously discharge chain lightning into nearby enemies.',
    descZh: '贯穿光矛留下的激光轨道会持续向周围敌人释放高压连锁电弧。',
    rewardSkinId: 'ARC_STORM',
  },
  {
    id: 'RIFT_BOUNCE',
    name: 'RIFT-BOUNCE',
    nameZh: '弹射黑洞',
    components: ['VOID_VORTEX', 'NOVA_RICOCHET'],
    desc: 'Every wall ricochet spawns an instant gravity singularity that pulls and crushes foes.',
    descZh: '每次墙壁反弹都会在撞击点生成微型黑洞，牵引并粉碎周围敌人。',
    rewardSkinId: 'VOID_RIFT',
  },
  {
    id: 'CHRONO_BLADE',
    name: 'CHRONO-BLADE',
    nameZh: '时停刃阵',
    components: ['ORBITAL_BLADES', 'CHRONO_EXECUTION'],
    desc: 'During Chrono Overclock freeze, orbital sawblades expand in radius and spin at hyper-speed.',
    descZh: '触发时停超频冻结期间，环绕光刃大幅扩张半径并以超高速狂暴绞杀。',
    rewardSkinId: 'CHRONO_GOLD',
  },
  {
    id: 'PRISM_STORM',
    name: 'PRISM STORM',
    nameZh: '棱镜风暴',
    components: ['PHANTOM_TRIPLE', 'ARC_LIGHTNING'],
    desc: 'Fires +2 extra phantom blades per launch, and phantom blade kills trigger chain lightning.',
    descZh: '每次弹射额外追加 2 道幻影剑气，且幻影刃击杀敌人同样触发连锁电弧。',
    rewardSkinId: 'PRISM_SPECTRUM',
  },
  {
    id: 'SOLAR_FLARE',
    name: 'SOLAR FLARE',
    nameZh: '日冕反冲',
    components: ['AEGIS_REACTOR', 'THERMAL_WAKE'],
    desc: 'Wall bounces while shielded emit a 165px solar blast, and shield breaks ignite a full thermal ring.',
    descZh: '持盾状态下撞墙反弹触发 165px 日冕冲击波，护盾受击反击时引爆 340px 范围并生成环形火阵。',
    rewardSkinId: 'CRIMSON_KATANA',
  },
  {
    id: 'EVENT_HORIZON',
    name: 'EVENT HORIZON',
    nameZh: '视界终结',
    components: ['VOID_VORTEX', 'RAIL_LANCE'],
    desc: 'Black hole implosions fire 4 radial Rail-Lance laser beams in a cross burst upon collapse.',
    descZh: '黑洞坍缩引爆瞬间向四个方向十字齐射贯穿光矛激光束。',
    rewardSkinId: 'CRIMSON_KATANA',
  },
];

export interface UpgradeDef {
  id: string;
  name: string;
  nameZh: string;
  desc: string;
  descZh: string;
  rarity: UpgradeRarity;
  maxStacks: number;
  isRepeatableOverclock?: boolean;
}

export interface PlayerBuildStats {
  focusMax: number;
  focusDrainPerSec: number;
  focusRegenPerSec: number;
  focusOnKill: number;
  dashSpeed: number;
  dashMaxDist: number;
  slashRadius: number;
  recoveryDuration: number;
  previewMaxDist: number;
  previewMaxBounces: number;
  comboPerKill: number;
  multiKillScoreBonus: number;
  maxArmorCharges: number;
  hasAegisBreaker: boolean;
  hasThermalWake: boolean;
  thermalLife: number;
  hasChainOverload: boolean;
  hasSplitPhantom: boolean;
  empBounceRadius: number;
  singularityPullRadius: number;

  // High-impact active skill mechanics
  arcLightningTargets: number;
  orbitalBladeCount: number;
  hasRailLance: boolean;
  railBossDamage: number;
  phantomSideAngles: number[];
  voidVortexRadius: number;
  hasChronoExecution: boolean;
  chronoFreezeDuration: number;
  shieldNovaRadius: number;

  // Upgrade fusion synergies
  hasArcLanceFusion: boolean;
  hasSingularityRicochetFusion: boolean;
  hasChronoBladeFusion: boolean;
  hasPrismStormFusion: boolean;
  hasSolarFlareFusion: boolean;
  hasEventHorizonFusion: boolean;
}

export const UPGRADE_POOL: readonly UpgradeDef[] = [
  {
    id: 'ARC_LIGHTNING',
    name: 'ARC LIGHTNING',
    nameZh: '雷弧连锁',
    desc: 'Slashing an enemy unleashes chain lightning bolts to 2 nearby hostiles (4 at Lv.2), chaining combo.',
    descZh: '斩杀敌人时释放高压电弧，自动劈向周围 2 名敌人（2级增至 4 名）并继承连击倍率。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'ORBITAL_BLADES',
    name: 'ORBITAL SAWBLADES',
    nameZh: '环绕光刃',
    desc: 'Summon 2 spinning plasma blades orbiting you (4 at Lv.2) that shred close foes and break shields.',
    descZh: '召唤 2 把高速旋转的等离子光刃环绕自身（2级增至 4 把），自动绞杀贴身敌人并震碎护盾。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'RAIL_LANCE',
    name: 'RAIL-LANCE BEAM',
    nameZh: '贯穿光矛',
    desc: 'Widen slash hitbox, pierce Aegis/Boss armor for 2x Boss damage (3x at Lv.2), and leave a laser trail.',
    descZh: '斩击宽度大幅提升，无视护盾防御并造成 2 倍首领伤害（2级增至 3 倍），冲刺路径留下激光轨道。',
    rarity: 'OVERCLOCK',
    maxStacks: 2,
  },
  {
    id: 'PHANTOM_TRIPLE',
    name: 'TRI-BLADE VOLLEY',
    nameZh: '三重幻影刃',
    desc: 'Every launch fires 2 angled phantom blades alongside you (4 at Lv.2) that slice and bounce off walls.',
    descZh: '每次弹射额外释放 2 道斜向幻影剑气（2级增至 4 道），同步切割沿途敌人并支持墙壁反弹。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'NOVA_RICOCHET',
    name: 'SUPERNOVA BOUNCE',
    nameZh: '弹射超新星',
    desc: '+1 wall bounce preview, +140px dash range, and wall bounces detonate an EMP blast.',
    descZh: '瞄准线额外预测 1 次墙壁反弹、冲刺距离 +140px，且每次撞墙反弹引爆等离子冲击波。',
    rarity: 'COMMON',
    maxStacks: 3,
  },
  {
    id: 'VOID_VORTEX',
    name: 'GRAVITY SINGULARITY',
    nameZh: '黑洞坍缩',
    desc: 'Ending a dash spawns a 1.3s black hole that pulls enemies inward and implodes on collapse.',
    descZh: '冲刺结束时在落点生成持续 1.3 秒的微型黑洞，牵引周围敌人并在坍缩瞬间引爆粉碎目标。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'CHRONO_EXECUTION',
    name: 'CHRONO OVERCLOCK',
    nameZh: '时停超频',
    desc: 'Multi-kills (x2+ in one dash) trigger a 1.4s global enemy freeze (2.1s at Lv.2) and restore 100% Focus.',
    descZh: '单次冲刺双杀及以上触发 1.4 秒全屏敌军冻结（2级增至 2.1 秒）、回满专注值且击杀额外 +1 连击。',
    rarity: 'OVERCLOCK',
    maxStacks: 2,
  },
  {
    id: 'AEGIS_REACTOR',
    name: 'REACTIVE SHIELD',
    nameZh: '脉冲反击护盾',
    desc: '+1 rechargeable Plasma Shield (recharges every 2 waves). Taking a hit unleashes a 260px EMP blast.',
    descZh: '获得 1 层可充能脉冲护盾（每 2 波自动充能）。抵挡致命伤害时释放 260px 电磁爆炸并恢复 50% 专注。',
    rarity: 'COMMON',
    maxStacks: 2,
  },
  {
    id: 'THERMAL_WAKE',
    name: 'THERMAL AFTERBURN',
    nameZh: '灼热尾迹',
    desc: 'Leave a superheated plasma wake along your dash path (1.6s at Lv.1, 2.4s at Lv.2) that incinerates foes.',
    descZh: '冲刺路径留下高温等离子尾迹（1级持续 1.6 秒，2级增至 2.4 秒），触碰尾迹的普通敌人将被直接焚毁。',
    rarity: 'COMMON',
    maxStacks: 2,
  },
];

export const OVERCLOCK_FALLBACK_POOL: readonly UpgradeDef[] = [
  {
    id: 'OC_SCORE_SURGE',
    name: 'OVERCLOCK BOUNTY',
    nameZh: '超频赏金协议',
    desc: 'Equipped slots maxed! Gain +4,500 Score immediately and restore 100% Focus.',
    descZh: '已装备核心槽位全满！立即获得 +4,500 得分并完全恢复专注能量。',
    rarity: 'OVERCLOCK',
    maxStacks: 99,
    isRepeatableOverclock: true,
  },
  {
    id: 'OC_EMERGENCY_SHIELD',
    name: 'CAPACITOR OVERCHARGE',
    nameZh: '应急护盾充能',
    desc: 'Gain +1 Emergency Plasma Shield charge (up to 3 max) and +2,000 Score.',
    descZh: '获得 +1 层应急等离子护盾（最高 3 层）并奖励 +2,000 得分。',
    rarity: 'OVERCLOCK',
    maxStacks: 99,
    isRepeatableOverclock: true,
  },
  {
    id: 'OC_CHRONO_NOVA',
    name: 'SINGULARITY PULSE',
    nameZh: '全屏时停脉冲',
    desc: 'Freeze all enemies for 2.2s, unleash a 260px shockwave, and gain +2,500 Score.',
    descZh: '冻结全屏敌人 2.2 秒，释放 260px 冲击波，并获得 +2,500 得分。',
    rarity: 'OVERCLOCK',
    maxStacks: 99,
    isRepeatableOverclock: true,
  },
];

export function computeBuildStats(
  ownedUpgrades: ReadonlyMap<string, number>
): PlayerBuildStats {
  const arcRank = ownedUpgrades.get('ARC_LIGHTNING') ?? 0;
  const bladeRank = ownedUpgrades.get('ORBITAL_BLADES') ?? 0;
  const railRank = ownedUpgrades.get('RAIL_LANCE') ?? 0;
  const phantomRank = ownedUpgrades.get('PHANTOM_TRIPLE') ?? 0;
  const novaRank = ownedUpgrades.get('NOVA_RICOCHET') ?? 0;
  const voidRank = ownedUpgrades.get('VOID_VORTEX') ?? 0;
  const chronoRank = ownedUpgrades.get('CHRONO_EXECUTION') ?? 0;
  const shieldRank = ownedUpgrades.get('AEGIS_REACTOR') ?? 0;
  const thermalRank = ownedUpgrades.get('THERMAL_WAKE') ?? 0;

  const hasArcLanceFusion = arcRank > 0 && railRank > 0;
  const hasSingularityRicochetFusion = voidRank > 0 && novaRank > 0;
  const hasChronoBladeFusion = bladeRank > 0 && chronoRank > 0;
  const hasPrismStormFusion = phantomRank > 0 && arcRank > 0;
  const hasSolarFlareFusion = shieldRank > 0 && thermalRank > 0;
  const hasEventHorizonFusion = voidRank > 0 && railRank > 0;

  let phantomSideAngles: number[] = [];
  if (phantomRank >= 2) {
    phantomSideAngles = hasPrismStormFusion
      ? [-36, -24, -12, 12, 24, 36]
      : [-28, -14, 14, 28];
  } else if (phantomRank === 1) {
    phantomSideAngles = hasPrismStormFusion
      ? [-30, -15, 15, 30]
      : [-18, 18];
  }

  return {
    focusMax: 100 + shieldRank * 15,
    focusDrainPerSec: 22,
    focusRegenPerSec: 28,
    focusOnKill: 24 + chronoRank * 8,
    dashSpeed: 1850 + novaRank * 120,
    dashMaxDist: 720 + novaRank * 140,
    slashRadius: railRank >= 2 ? 42 : railRank === 1 ? 36 : 22,
    recoveryDuration: 0.42,
    previewMaxDist: 720 + novaRank * 140,
    previewMaxBounces: 1 + novaRank,
    comboPerKill: 1 + chronoRank,
    multiKillScoreBonus: 0.25 + novaRank * 0.15,
    maxArmorCharges: shieldRank,
    hasAegisBreaker: railRank > 0,
    hasThermalWake: thermalRank > 0,
    thermalLife: thermalRank >= 2 ? 2.4 : 1.6,
    hasChainOverload: false,
    hasSplitPhantom: phantomRank > 0,
    empBounceRadius: novaRank > 0 ? 115 + novaRank * 40 : 0,
    singularityPullRadius: 0,

    // Active skill outputs
    arcLightningTargets: arcRank * 2,
    orbitalBladeCount: bladeRank * 2,
    hasRailLance: railRank > 0,
    railBossDamage: railRank >= 2 ? 3 : railRank === 1 ? 2 : 1,
    phantomSideAngles,
    voidVortexRadius: voidRank > 0 ? 150 + voidRank * 40 : 0,
    hasChronoExecution: chronoRank > 0,
    chronoFreezeDuration: chronoRank >= 2 ? 2.1 : 1.4,
    shieldNovaRadius:
      shieldRank > 0 ? (hasSolarFlareFusion ? 340 : 260) : 0,

    hasArcLanceFusion,
    hasSingularityRicochetFusion,
    hasChronoBladeFusion,
    hasPrismStormFusion,
    hasSolarFlareFusion,
    hasEventHorizonFusion,
  };
}

export function getFusionCompletionsForSkill(
  candidateId: string,
  ownedUpgrades: ReadonlyMap<string, number>
): FusionRecipeDef[] {
  if (ownedUpgrades.has(candidateId)) return [];
  return FUSION_RECIPES.filter((recipe) => {
    const [a, b] = recipe.components;
    if (a === candidateId && (ownedUpgrades.get(b) ?? 0) > 0) return true;
    if (b === candidateId && (ownedUpgrades.get(a) ?? 0) > 0) return true;
    return false;
  });
}

export function rollUpgradeChoices(
  rng: SeededRNG,
  ownedUpgrades: ReadonlyMap<string, number>,
  count = 3
): UpgradeDef[] {
  const slotsFull = ownedUpgrades.size >= MAX_CORE_SLOTS;

  const available = UPGRADE_POOL.filter((u) => {
    const stacks = ownedUpgrades.get(u.id) ?? 0;
    if (stacks >= u.maxStacks) return false;
    if (slotsFull && stacks === 0) return false;
    return true;
  });

  if (available.length === 0) {
    return [...OVERCLOCK_FALLBACK_POOL];
  }
  if (available.length <= count) {
    return [...available];
  }

  const weighted = available.map((def) => {
    let weight =
      def.rarity === 'COMMON' ? 1.35 : def.rarity === 'RARE' ? 1.0 : 0.72;
    const completesFusion =
      getFusionCompletionsForSkill(def.id, ownedUpgrades).length > 0;
    if (completesFusion) {
      weight *= 2.5;
    }
    return { def, weight };
  });

  const picked: UpgradeDef[] = [];
  for (let i = 0; i < count && weighted.length > 0; i++) {
    const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
    let roll = rng.next() * totalWeight;
    let chosenIdx = 0;

    for (let j = 0; j < weighted.length; j++) {
      roll -= weighted[j].weight;
      if (roll <= 0) {
        chosenIdx = j;
        break;
      }
    }

    picked.push(weighted[chosenIdx].def);
    weighted.splice(chosenIdx, 1);
  }

  return picked;
}