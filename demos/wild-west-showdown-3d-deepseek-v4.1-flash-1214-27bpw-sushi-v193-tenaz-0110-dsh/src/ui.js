// T013 — DOM UI controller: start screen, exploration HUD, challenge prompt,
// duel overlay (opponent, state, reticle, DRAW), reward toast and victory screen.
// All state lives in the DOM; the game/duel modules call these methods.

const DEFAULT_OBJECTIVE = 'Find a gunslinger to challenge';

function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  if (mins > 0) return mins + 'm ' + String(secs).padStart(2, '0') + 's';
  const rounded = Math.round(total * 10) / 10;
  return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + 's';
}

function formatFastest(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) return '—';
  return (Number(seconds) || 0).toFixed(2) + 's';
}

function formatMoney(value) {
  return '$' + Math.round(Number(value) || 0);
}

export function createUI(root = document) {
  const find = (id) =>
    root && typeof root.getElementById === 'function'
      ? root.getElementById(id)
      : root && root.querySelector
        ? root.querySelector('#' + id)
        : null;

  const els = {
    startScreen: find('start-screen'),
    startButton: find('start-button'),
    hud: find('hud'),
    hudMoney: find('hud-money'),
    hudReputation: find('hud-reputation'),
    hudObjective: find('hud-objective'),
    pauseButton: find('pause-button'),
    challengePrompt: find('challenge-prompt'),
    challengeText: find('challenge-text'),
    challengeHint: find('challenge-hint'),
    lockedHint: find('locked-hint'),
    lockedHintText: find('locked-hint-text'),
    lockedHintSub: find('locked-hint-sub'),
    duelOverlay: find('duel-overlay'),
    duelOpponentName: find('duel-opponent-name'),
    duelState: find('duel-state'),
    duelReticle: find('duel-reticle'),
    duelDraw: find('duel-draw'),
    bossIntro: find('boss-intro'),
    bossIntroName: find('boss-intro-name'),
    bossIntroTitle: find('boss-intro-title'),
    bossIntroTagline: find('boss-intro-tagline'),
    rewardToast: find('reward-toast'),
    rewardTitle: find('reward-title'),
    rewardMoney: find('reward-money'),
    rewardReputation: find('reward-reputation'),
    victoryScreen: find('victory-screen'),
    statPlayTime: find('stat-play-time'),
    statDuelsWon: find('stat-duels-won'),
    statDuelsLost: find('stat-duels-lost'),
    statFastestDuel: find('stat-fastest-duel'),
    statMoneyEarned: find('stat-money-earned'),
    playAgainButton: find('play-again-button'),
    pauseOverlay: find('pause-overlay'),
    pauseResumeButton: find('pause-resume-button'),
    storePanel: find('store-panel'),
    storeButton: find('store-button'),
    storeCloseButton: find('store-close-button'),
    storeItems: find('store-items'),
    storeMoney: find('store-money'),
  };

  let rewardTimer = 0;
  let reticleOffset = { x: 0, y: 0 };
  let currentDuel = {
    opponentName: '',
    state: '',
    draw: false,
    reticle: true,
  };

  function setVisible(el, visible) {
    if (!el) return;
    el.classList.toggle('hidden', !visible);
    if (visible) el.removeAttribute('aria-hidden');
    else el.setAttribute('aria-hidden', 'true');
  }

  function isVisible(el) {
    return !!(el && !el.classList.contains('hidden'));
  }

  function updateHUD(state, objective) {
    const s = state || {};
    const obj =
      objective !== undefined && objective !== null
        ? objective
        : s.objective !== undefined && s.objective !== null
          ? s.objective
          : DEFAULT_OBJECTIVE;
    if (els.hudMoney) els.hudMoney.textContent = formatMoney(s.money);
    if (els.hudReputation) els.hudReputation.textContent = String(Math.round(Number(s.reputation) || 0));
    if (els.hudObjective) els.hudObjective.textContent = String(obj);
  }

  function showStart() {
    if (rewardTimer) {
      clearTimeout(rewardTimer);
      rewardTimer = 0;
    }
    setVisible(els.startScreen, true);
    setVisible(els.hud, false);
    setVisible(els.challengePrompt, false);
    setVisible(els.lockedHint, false);
    setVisible(els.duelOverlay, false);
    setVisible(els.bossIntro, false);
    setVisible(els.rewardToast, false);
    setVisible(els.victoryScreen, false);
    setVisible(els.pauseOverlay, false);
    setVisible(els.storePanel, false);
  }

  function hideStart() {
    setVisible(els.startScreen, false);
  }

  function showHUD(state, objective) {
    setVisible(els.hud, true);
    updateHUD(state, objective);
  }

  function showChallengePrompt(name, hint) {
    const label = name === undefined || name === null ? '' : String(name);
    if (els.challengeText) els.challengeText.textContent = 'Challenge ' + label + '?';
    if (els.challengeHint) els.challengeHint.textContent = hint || 'Press E to duel';
    setVisible(els.challengePrompt, true);
  }

  function hideChallengePrompt() {
    setVisible(els.challengePrompt, false);
  }

  function showLockedHint(name, unlockReputation) {
    const label = name === undefined || name === null ? 'This gunslinger' : String(name);
    const rep = Math.max(0, Math.round(Number(unlockReputation) || 0));
    if (els.lockedHintText) els.lockedHintText.textContent = label + ' is locked';
    if (els.lockedHintSub) els.lockedHintSub.textContent = 'Earn ' + rep + ' Reputation to challenge';
    setVisible(els.lockedHint, true);
  }

  function hideLockedHint() {
    setVisible(els.lockedHint, false);
  }

  function applyDuel() {
    if (els.duelOpponentName) els.duelOpponentName.textContent = currentDuel.opponentName || '—';
    if (els.duelState) els.duelState.textContent = currentDuel.state || '';
    setVisible(els.duelReticle, currentDuel.reticle);
    if (els.duelReticle) {
      els.duelReticle.style.transform =
        'translate(' + reticleOffset.x.toFixed(1) + 'px, ' + reticleOffset.y.toFixed(1) + 'px)';
    }
    setVisible(els.duelDraw, currentDuel.draw);
    if (els.duelOverlay) els.duelOverlay.classList.toggle('is-draw', currentDuel.draw);
  }

  // T018: move the reticle with the player's aim offset (pixels) so touch and
  // desktop aim drags are visible on screen.
  function setReticleOffset(x, y) {
    reticleOffset = { x: Number(x) || 0, y: Number(y) || 0 };
    if (els.duelReticle) {
      els.duelReticle.style.transform =
        'translate(' + reticleOffset.x.toFixed(1) + 'px, ' + reticleOffset.y.toFixed(1) + 'px)';
    }
  }

  function getReticleOffset() {
    return { x: reticleOffset.x, y: reticleOffset.y };
  }

  function showDuel(info = {}) {
    const data = info || {};
    currentDuel = {
      opponentName:
        data.opponentName !== undefined && data.opponentName !== null
          ? String(data.opponentName)
          : currentDuel.opponentName || '',
      state:
        data.state !== undefined && data.state !== null ? String(data.state) : currentDuel.state || '',
      draw: !!data.draw,
      reticle: data.reticle === undefined ? true : !!data.reticle,
    };
    setVisible(els.hud, false);
    setVisible(els.challengePrompt, false);
    setVisible(els.lockedHint, false);
    setVisible(els.rewardToast, false);
    setVisible(els.duelOverlay, true);
    applyDuel();
  }

  function updateDuel(patch) {
    const data = typeof patch === 'string' ? { state: patch } : patch || {};
    if (data.opponentName !== undefined && data.opponentName !== null) {
      currentDuel.opponentName = String(data.opponentName);
    }
    if (data.state !== undefined && data.state !== null) currentDuel.state = String(data.state);
    if (data.draw !== undefined) currentDuel.draw = !!data.draw;
    if (data.reticle !== undefined) currentDuel.reticle = !!data.reticle;
    if (currentDuel.draw && data.state === undefined && !currentDuel.state) {
      currentDuel.state = 'DRAW!';
    }
    applyDuel();
  }

  function hideDuel() {
    setVisible(els.duelOverlay, false);
    if (els.duelOverlay) els.duelOverlay.classList.remove('is-draw');
    currentDuel.draw = false;
    const startHidden = !isVisible(els.startScreen);
    const victoryHidden = !isVisible(els.victoryScreen);
    const pauseHidden = !isVisible(els.pauseOverlay);
    if (startHidden && victoryHidden && pauseHidden) setVisible(els.hud, true);
  }

  function showBossIntro(info = {}) {
    const data = info || {};
    if (els.bossIntroName) els.bossIntroName.textContent = data.name || 'Final Gunslinger';
    if (els.bossIntroTitle) els.bossIntroTitle.textContent = data.title || 'The Final Gunslinger';
    if (els.bossIntroTagline) els.bossIntroTagline.textContent = data.tagline || '';
    setVisible(els.hud, false);
    setVisible(els.challengePrompt, false);
    setVisible(els.lockedHint, false);
    setVisible(els.duelOverlay, false);
    setVisible(els.rewardToast, false);
    setVisible(els.bossIntro, true);
  }

  function hideBossIntro() {
    setVisible(els.bossIntro, false);
  }

  function hideReward() {
    if (rewardTimer) {
      clearTimeout(rewardTimer);
      rewardTimer = 0;
    }
    setVisible(els.rewardToast, false);
  }

  function showReward(reward = {}) {
    const data = reward || {};
    if (els.rewardTitle) els.rewardTitle.textContent = data.title || 'Reward';
    if (els.rewardMoney) els.rewardMoney.textContent = '+$' + Math.round(Number(data.money) || 0);
    if (els.rewardReputation) {
      els.rewardReputation.textContent = '+' + Math.round(Number(data.reputation) || 0) + ' Reputation';
    }
    setVisible(els.rewardToast, true);
    if (rewardTimer) clearTimeout(rewardTimer);
    rewardTimer = setTimeout(() => {
      rewardTimer = 0;
      setVisible(els.rewardToast, false);
    }, 3200);
  }

  function showVictory(stats = {}) {
    const s = stats || {};
    const playTime = s.totalPlayTime !== undefined ? s.totalPlayTime : s.playTime !== undefined ? s.playTime : 0;
    const wins = s.duelsWon !== undefined ? s.duelsWon : s.wins !== undefined ? s.wins : 0;
    const losses = s.duelsLost !== undefined ? s.duelsLost : s.losses !== undefined ? s.losses : 0;
    const fastest = s.fastestDuel !== undefined ? s.fastestDuel : s.fastest !== undefined ? s.fastest : null;
    const money = s.moneyEarned !== undefined ? s.moneyEarned : s.money !== undefined ? s.money : 0;

    if (els.statPlayTime) els.statPlayTime.textContent = formatDuration(playTime);
    if (els.statDuelsWon) els.statDuelsWon.textContent = String(Math.round(Number(wins) || 0));
    if (els.statDuelsLost) els.statDuelsLost.textContent = String(Math.round(Number(losses) || 0));
    if (els.statFastestDuel) els.statFastestDuel.textContent = formatFastest(fastest);
    if (els.statMoneyEarned) els.statMoneyEarned.textContent = formatMoney(money);

    setVisible(els.hud, false);
    setVisible(els.duelOverlay, false);
    setVisible(els.bossIntro, false);
    setVisible(els.challengePrompt, false);
    setVisible(els.lockedHint, false);
    setVisible(els.rewardToast, false);
    setVisible(els.pauseOverlay, false);
    setVisible(els.storePanel, false);
    setVisible(els.victoryScreen, true);
  }

  function hideVictory() {
    setVisible(els.victoryScreen, false);
  }

  function showPause() {
    setVisible(els.pauseOverlay, true);
  }

  function hidePause() {
    setVisible(els.pauseOverlay, false);
  }

  function showStore() {
    setVisible(els.storePanel, true);
  }

  function hideStore() {
    setVisible(els.storePanel, false);
  }

  function hideAll() {
    if (rewardTimer) {
      clearTimeout(rewardTimer);
      rewardTimer = 0;
    }
    setVisible(els.startScreen, false);
    setVisible(els.hud, false);
    setVisible(els.challengePrompt, false);
    setVisible(els.lockedHint, false);
    setVisible(els.duelOverlay, false);
    setVisible(els.bossIntro, false);
    setVisible(els.rewardToast, false);
    setVisible(els.victoryScreen, false);
    setVisible(els.pauseOverlay, false);
    setVisible(els.storePanel, false);
  }

  function listen(el, event, cb) {
    if (!el || typeof cb !== 'function') return () => {};
    const handler = (ev) => cb(ev);
    el.addEventListener(event, handler);
    return () => el.removeEventListener(event, handler);
  }

  function onStart(cb) {
    return listen(els.startButton, 'click', cb);
  }

  function onPlayAgain(cb) {
    return listen(els.playAgainButton, 'click', cb);
  }

  function onStore(cb) {
    const offButton = listen(els.storeButton, 'click', cb);
    const offClose = listen(els.storeCloseButton, 'click', cb);
    return () => {
      offButton();
      offClose();
    };
  }

  function onPause(cb) {
    return listen(els.pauseButton, 'click', cb);
  }

  function onResume(cb) {
    return listen(els.pauseResumeButton, 'click', cb);
  }

  return {
    elements: els,
    showStart,
    hideStart,
    showHUD,
    updateHUD,
    showChallengePrompt,
    hideChallengePrompt,
    showLockedHint,
    hideLockedHint,
    showDuel,
    updateDuel,
    setReticleOffset,
    getReticleOffset,
    hideDuel,
    showBossIntro,
    hideBossIntro,
    showReward,
    hideReward,
    showVictory,
    hideVictory,
    showPause,
    hidePause,
    showStore,
    hideStore,
    hideAll,
    onStart,
    onPlayAgain,
    onStore,
    onPause,
    onResume,
  };
}

// Convenience wrappers around a lazily created default UI (for callers that do
// not want to construct their own controller).
let defaultUI = null;
function getDefaultUI() {
  if (!defaultUI && typeof document !== 'undefined') defaultUI = createUI(document);
  return defaultUI;
}

export function showStart(...args) {
  return getDefaultUI().showStart(...args);
}
export function hideStart(...args) {
  return getDefaultUI().hideStart(...args);
}
export function showHUD(...args) {
  return getDefaultUI().showHUD(...args);
}
export function updateHUD(...args) {
  return getDefaultUI().updateHUD(...args);
}
export function showChallengePrompt(...args) {
  return getDefaultUI().showChallengePrompt(...args);
}
export function hideChallengePrompt(...args) {
  return getDefaultUI().hideChallengePrompt(...args);
}
export function showLockedHint(...args) {
  return getDefaultUI().showLockedHint(...args);
}
export function hideLockedHint(...args) {
  return getDefaultUI().hideLockedHint(...args);
}
export function showDuel(...args) {
  return getDefaultUI().showDuel(...args);
}
export function updateDuel(...args) {
  return getDefaultUI().updateDuel(...args);
}
export function hideDuel(...args) {
  return getDefaultUI().hideDuel(...args);
}
export function showReward(...args) {
  return getDefaultUI().showReward(...args);
}
export function hideReward(...args) {
  return getDefaultUI().hideReward(...args);
}
export function showVictory(...args) {
  return getDefaultUI().showVictory(...args);
}
export function hideVictory(...args) {
  return getDefaultUI().hideVictory(...args);
}
export function hideAll(...args) {
  return getDefaultUI().hideAll(...args);
}

export default createUI;
