// src/systems/upgrades.ts
import type { SeededRNG } from '../core/rng';

export type UpgradeRarity = 'COMMON' | 'RARE' | 'OVERCLOCK';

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
  hasChainOverload: boolean;
  hasSplitPhantom: boolean;
  empBounceRadius: number;
  singularityPullRadius: number;

  // High-impact active skill mechanics
  arcLightningTargets: number;
  orbitalBladeCount: number;
  hasRailLance: boolean;
  phantomSideAngles: number[];
  voidVortexRadius: number;
  hasChronoExecution: boolean;
  shieldNovaRadius: number;

  // Upgrade fusion synergies
  hasArcLanceFusion: boolean;
  hasSingularityRicochetFusion: boolean;
  hasChronoBladeFusion: boolean;
}

export const UPGRADE_POOL: readonly UpgradeDef[] = [
  {
    id: 'ARC_LIGHTNING',
    name: 'ARC LIGHTNING',
    nameZh: '雷弧连锁',
    desc: 'Slashing an enemy unleashes chain lightning bolts to 2 nearby hostiles (4 at Rank 2), executing them and chaining combo.',
    descZh: '斩杀敌人时释放高压电弧，自动劈向周围 2 名敌人（2级增至 4 名）并继承连击倍率。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'ORBITAL_BLADES',
    name: 'ORBITAL SAWBLADES',
    nameZh: '环绕光刃',
    desc: 'Summon 2 spinning plasma blades orbiting you (4 at Rank 2) that shred close enemies and shatter Aegis shields on contact.',
    descZh: '召唤 2 把高速旋转的等离子光刃环绕自身（2级增至 4 把），自动绞杀贴身敌人并震碎金色护盾。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'RAIL_LANCE',
    name: 'RAIL-LANCE BEAM',
    nameZh: '贯穿光矛',
    desc: 'Widen slash hitbox by +65%, pierce straight through Aegis/Boss armor for 2x Boss damage, and leave a lingering laser trail.',
    descZh: '斩击判定宽度提升 65%，无视护盾防御并造成 2 倍首领伤害，同时在冲刺路径留下持续激光轨道。',
    rarity: 'OVERCLOCK',
    maxStacks: 1,
  },
  {
    id: 'PHANTOM_TRIPLE',
    name: 'TRI-BLADE VOLLEY',
    nameZh: '三重幻影刃',
    desc: 'Every launch fires 2 angled phantom blades alongside you (4 blades at Rank 2) that slice enemies and ricochet off walls.',
    descZh: '每次弹射额外释放 2 道斜向幻影剑气（2级增至 4 道），同步切割沿途敌人并支持墙壁反弹。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'NOVA_RICOCHET',
    name: 'SUPERNOVA BOUNCE',
    nameZh: '弹射超新星',
    desc: '+1 extra wall bounce preview, +140px dash range, and every wall bounce detonates a plasma shockwave that vaporizes nearby foes.',
    descZh: '瞄准线额外预测 1 次墙壁反弹、冲刺距离 +140px，且每次撞墙反弹都会引爆等离子冲击波消灭周围敌人。',
    rarity: 'COMMON',
    maxStacks: 3,
  },
  {
    id: 'VOID_VORTEX',
    name: 'GRAVITY SINGULARITY',
    nameZh: '黑洞坍缩',
    desc: 'Ending a dash spawns a 1.3s black hole that pulls enemies inward and implodes on collapse, crushing trapped hostiles.',
    descZh: '冲刺结束时在落点生成持续 1.3 秒的微型黑洞，牵引周围敌人并在坍缩瞬间引爆粉碎范围内目标。',
    rarity: 'RARE',
    maxStacks: 2,
  },
  {
    id: 'CHRONO_EXECUTION',
    name: 'CHRONO OVERCLOCK',
    nameZh: '时停超频',
    desc: 'Multi-kills (x2+ in one dash) trigger a 1.4s global enemy freeze, immediately restore 100% Focus, and grant +1 Combo per kill.',
    descZh: '单次冲刺达成双杀及以上时触发 1.4 秒全屏敌军冻结、立即回满专注能量，且每次击杀额外 +1 连击。',
    rarity: 'OVERCLOCK',
    maxStacks: 1,
  },
  {
    id: 'AEGIS_REACTOR',
    name: 'REACTIVE PLASMA SHIELD',
    nameZh: '脉冲反击护盾',
    desc: '+1 rechargeable Plasma Shield (recharges every 2 waves). Taking a hit unleashes a 260px EMP blast and restores 50% Focus.',
    descZh: '获得 1 层可充能脉冲护盾（每 2 波自动充能）。受击抵挡致命伤害时释放 260px 电磁爆炸并恢复 50% 专注值。',
    rarity: 'COMMON',
    maxStacks: 2,
  },
];

export const OVERCLOCK_FALLBACK_POOL: readonly UpgradeDef[] = [
  {
    id: 'OC_SCORE_SURGE',
    name: 'OVERCLOCK BOUNTY',
    nameZh: '超频赏金协议',
    desc: 'All core skills maxed! Gain +4,500 Score immediately and restore 100% Focus.',
    descZh: '核心技能已全满！立即获得 +4,500 得分并完全恢复专注能量。',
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

  const phantomSideAngles =
    phantomRank >= 2
      ? [-28, -14, 14, 28]
      : phantomRank === 1
        ? [-18, 18]
        : [];

  return {
    focusMax: 100 + shieldRank * 15,
    focusDrainPerSec: 22,
    focusRegenPerSec: 28,
    focusOnKill: 24 + chronoRank * 10,
    dashSpeed: 1850 + novaRank * 120,
    dashMaxDist: 720 + novaRank * 140,
    slashRadius: railRank > 0 ? 36 : 22,
    recoveryDuration: 0.42,
    previewMaxDist: 720 + novaRank * 140,
    previewMaxBounces: 1 + novaRank,
    comboPerKill: 1 + chronoRank,
    multiKillScoreBonus: 0.25 + novaRank * 0.15,
    maxArmorCharges: shieldRank,
    hasAegisBreaker: railRank > 0,
    hasThermalWake: false,
    hasChainOverload: false,
    hasSplitPhantom: phantomRank > 0,
    empBounceRadius: novaRank > 0 ? 115 + novaRank * 40 : 0,
    singularityPullRadius: 0,

    // Active skill outputs
    arcLightningTargets: arcRank * 2,
    orbitalBladeCount: bladeRank * 2,
    hasRailLance: railRank > 0,
    phantomSideAngles,
    voidVortexRadius: voidRank > 0 ? 150 + voidRank * 40 : 0,
    hasChronoExecution: chronoRank > 0,
  shieldNovaRadius: shieldRank > 0 ? 260 : 0,

  hasArcLanceFusion: arcRank > 0 && railRank > 0,
  hasSingularityRicochetFusion: voidRank > 0 && novaRank > 0,
  hasChronoBladeFusion: bladeRank > 0 && chronoRank > 0,
};
}

export function rollUpgradeChoices(
  rng: SeededRNG,
  ownedUpgrades: ReadonlyMap<string, number>,
  count = 3
): UpgradeDef[] {
  const available = UPGRADE_POOL.filter(
    (u) => (ownedUpgrades.get(u.id) ?? 0) < u.maxStacks
  );
  if (available.length === 0) {
    return [...OVERCLOCK_FALLBACK_POOL];
  }
  if (available.length <= count) {
    return [...available];
  }

  const weighted = available.map((def) => {
    const weight =
      def.rarity === 'COMMON' ? 1.35 : def.rarity === 'RARE' ? 1.0 : 0.72;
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