// Popup controller. Automation is run by content.js in the active Springboard tab.
(function () {
  'use strict';

  const DOMAIN = 'infyspringboard.onwingspan.com';

  let $body;
  let $dot;
  let tab = null;
  let items = [];
  let runState = null;

  async function init() {
    $body = document.getElementById('body') || document.getElementById('mainBody');
    $dot = document.getElementById('dot') || document.getElementById('statusDot');

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = activeTab;

    if (!tab?.url?.includes(DOMAIN)) {
      renderWrongSite();
      return;
    }

    const alive = await pingContent();
    if (!alive) {
      renderNotReady();
      return;
    }

    const stored = await chrome.storage.local.get(['sbaRunning', 'sbaRunState']);
    if (stored.sbaRunning && stored.sbaRunState) {
      runState = stored.sbaRunState;
      renderRunning();
    } else {
      renderIdle();
    }

    chrome.runtime.onMessage.addListener(handleMessage);
  }

  function handleMessage(msg) {
    if (msg.action === 'progressUpdate') {
      runState = msg;
      chrome.storage.local.set({ sbaRunState: runState });
      renderRunning();
    } else if (msg.action === 'automationFinished') {
      runState = { ...(runState || {}), ...msg, finished: true };
      chrome.storage.local.set({ sbaRunning: false, sbaRunState: runState });
      renderDone();
    }
  }

  function pingContent() {
    return new Promise(resolve => {
      chrome.tabs.sendMessage(tab.id, { action: 'ping' }, response => {
        resolve(!chrome.runtime.lastError && response?.ok);
      });
    });
  }

  function getOpt(key, defaultValue) {
    const value = localStorage.getItem('sba_' + key);
    return value !== null ? value === 'true' : defaultValue;
  }

  function setOpt(key, value) {
    localStorage.setItem('sba_' + key, String(value));
  }

  function renderWrongSite() {
    setDot('dot-idle');
    $body.innerHTML = `
      <div class="nosite">
        <div class="ico">⚡</div>
        <p>Open a course on<br>
          <a href="https://infyspringboard.onwingspan.com" target="_blank">Infosys Springboard</a><br>
          then come back here.
        </p>
      </div>`;
  }

  function renderNotReady() {
    setDot('dot-idle');
    $body.innerHTML = `
      <div class="nosite">
        <div class="ico">⏳</div>
        <p>Page is still loading.<br>Refresh the course page or reopen this popup.</p>
      </div>`;
  }

  function renderIdle() {
    setDot('dot-idle');
    const skipInteractive = getOpt('skipInteractive', true);
    const skipDone = getOpt('skipDone', true);
    const leafItems = items.filter(item => !item.folder);
    const doneCount = leafItems.filter(item => item.alreadyDone).length;

    $body.innerHTML = `
      <div class="scan-sec">
        <div class="btn-row">
          <button class="btn btn-secondary" id="btnScan">Scan Sidebar</button>
        </div>
        <div class="scan-note" id="scanNote">
          ${items.length > 0 ? `${leafItems.length} items found (${doneCount} already done)` : 'Scan the sidebar to see all sections'}
        </div>
      </div>

      ${items.length > 0 ? buildItemList(items) : ''}

      <div class="opts">
        <div class="opts-hdr">Options</div>
        <label class="opt-row">
          <input type="checkbox" id="optSkipInteractive" ${skipInteractive ? 'checked' : ''}/>
          Skip quiz / assessment / code / tryout / canvas
        </label>
        <label class="opt-row">
          <input type="checkbox" id="optSkipDone" ${skipDone ? 'checked' : ''}/>
          Skip already-completed items
        </label>
      </div>

      ${items.length > 0 ? `
        <div class="mark-row">
          <button class="btn btn-secondary" id="btnMarkCur">Mark Current Page Only</button>
        </div>
      ` : ''}

      <div class="btn-row">
        <button class="btn btn-primary" id="btnStart" ${items.length === 0 ? 'disabled' : ''}>
          Start Auto-Complete
        </button>
      </div>
      <div class="info" id="idleInfo">${items.length === 0 ? 'Scan first' : ''}</div>
    `;

    document.getElementById('btnScan')?.addEventListener('click', doScan);
    document.getElementById('btnStart')?.addEventListener('click', doStart);
    document.getElementById('btnMarkCur')?.addEventListener('click', doMarkCurrent);
    document.getElementById('optSkipInteractive')?.addEventListener('change', event => setOpt('skipInteractive', event.target.checked));
    document.getElementById('optSkipDone')?.addEventListener('change', event => setOpt('skipDone', event.target.checked));
  }

  function renderRunning() {
    if (!runState) return;
    setDot('dot-run');

    const total = runState.total || 0;
    const current = runState.current || 0;
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    const curItem = runState.item;

    $body.innerHTML = `
      <div class="stats">
        <div class="sbox st"><div class="v">${total}</div><div class="l">Total</div></div>
        <div class="sbox sd"><div class="v">${runState.completed || 0}</div><div class="l">Done</div></div>
        <div class="sbox ss"><div class="v">${runState.skipped || 0}</div><div class="l">Skipped</div></div>
      </div>

      <div class="prog-wrap">
        <div class="prog-lbl"><span>Progress</span><span>${current} / ${total} - ${pct}%</span></div>
        <div class="prog-bar"><div class="prog-fill" style="width:${pct}%"></div></div>
      </div>

      ${curItem ? `
        <div class="cur-box">
          <div class="cur-lbl">Currently processing</div>
          <div class="cur-title">${esc(curItem.title)}</div>
          <div class="cur-meta">${curItem.iconType || 'unknown'} · ${curItem.duration || ''}</div>
        </div>` : ''}

      ${runState.items ? buildRunningList(runState.items, current) : ''}

      <div class="btn-row">
        <button class="btn btn-danger" id="btnStop">Stop</button>
      </div>
    `;

    document.getElementById('btnStop')?.addEventListener('click', doStop);

    const runList = document.getElementById('runList');
    const currentRow = runList?.querySelector('.is-cur');
    currentRow?.scrollIntoView({ block: 'nearest' });
  }

  function renderDone() {
    setDot('dot-done');
    const state = runState || {};

    $body.innerHTML = `
      <div class="stats">
        <div class="sbox st"><div class="v">${state.total || 0}</div><div class="l">Total</div></div>
        <div class="sbox sd"><div class="v">${state.completed || 0}</div><div class="l">Done</div></div>
        <div class="sbox ss"><div class="v">${state.skipped || 0}</div><div class="l">Skipped</div></div>
      </div>
      <div class="prog-wrap">
        <div class="prog-lbl"><span>Finished</span><span>${state.errors || 0} error(s)</span></div>
        <div class="prog-bar"><div class="prog-fill" style="width:100%"></div></div>
      </div>
      <div class="info ok">Automation complete</div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-secondary" id="btnReset">New Run</button>
      </div>`;

    document.getElementById('btnReset')?.addEventListener('click', async () => {
      items = [];
      runState = null;
      await chrome.storage.local.remove(['sbaRunning', 'sbaRunState']);
      renderIdle();
    });
  }

  function buildItemList(itemArr) {
    const rows = itemArr.map(item => {
      const meta = statusMeta(item);
      return `
        <div class="irow ${meta.rowClass}">
          <div class="ist ${meta.statusClass}">${meta.icon}</div>
          <span class="ititle" style="padding-left:${Math.min(item.level || 0, 8) * 12}px">${esc(item.title)}</span>
          <span class="itype itype-${esc(item.iconType)}">${esc(item.iconType || '?')}</span>
        </div>`;
    }).join('');
    return `<div class="list-wrap">${rows}</div>`;
  }

  function buildRunningList(itemArr, currentIdx) {
    const rows = itemArr.map(item => {
      const meta = statusMeta(item);
      return `
        <div class="irow ${meta.rowClass}">
          <div class="ist ${meta.statusClass}">${meta.icon}</div>
          <span class="ititle" style="padding-left:${Math.min(item.level || 0, 8) * 12}px">${esc(item.title)}</span>
          <span class="itype itype-${esc(item.iconType)}">${esc(item.iconType || '?')}</span>
        </div>`;
    }).join('');

    return `<div class="list-wrap" id="runList">${rows}</div>`;
  }

  async function doScan() {
    const btn = document.getElementById('btnScan');
    const note = document.getElementById('scanNote');

    btn.disabled = true;
    btn.textContent = 'Scanning...';

    try {
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'scanItems' });
      items = response?.items || [];

      if (response?.error) {
        note.textContent = 'Warning: ' + response.error;
      }

      renderIdle();
    } catch (error) {
      note.textContent = 'Could not reach the page. Refresh Springboard and try again.';
      btn.disabled = false;
      btn.textContent = 'Scan Sidebar';
    }
  }

  async function doStart() {
    if (items.length === 0) return;
    const runnableItems = items.filter(item => !item.folder);

    const options = {
      skipInteractive: getOpt('skipInteractive', true),
      skipAlreadyDone: getOpt('skipDone', true)
    };

    runState = {
      current: 0,
      total: runnableItems.length,
      items: runnableItems,
      completed: runnableItems.filter(item => item.status === 'done' || item.alreadyDone).length,
      skipped: 0,
      errors: 0
    };

    await chrome.storage.local.set({ sbaRunning: true, sbaRunState: runState });

    await chrome.tabs.sendMessage(tab.id, {
      action: 'startAutomation',
      items: runnableItems,
      options
    });

    renderRunning();
  }

  async function doStop() {
    await chrome.tabs.sendMessage(tab.id, { action: 'stopAutomation' });
    await chrome.storage.local.set({ sbaRunning: false });
    if (runState) runState.finished = true;
    renderDone();
  }

  async function doMarkCurrent() {
    const btn = document.getElementById('btnMarkCur');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Marking...';
    }

    try {
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'markCurrentPage' });
      if (btn) {
        btn.textContent = response?.ok ? 'Marked' : 'Button not found';
        setTimeout(() => renderIdle(), 1200);
      }
    } catch (error) {
      if (btn) btn.textContent = 'Error';
    }
  }

  function setDot(cls) {
    $dot.className = $dot.id === 'statusDot' ? `status-dot ${cls.replace('dot-', '')}` : `dot ${cls}`;
  }

  function esc(value) {
    return (value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function statusMeta(item) {
    const status = item.status || (item.alreadyDone ? 'done' : 'pending');

    if (status === 'done' || status === 'marked') {
      return { statusClass: 'ist-done', icon: '✓', rowClass: 'is-done' };
    }

    if (status === 'folder') {
      return { statusClass: 'ist-folder', icon: '', rowClass: 'is-folder' };
    }

    if (status === 'current') {
      return { statusClass: 'ist-cur', icon: '...', rowClass: 'is-cur' };
    }

    if (status === 'skipped') {
      return { statusClass: 'ist-skip', icon: '-', rowClass: 'is-skip' };
    }

    if (status === 'manual') {
      return { statusClass: 'ist-manual', icon: '↧', rowClass: 'is-manual' };
    }

    if (status === 'visited') {
      return { statusClass: 'ist-visited', icon: '✓', rowClass: 'is-visited' };
    }

    if (status === 'evaluation') {
      return { statusClass: 'ist-eval', icon: '⌛', rowClass: 'is-eval' };
    }

    if (status === 'failed') {
      return { statusClass: 'ist-err', icon: '!', rowClass: 'is-err' };
    }

    return { statusClass: 'ist-pending', icon: '', rowClass: '' };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
