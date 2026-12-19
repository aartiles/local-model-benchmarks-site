// T016 — General Store: catalog listing, purchases and upgrade effects.
// Pure logic lives in src/state.js (buyUpgrade/getUpgradeEffects); this module
// owns the store panel rendering and the open/close/buy API used by the game.

import { CONFIG } from './config.js';
import { buyUpgrade, getUpgradeEffects } from './state.js';

function formatMoney(value) {
  return '$' + Math.round(Number(value) || 0);
}

function describeItem(item) {
  const effect = item.effect || {};
  if (item.kind === 'aim') {
    const pct = Math.round(((Number(effect.aimSensitivity) || 1) - 1) * 100);
    return pct > 0 ? 'Faster aim movement (+' + pct + '%)' : 'Faster aim movement';
  }
  if (item.kind === 'accuracy') {
    const pct = Math.round(((Number(effect.hitTolerance) || 1) - 1) * 100);
    return pct > 0 ? 'Slightly better accuracy (+' + pct + '% hit tolerance)' : 'Slightly better accuracy';
  }
  if (effect.hat) return 'Cosmetic: fancy hat';
  if (effect.outfit) return 'Cosmetic: dapper outfit';
  if (effect.revolver) return 'Cosmetic: silver revolver';
  return 'Cosmetic';
}

export function createStore({
  state,
  config = CONFIG,
  ui = null,
  audio = null,
  root = null,
  onChange = null,
} = {}) {
  const catalog =
    Array.isArray(config && config.upgrades) && config.upgrades.length
      ? config.upgrades
      : CONFIG.upgrades;
  const doc = root || (typeof document !== 'undefined' ? document : null);
  const find = (id) => {
    if (!doc) return null;
    if (typeof doc.getElementById === 'function') return doc.getElementById(id);
    if (typeof doc.querySelector === 'function') return doc.querySelector('#' + id);
    return null;
  };

  const els = {
    panel: find('store-panel'),
    items: find('store-items'),
    money: find('store-money'),
    closeButton: find('store-close-button'),
    button: find('store-button'),
  };

  let isOpen = false;
  let lastMessage = '';
  let listenersAttached = false;
  let keydownHandler = null;
  let closeHandler = null;
  let buttonHandler = null;

  function getItems() {
    const owned = state && Array.isArray(state.ownedUpgrades) ? state.ownedUpgrades : [];
    const money = Number(state && state.money) || 0;
    return catalog.map((item) => {
      const price = Number(item.price) || 0;
      const isOwned = owned.includes(item.id);
      return {
        id: item.id,
        name: item.name || item.id,
        price,
        kind: item.kind || 'cosmetic',
        description: describeItem(item),
        effect: item.effect ? { ...item.effect } : {},
        owned: isOwned,
        affordable: money >= price,
        canBuy: !isOwned && money >= price,
      };
    });
  }

  function getEffects() {
    return getUpgradeEffects(state, catalog);
  }

  function notify() {
    if (typeof onChange === 'function') {
      try {
        onChange(getEffects());
      } catch (_) {}
    }
  }

  function playSound(name) {
    if (audio && typeof audio.play === 'function') {
      try {
        audio.play(name);
      } catch (_) {}
    }
  }

  function render() {
    const items = getItems();
    const money = Number(state && state.money) || 0;
    if (els.money) els.money.textContent = formatMoney(money);
    if (els.items && doc && typeof doc.createElement === 'function') {
      while (els.items.firstChild) els.items.removeChild(els.items.firstChild);
      for (const item of items) {
        const row = doc.createElement('div');
        row.className =
          'store-item' +
          (item.owned ? ' is-owned' : '') +
          (item.canBuy ? ' is-affordable' : '');
        row.dataset.id = item.id;
        row.dataset.owned = item.owned ? 'true' : 'false';
        row.dataset.affordable = item.affordable ? 'true' : 'false';

        const info = doc.createElement('div');
        info.className = 'store-item-info';
        const name = doc.createElement('span');
        name.className = 'store-item-name';
        name.textContent = item.name;
        const desc = doc.createElement('span');
        desc.className = 'store-item-desc';
        desc.textContent = item.description;
        info.appendChild(name);
        info.appendChild(desc);

        const buyButton = doc.createElement('button');
        buyButton.type = 'button';
        buyButton.className = 'store-buy-button';
        buyButton.dataset.id = item.id;
        if (item.owned) {
          buyButton.textContent = 'OWNED';
          buyButton.disabled = true;
          buyButton.classList.add('is-owned');
        } else if (item.affordable) {
          buyButton.textContent = 'BUY ' + formatMoney(item.price);
        } else {
          buyButton.textContent = formatMoney(item.price) + ' — NEED MORE';
          buyButton.disabled = true;
          buyButton.classList.add('is-locked');
        }
        buyButton.addEventListener('click', () => buyItem(item.id));

        row.appendChild(info);
        row.appendChild(buyButton);
        els.items.appendChild(row);
      }
    }
    if (els.panel) els.panel.dataset.open = isOpen ? 'true' : 'false';
  }

  function buyItem(id) {
    const item = catalog.find((u) => u.id === id);
    if (!item) {
      lastMessage = 'Unknown item';
      render();
      return false;
    }
    if (state && Array.isArray(state.ownedUpgrades) && state.ownedUpgrades.includes(id)) {
      lastMessage = 'Already owned';
      render();
      return false;
    }
    const price = Number(item.price) || 0;
    const money = Number(state && state.money) || 0;
    if (money < price) {
      lastMessage = 'Not enough money';
      render();
      return false;
    }
    const ok = buyUpgrade(state, id, catalog);
    if (!ok) {
      lastMessage = 'Purchase failed';
      render();
      return false;
    }
    lastMessage = 'Purchased ' + (item.name || id);
    notify();
    playSound('reward');
    render();
    return true;
  }

  function open() {
    isOpen = true;
    attach();
    render();
    if (ui && typeof ui.showStore === 'function') ui.showStore();
    else if (els.panel) els.panel.classList.remove('hidden');
    return true;
  }

  function close() {
    isOpen = false;
    if (ui && typeof ui.hideStore === 'function') ui.hideStore();
    else if (els.panel) els.panel.classList.add('hidden');
    return false;
  }

  function toggle() {
    if (isOpen) {
      close();
      return false;
    }
    open();
    return true;
  }

  function onKeyDown(ev) {
    if (!ev) return;
    const key = ev.key || '';
    const code = ev.code || '';
    if (key !== 'b' && key !== 'B' && code !== 'KeyB') return;
    const tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea') return;
    // Only toggle from exploration; start screen, duels and victory keep
    // their own flow (T025 wires the full pause/store integration).
    if (state && state.phase && state.phase !== 'exploring') return;
    toggle();
  }

  function attach() {
    if (listenersAttached) return;
    listenersAttached = true;
    if (els.closeButton) {
      closeHandler = () => close();
      els.closeButton.addEventListener('click', closeHandler);
    }
    if (els.button) {
      buttonHandler = () => toggle();
      els.button.addEventListener('click', buttonHandler);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      keydownHandler = onKeyDown;
      window.addEventListener('keydown', keydownHandler);
    }
  }

  // Remove every listener this store owns; safe to call more than once.
  function dispose() {
    if (!listenersAttached) return;
    listenersAttached = false;
    if (els.closeButton && closeHandler) els.closeButton.removeEventListener('click', closeHandler);
    if (els.button && buttonHandler) els.button.removeEventListener('click', buttonHandler);
    if (keydownHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', keydownHandler);
    }
    closeHandler = null;
    buttonHandler = null;
    keydownHandler = null;
  }

  attach();
  render();

  return {
    open,
    close,
    toggle,
    buy: buyItem,
    getEffects,
    getItems,
    isOpen: () => isOpen,
    getLastMessage: () => lastMessage,
    render,
    dispose,
    elements: els,
  };
}

export default createStore;
