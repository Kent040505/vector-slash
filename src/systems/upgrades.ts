// src/systems/upgrades.ts
import type { SeededRNG } from '../core/rng';

export type UpgradeRarity = 'COMMON' | 'RARE' | 'OVERCLOCK';

export interface UpgradeDef {
  id: string;
  name: string;
  rarity: UpgradeRarity;
  desc: string;
  maxStacks: number;
}

export interface PlayerBuildStats {
  dashSpeed: number;
  dashMaxDist: number;
  previewMaxDist: number;
  previewMaxBounces: number;
  slashRadius: number;
  focusMax: number;
  focusDrainPerSec: number;
  focusRegenPerSec: number;
  focusOnKill: number;
  recoveryDuration: number;
  comboPerKill: number;
  multiKillScoreBonus: number;

  // Triggered combat modules
  empBounceRadius: number;
  hasThermalWake: boolean;
  maxArmorCharges: number;
  hasChainOverload: boolean;
  hasSplitPhantom: boolean;
  hasAegisBreaker: boolean;
  singularityPullRadius: number;
}

export const UPGRADE_POOL: readonly UpgradeDef[] = [
  // COMMON (5)
  {
    id: 'HYPER_COIL',
    name: 'HYPER COIL',
    rarity: 'COMMON',
    desc: '+16% dash speed and +14% maximum slash distance.',
    maxStacks: 4,
  },
  {
    id: 'CAPACITOR_CELL',
    name: 'CAPACITOR CELL',
    rarity: 'COMMON',
    desc: '+30 max Focus capacity and +25% passive Focus regeneration.',
    maxStacks: 4,
  },
  {
    id: 'RAZOR_EDGE',
    name: 'RAZOR EDGE',
    rarity: 'COMMON',
    desc: '+22% blade slash hit width without enlarging your hurtbox.',
    maxStacks: 3,
  },
  {
    id: 'KINETIC_SIPHON',
    name: 'KINETIC SIPHON',
    rarity: 'COMMON',
    desc: 'Restore +12 additional Focus on every enemy sliced.',
    maxStacks: 3,
  },
  {
    id: 'SWIFT_RECOVERY',
    name: 'SWIFT RECOVERY',
    rarity: 'COMMON',
    desc: 'Reduce whiff recovery vulnerability window by 35%.',
    maxStacks: 2,
  },

  // RARE (5)
  {
    id: 'PRISM_OPTICS',
    name: 'PRISM OPTICS',
    rarity: 'RARE',
    desc: '+1 extra trajectory bounce preview and +90px range.',
    maxStacks: 2,
  },
  {
    id: 'EMP_RICOCHET',
    name: 'EMP RICOCHET',
    rarity: 'RARE',
    desc: 'Wall bounces emit a 150px shockwave that destroys nearby foes and disrupts Snipers.',
    maxStacks: 2,
  },
  {
    id: 'THERMAL_WAKE',
    name: 'THERMAL WAKE',
    rarity: 'RARE',
    desc: 'Dashing leaves a 1.6s plasma wake that incinerates enemies crossing it.',
    maxStacks: 1,
  },
  {
    id: 'PLATED_HULL',
    name: 'PLATED HULL',
    rarity: 'RARE',
    desc: '+1 Armor Shield charge (absorbs 1 fatal hit; recharges every 3 waves).',
    maxStacks: 2,
  },
  {
    id: 'CHAIN_OVERLOAD',
    name: 'CHAIN OVERLOAD',
    rarity: 'RARE',
    desc: 'Multi-kills (2+ in one dash) trigger a 115px blast and +50% score.',
    maxStacks: 1,
  },

  // OVERCLOCK (5)
  {
    id: 'SPLIT_PHANTOM',
    name: 'SPLIT PHANTOM',
    rarity: 'OVERCLOCK',
    desc: 'Every dash fires a mirrored phantom slash at +20° that slices targets.',
    maxStacks: 1,
  },
  {
    id: 'CHRONO_LEECH',
    name: 'CHRONO LEECH',
    rarity: 'OVERCLOCK',
    desc: 'Aiming drains 45% less Focus, and every kill grants +2 Combo stacks.',
    maxStacks: 1,
  },
  {
    id: 'AEGIS_BREAKER',
    name: 'AEGIS BREAKER',
    rarity: 'OVERCLOCK',
    desc: 'Dashes pierce straight through Aegis shields for an instant 1-hit kill.',
    maxStacks: 1,
  },
  {
    id: 'SINGULARITY_DASH',
    name: 'SINGULARITY DASH',
    rarity: 'OVERCLOCK',
    desc: 'Dash endpoints pull enemies within 210px inward for easy chain kills.',
    maxStacks: 1,
  },
  {
    id: 'OVERDRIVE_CORE',
    name: 'OVERDRIVE CORE',
    rarity: 'OVERCLOCK',
    desc: '+30% dash speed, +22% range, and full Focus refill on wave clear.',
    maxStacks: 1,
  },
];

export function rollUpgradeChoices(
  rng: SeededRNG,
  owned: ReadonlyMap<string, number>,
  count = 3
): UpgradeDef[] {
  const eligible = UPGRADE_POOL.filter(
    (u) => (owned.get(u.id) ?? 0) < u.maxStacks
  );
  if (eligible.length <= count) {
    return [...eligible];
  }

  const chosen: UpgradeDef[] = [];
  const pool = [...eligible];

  while (chosen.length < count && pool.length > 0) {
    const weights = pool.map((u) =>
      u.rarity === 'COMMON' ? 55 : u.rarity === 'RARE' ? 32 : 13
    );
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);
    let roll = rng.next() * totalWeight;
    let pickedIndex = 0;

    for (let i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll <= 0) {
        pickedIndex = i;
        break;
      }
    }

    chosen.push(pool[pickedIndex]);
    pool.splice(pickedIndex, 1);
  }

  return chosen;
}

export function computeBuildStats(
  owned: ReadonlyMap<string, number>
): PlayerBuildStats {
  const stacks = (id: string) => owned.get(id) ?? 0;

  const hyper = stacks('HYPER_COIL');
  const cap = stacks('CAPACITOR_CELL');
  const razor = stacks('RAZOR_EDGE');
  const siphon = stacks('KINETIC_SIPHON');
  const swift = stacks('SWIFT_RECOVERY');
  const prism = stacks('PRISM_OPTICS');
  const emp = stacks('EMP_RICOCHET');
  const plated = stacks('PLATED_HULL');
  const overdrive = stacks('OVERDRIVE_CORE');
  const chrono = stacks('CHRONO_LEECH');

  const speedMult = 1 + hyper * 0.16 + overdrive * 0.3;
  const distMult = 1 + hyper * 0.14 + overdrive * 0.22;
  const baseDist = 580 * distMult + prism * 90;

  return {
    dashSpeed: 2300 * speedMult,
    dashMaxDist: baseDist,
    previewMaxDist: baseDist,
    previewMaxBounces: 1 + prism,
    slashRadius: 16 * (1 + razor * 0.22),
    focusMax: 100 + cap * 30,
    focusDrainPerSec: 40 * (chrono > 0 ? 0.55 : 1),
    focusRegenPerSec: 30 * (1 + cap * 0.25),
    focusOnKill: 18 + siphon * 12,
    recoveryDuration: 0.42 * Math.pow(0.65, swift),
    comboPerKill: 1 + chrono,
    multiKillScoreBonus: stacks('CHAIN_OVERLOAD') > 0 ? 0.5 : 0,

    empBounceRadius: emp > 0 ? 150 + (emp - 1) * 45 : 0,
    hasThermalWake: stacks('THERMAL_WAKE') > 0,
    maxArmorCharges: plated,
    hasChainOverload: stacks('CHAIN_OVERLOAD') > 0,
    hasSplitPhantom: stacks('SPLIT_PHANTOM') > 0,
    hasAegisBreaker: stacks('AEGIS_BREAKER') > 0,
    singularityPullRadius: stacks('SINGULARITY_DASH') > 0 ? 210 : 0,
  };
}