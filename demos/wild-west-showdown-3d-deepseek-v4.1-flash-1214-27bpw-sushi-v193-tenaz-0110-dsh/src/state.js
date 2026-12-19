// Pure game-state logic for Wild West Showdown 3D.
// No DOM or Three imports so Node checks can import this module directly.

import { CONFIG } from './config.js';

function roster(opponents) {
  return Array.isArray(opponents) && opponents.length ? opponents : CONFIG.opponents;
}

function opponentDef(opponent, opponents) {
  if (!opponent) return null;
  if (typeof opponent === 'string') {
    return roster(opponents).find((o) => o.id === opponent) || { id: opponent };
  }
  if (opponent.rewardMoney === undefined || opponent.rewardReputation === undefined) {
    const known = roster(opponents).find((o) => o.id === opponent.id);
    if (known) return { ...known, ...opponent };
  }
  return opponent;
}

function isBoss(opponent) {
  return !!(opponent && (opponent.isBoss || opponent.id === CONFIG.progression.bossId));
}

function unlockThreshold(opponent) {
  return Number(opponent && (opponent.unlockReputation ?? opponent.unlockAt)) || 0;
}

export function createState() {
  return {
    money: 0,
    reputation: 0,
    wins: 0,
    losses: 0,
    fastestDuel: null,
    moneyEarned: 0,
    playTime: 0,
    ownedUpgrades: [],
    defeated: [],
    victory: false,
  };
}

export function resetState(state) {
  const fresh = createState();
  if (!state || typeof state !== 'object') return fresh;
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, fresh);
  return state;
}

export function applyReward(state, opponent, duelTimeSec, opponents) {
  const def = opponentDef(opponent, opponents);
  if (!def) return state;
  const money = Number(def.rewardMoney ?? def.money ?? 0) || 0;
  const reputation = Number(def.rewardReputation ?? def.reputation ?? 0) || 0;

  state.money = (state.money || 0) + money;
  state.moneyEarned = (state.moneyEarned || 0) + money;
  state.reputation = (state.reputation || 0) + reputation;
  state.wins = (state.wins || 0) + 1;

  const t = Number(duelTimeSec);
  if (Number.isFinite(t) && t > 0) {
    if (state.fastestDuel == null || t < state.fastestDuel) state.fastestDuel = t;
  }

  if (def.id) {
    if (!Array.isArray(state.defeated)) state.defeated = [];
    if (!state.defeated.includes(def.id)) state.defeated.push(def.id);
  }
  if (isBoss(def)) state.victory = true;
  return state;
}

export function applyDefeat(state, opponent, opponents) {
  const def = opponentDef(opponent, opponents);
  state.losses = (state.losses || 0) + 1;
  const rate = Number(CONFIG.progression.defeatMoneyPenalty) || 0;
  const penalty = Math.min(Math.max(0, state.money || 0), Math.round((state.money || 0) * rate));
  state.money = Math.max(0, (state.money || 0) - penalty);
  // Progress (reputation, wins, defeated, upgrades, victory) is never wiped.
  return state;
}

export function getUnlockedOpponents(state, opponents) {
  const rep = Number(state && state.reputation) || 0;
  return roster(opponents).filter((o) => unlockThreshold(o) <= rep);
}

export function getObjective(state, opponents) {
  if (!state) return CONFIG.hud.defaultObjective;
  if (state.victory) return 'Wild West Champion';

  const list = roster(opponents);
  const rep = Number(state.reputation) || 0;
  const boss = list.find((o) => isBoss(o));

  if (boss && unlockThreshold(boss) <= rep) return 'Final showdown unlocked';

  if (!state.wins && !(state.defeated && state.defeated.length)) {
    return CONFIG.hud.defaultObjective;
  }

  const locked = list
    .filter((o) => unlockThreshold(o) > rep)
    .sort((a, b) => unlockThreshold(a) - unlockThreshold(b));
  if (locked.length) return 'Earn ' + unlockThreshold(locked[0]) + ' Reputation';

  return CONFIG.hud.defaultObjective;
}

export function buyUpgrade(state, upgradeId, upgrades) {
  const catalog = Array.isArray(upgrades) && upgrades.length ? upgrades : CONFIG.upgrades;
  const item = catalog.find((u) => u.id === upgradeId);
  if (!item || !state) return false;
  if (!Array.isArray(state.ownedUpgrades)) state.ownedUpgrades = [];
  if (state.ownedUpgrades.includes(upgradeId)) return false;
  const price = Number(item.price) || 0;
  if ((state.money || 0) < price) return false;
  state.money -= price;
  state.ownedUpgrades.push(upgradeId);
  return true;
}

export function getUpgradeEffects(state, upgrades) {
  const catalog = Array.isArray(upgrades) && upgrades.length ? upgrades : CONFIG.upgrades;
  const out = {};
  const owned = state && Array.isArray(state.ownedUpgrades) ? state.ownedUpgrades : [];
  for (const item of catalog) {
    if (!owned.includes(item.id) || !item.effect) continue;
    for (const [k, v] of Object.entries(item.effect)) {
      if (typeof v === 'number' && typeof out[k] === 'number') out[k] *= v;
      else out[k] = v;
    }
  }
  return out;
}
