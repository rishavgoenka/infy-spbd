// popup.js — controls the popup UI

(function () {
  'use strict';

  const TARGET_ORIGIN = 'infyspringboard.onwingspan.com';

  let items = [];         // Scanned sidebar items
  let state = null;       // Automation state from background
  let currentTab = null;

  // ─── DOM refs (populated after render) ──────────────────────────────────
  let $body, $dot;

  // ─── Init ────────────────────────────────────────────────────────────────

  async function init() {
    $body = document.getElementById('mainBody');
    $dot = document.getElementById('statusDot');

    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    // Check if on correct site
    if (!tab?.url?.includes(TARGET_ORIGIN)) {
      renderNotOnSite();
      return;
    }

    // Get background state
    chrome.runtime.sendMessage({ action: 'getState' }, (res) => {
      state = res?.state || null;
      if (state?.running) {
        renderRunning();
      } else {
        renderIdle();
      }
    });

    // Listen for state updates
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.action === 'stateUpdate') {
        state = msg.state;
        if (state.running) {
          renderRunning();
        } else if (!state.running && state.startTime) {
          renderDone();
        }
      } else if (msg.action === 'automationDone') {
        renderDone();
      }
    });
  }

  // ─── Renderers ───────────────────────────────────────────────────────────

  function renderNotOnSite() {
    setDot('idle');
    $body.innerHTML = `
      <div class="not-on-site">
        <div class="icon">🎓</div>
        <p>Please navigate to<br>
          <a href="https://infyspringboard.onwingspan.com" target="_blank">Infosys Springboard</a><br>
          and open a course, then come back.
        </p>
      </div>
    `;
  }

  function renderIdle() {
    setDot('idle');

    const skipInteractive = getOpt('skipInteractive', true);
    const skipAlreadyDone = getOpt('skipAlreadyDone', true);

    $body.innerHTML = `
      <div class="scan-section">
        <div class="btn-row">
          <button class="btn btn-secondary" id="btnScan">🔍 Scan Sidebar</button>
        </div>
        <div class="scan-info" id="scanInfo">${items.length > 0 ? `${items.length} items found` : 'Click Scan to read the course sidebar'}</div>
      </div>

      ${items.length > 0 ? renderItemList() : ''}

      <div class="options">
        <div class="options-title">Options</div>
        <label class="option-row">
          <input type="checkbox" id="optSkipInteractive" ${skipInteractive ? 'checked' : ''} />
          Skip quiz / code / tryout sections
        </label>
        <label class="option-row">
          <input type="checkbox" id="optSkipDone" ${skipAlreadyDone ? 'checked' : ''} />
          Skip already-completed items
        </label>
      </div>

      <div class="btn-row">
        <button class="btn btn-primary" id="btnStart" ${items.length === 0 ? 'disabled' : ''}>
          ▶ Start Auto-Complete
        </button>
      </div>
      <div class="info-msg" id="idleMsg">${items.length === 0 ? 'Scan first to see items' : ''}</div>
    `;

    document.getElementById('btnScan').addEventListener('click', doScan);
    document.getElementById('btnStart').addEventListener('click', doStart);
    document.getElementById('optSkipInteractive').addEventListener('change', (e) => saveOpt('skipInteractive', e.target.checked));
    document.getElementById('optSkipDone').addEventListener('change', (e) => saveOpt('skipAlreadyDone', e.target.checked));
  }

  function renderRunning() {
    if (!state) return;
    setDot('running');

    const total = state.items?.length || 0;
    const current = state.currentIndex || 0;
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    const currentItem = state.items?.[state.currentIndex];

    $body.innerHTML = `
      <div class="stats">
        <div class="stat-box total"><div class="val">${total}</div><div class="lbl">Total</div></div>
        <div class="stat-box done"><div class="val">${state.completed || 0}</div><div class="lbl">Done</div></div>
        <div class="stat-box skip"><div class="val">${state.skipped || 0}</div><div class="lbl">Skipped</div></div>
      </div>

      <div class="progress-wrap">
        <div class="progress-label"><span>Progress</span><span>${current} / ${total} (${pct}%)</span></div>
        <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>

      ${currentItem ? `
        <div class="current-item">
          <div class="ci-label">Currently processing</div>
          <div class="ci-title">${esc(currentItem.title)}</div>
          <div class="ci-type">${currentItem.iconType || 'unknown'} · ${currentItem.duration || ''}</div>
        </div>
      ` : ''}

      ${renderRunningItemList()}

      <div class="btn-row">
        <button class="btn btn-danger" id="btnStop">⏹ Stop</button>
      </div>
    `;

    document.getElementById('btnStop').addEventListener('click', doStop);
  }

  function renderDone() {
    setDot('done');
    const total = state?.items?.length || 0;
    const elapsed = state?.startTime ? Math.round((Date.now() - state.startTime) / 1000) : 0;
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;

    $body.innerHTML = `
      <div class="stats">
        <div class="stat-box total"><div class="val">${total}</div><div class="lbl">Total</div></div>
        <div class="stat-box done"><div class="val">${state?.completed || 0}</div><div class="lbl">Marked</div></div>
        <div class="stat-box skip"><div class="val">${state?.skipped || 0}</div><div class="lbl">Skipped</div></div>
      </div>

      <div class="progress-wrap">
        <div class="progress-label"><span>Completed!</span><span>${mins}m ${secs}s</span></div>
        <div class="progress-bar"><div class="progress-fill" style="width:100%"></div></div>
      </div>

      ${state?.errors?.length > 0 ? `<div class="info-msg warn">⚠ ${state.errors.length} error(s) occurred</div>` : ''}

      <div class="info-msg success">✅ Automation finished</div>

      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-secondary" id="btnReset">🔄 Reset</button>
      </div>
    `;

    document.getElementById('btnReset').addEventListener('click', () => {
      items = [];
      state = null;
      renderIdle();
    });
  }

  // ─── Item list render helpers ─────────────────────────────────────────────

  function renderItemList() {
    if (items.length === 0) return '';
    const rows = items.map((item, i) => {
      const statusClass = item.alreadyDone ? 'already' : 'pending';
      const statusIcon = item.alreadyDone ? '✓' : '';
      return `
        <div class="item-row">
          <div class="ir-status ${statusClass}">${statusIcon}</div>
          <span class="ir-title">${esc(item.title)}</span>
          <span class="ir-type">${item.iconType || '?'}</span>
        </div>
      `;
    }).join('');

    return `<div class="item-list-wrap">${rows}</div>`;
  }

  function renderRunningItemList() {
    if (!state?.items) return '';
    const rows = state.items.map((item, i) => {
      let statusClass = 'pending';
      let statusIcon = '';

      if (i < state.currentIndex) {
        statusClass = 'done';
        statusIcon = '✓';
      } else if (i === state.currentIndex) {
        statusClass = 'current';
        statusIcon = '…';
      }

      return `
        <div class="item-row ${i === state.currentIndex ? 'is-current' : ''} ${i < state.currentIndex ? 'is-done' : ''}">
          <div class="ir-status ${statusClass}">${statusIcon}</div>
          <span class="ir-title">${esc(item.title)}</span>
          <span class="ir-type">${item.iconType || '?'}</span>
        </div>
      `;
    }).join('');

    return `<div class="item-list-wrap" id="runList">${rows}</div>`;
  }

  // ─── Actions ─────────────────────────────────────────────────────────────

  async function doScan() {
    const btn = document.getElementById('btnScan');
    const info = document.getElementById('scanInfo');
    btn.disabled = true;
    btn.textContent = '⏳ Scanning…';

    try {
      // Execute scan in the page
      const results = await chrome.tabs.sendMessage(currentTab.id, { action: 'scanItems' });
      items = results?.items || [];
      info.textContent = `Found ${items.length} item(s)`;
      renderIdle(); // re-render with items
    } catch (e) {
      info.textContent = '⚠ Could not scan. Make sure you are on a course page.';
      btn.disabled = false;
      btn.textContent = '🔍 Scan Sidebar';
    }
  }

  async function doStart() {
    if (items.length === 0) return;

    const skipInteractive = getOpt('skipInteractive', true);
    const skipAlreadyDone = getOpt('skipAlreadyDone', true);

    // Filter items based on options
    let toProcess = items.filter(item => {
      if (skipAlreadyDone && item.alreadyDone) return false;
      if (skipInteractive && isInteractiveType(item.iconType)) return false;
      return true;
    });

    if (toProcess.length === 0) {
      document.getElementById('idleMsg').textContent = '⚠ No items to process after filtering.';
      document.getElementById('idleMsg').className = 'info-msg warn';
      return;
    }

    // Mark automation as running in storage (so content.js knows)
    await chrome.storage.local.set({ automationRunning: true, automationTabId: currentTab.id });

    // Tell background to start
    chrome.runtime.sendMessage({
      action: 'startAutomation',
      tabId: currentTab.id,
      items: toProcess
    });

    renderRunning();
  }

  async function doStop() {
    await chrome.storage.local.set({ automationRunning: false });
    chrome.runtime.sendMessage({ action: 'stopAutomation' });
    state = state || {};
    state.running = false;
    renderDone();
  }

  // ─── Utilities ────────────────────────────────────────────────────────────

  function isInteractiveType(type) {
    const interactive = ['quiz', 'assessment', 'exercise', 'tryout', 'practice', 'code', 'canvasjs'];
    return interactive.includes((type || '').toLowerCase());
  }

  function setDot(cls) {
    $dot.className = `status-dot ${cls}`;
  }

  function esc(str) {
    return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function getOpt(key, def) {
    const stored = localStorage.getItem('sba_' + key);
    return stored !== null ? stored === 'true' : def;
  }

  function saveOpt(key, val) {
    localStorage.setItem('sba_' + key, String(val));
  }

  // ─── Start ────────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
})();
