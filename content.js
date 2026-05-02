// Springboard helper content script.
// Runs the scan and section loop inside the current Springboard page so the
// Angular app navigates normally and Chrome does not show "Leave site?" prompts.

(function () {
  'use strict';

  if (window.__springAutoLoaded) return;
  window.__springAutoLoaded = true;

  const T = {
    EXPAND_PASS_WAIT: 260,
    AFTER_SCAN_WAIT: 120,
    SCROLL_SETTLE: 90,
    NAV_SETTLE: 3000,
    MARK_SETTLE: 550,
    AFTER_MARK: 650,
    BETWEEN_ITEMS: 650
  };

  const ICON_MAP = {
    code: 'code',
    integration_instructions: 'code',
    terminal: 'code',
    videocam: 'video',
    play_circle_filled: 'video',
    play_circle_outline: 'video',
    ondemand_video: 'video',
    movie: 'video',
    video_library: 'video',
    picture_as_pdf: 'pdf',
    description: 'pdf',
    article: 'reader',
    menu_book: 'reader',
    import_contacts: 'reader',
    web: 'html',
    language: 'html',
    open_in_browser: 'html',
    public: 'html',
    quiz: 'quiz',
    help_outline: 'quiz',
    help: 'quiz',
    question_answer: 'quiz',
    assignment: 'assessment',
    assignment_turned_in: 'assessment',
    check_box: 'assessment',
    grading: 'assessment',
    sports_esports: 'tryout',
    computer: 'tryout',
    laptop: 'tryout',
    build: 'exercise',
    handyman: 'exercise'
  };

  const INTERACTIVE = new Set([
    'quiz',
    'assessment',
    'tryout',
    'code',
    'canvas',
    'canvasjs',
    'hands-on',
    'handson'
  ]);

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const log = (...args) => console.log('[SpringAuto]', ...args);

  let running = false;
  let abort = false;

  function countDone(items) {
    return items.filter(item => item.status === 'done' || item.status === 'marked').length;
  }

  function countSkipped(items) {
    return items.filter(item => item.status === 'skipped').length;
  }

  function countFailed(items) {
    return items.filter(item => item.status === 'failed').length;
  }

  function text(value) {
    return (value || '').replace(/\s+/g, ' ').trim();
  }

  function visible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function iconToType(iconText) {
    return ICON_MAP[text(iconText).toLowerCase()] || 'unknown';
  }

  function typeFromTitle(title) {
    const lower = text(title).toLowerCase();
    if (lower.includes('self assessment') || lower.includes('quiz')) return 'quiz';
    if (lower.includes('assessment')) return 'assessment';
    if (lower.includes('tryout') || lower.includes('try out')) return 'tryout';
    if (lower.includes('canvas')) return 'canvas';
    if (lower.includes('exercise') || lower.includes('practice')) return 'exercise';
    if (lower.includes('code') || lower.includes('programming')) return 'code';
    if (lower.includes('summary')) return 'reader';
    return 'unknown';
  }

  function isCompletionIcon(icon) {
    const iconText = text(icon.textContent).toLowerCase();
    const aria = text(icon.getAttribute('aria-label')).toLowerCase();
    const tooltip = text(icon.getAttribute('mattooltip')).toLowerCase();
    return iconText === 'done_all' && (
      aria === 'progress is complete' ||
      tooltip === 'progress is complete' ||
      icon.classList.contains('completed-color')
    );
  }

  function isNodeCompleted(node) {
    return Array.from(node.querySelectorAll('mat-icon')).some(isCompletionIcon);
  }

  function nodeProgressState(node) {
    if (isNodeCompleted(node)) return 'complete';

    for (const icon of node.querySelectorAll('mat-icon')) {
      const iconText = text(icon.textContent).toLowerCase();
      const aria = text(icon.getAttribute('aria-label')).toLowerCase();
      const tooltip = text(icon.getAttribute('mattooltip')).toLowerCase();

      if (icon.classList.contains('mark-as-complete-mini-icon') || (iconText === 'done_all' && !isCompletionIcon(icon))) {
        return 'manual';
      }

      if (iconText === 'done' || aria.includes('visited') || tooltip.includes('visited')) {
        return 'visited';
      }

      if (iconText.includes('hourglass') || aria.includes('evaluation') || tooltip.includes('evaluation')) {
        return 'evaluation';
      }
    }

    return 'pending';
  }

  function isFolderNode(row) {
    return !!getTocExpandIcon(row);
  }

  function hasLeafSignals(row, duration, iconType) {
    if (duration) return true;
    if (getRowId(row)) return true;
    if (row.querySelector('mat-icon.mark-as-complete-mini-icon')) return true;
    if (isNodeCompleted(row)) return true;
    return iconType !== 'unknown';
  }

  function rowExpanded(row) {
    const iconText = text(getTocExpandIcon(row)?.textContent).toLowerCase();
    if (iconText === 'expand_more') return true;
    const expandedEl = row.hasAttribute('aria-expanded') ? row : row.querySelector('[aria-expanded]');
    return expandedEl?.getAttribute('aria-expanded') === 'true';
  }

  function getTocExpandIcon(row) {
    return Array.from(row.querySelectorAll('mat-icon.toc-expand-icon, mat-icon')).find(icon => {
      const iconText = text(icon.textContent).toLowerCase();
      return iconText === 'chevron_right' || iconText === 'expand_more';
    }) || null;
  }

  function getRowForTitle(titleEl) {
    return titleEl.closest('mat-tree-node.ws-player-tree-node, mat-tree-node, .expand-button, [role="treeitem"], [class*="tree-node"]');
  }

  function findSidebarScroller() {
    const title = document.querySelector('.content-title');
    let el = title?.parentElement || null;

    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 80) return el;
      el = el.parentElement;
    }

    const candidates = [
      'cdk-virtual-scroll-viewport',
      '.mat-drawer-inner-container',
      'mat-sidenav-content',
      'mat-sidenav',
      '[class*="toc"]',
      '[class*="side"]',
      '[class*="tree"]'
    ];

    for (const selector of candidates) {
      for (const node of document.querySelectorAll(selector)) {
        if (node.scrollHeight > node.clientHeight + 80) return node;
      }
    }

    return document.scrollingElement || document.documentElement;
  }

  async function scanScrollPositions(scroller, visitor) {
    const originalTop = scroller.scrollTop;
    const viewport = Math.max(260, scroller.clientHeight || window.innerHeight || 600);
    let lastTop = -1;

    scroller.scrollTop = 0;
    await sleep(T.SCROLL_SETTLE);

    for (let guard = 0; guard < 45; guard++) {
      await visitor();

      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (scroller.scrollTop >= maxTop - 4 || scroller.scrollTop === lastTop) break;

      lastTop = scroller.scrollTop;
      scroller.scrollTop = Math.min(maxTop, scroller.scrollTop + Math.floor(viewport * 0.82));
      await sleep(T.SCROLL_SETTLE);
    }

    await visitor();
    scroller.scrollTop = originalTop;
  }

  function addSidebarRowToMap(row, byKey, scroller) {
    const titleEl = row.querySelector('.content-title');
    const title = text(titleEl?.textContent);
    if (!title) return false;

    const duration = text(row.querySelector('.mat-caption')?.textContent);
    const nodeId = getRowId(row);
    const folder = isFolderNode(row);
    const iconType = folder ? 'section' : getNodeType(row, title);

    if (!folder && !hasLeafSignals(row, duration, iconType)) return false;

    const progressState = folder ? 'folder' : nodeProgressState(row);
    const alreadyDone = progressState === 'complete';
    const level = getRowLevel(row);
    const key = nodeId || `${folder ? 'folder' : 'leaf'}:${level}:${title}:${duration}:${iconType}`;

    if (byKey.has(key)) return false;

    byKey.set(key, {
      idx: byKey.size,
      key,
      folder,
      title,
      nodeId,
      duration,
      level,
      scanTop: scroller?.scrollTop || 0,
      iconType,
      alreadyDone,
      progressState,
      status: folder ? 'folder' : alreadyDone ? 'done' : ['manual', 'visited', 'evaluation'].includes(progressState) ? progressState : 'pending',
      interactive: INTERACTIVE.has(iconType)
    });

    return true;
  }

  function getRowId(row) {
    if (!row) return '';
    if (row.id && row.id.includes('_shared')) return row.id;
    const withId = row.querySelector('[id*="_shared"]');
    if (withId?.id) return withId.id;
    const closest = row.closest('[id*="_shared"]');
    return closest?.id || '';
  }

  function getRowLevel(row) {
    const direct = row.getAttribute('aria-level') || row.getAttribute('level') || row.closest('[aria-level], [level]')?.getAttribute('aria-level') || row.closest('[aria-level], [level]')?.getAttribute('level');
    const parsed = Number.parseInt(direct || '', 10);
    if (Number.isFinite(parsed)) return Math.max(0, parsed - 1);

    const customSpaces = row.querySelectorAll('.ws-custom-space').length;
    if (customSpaces > 0) return customSpaces;

    const title = row.querySelector('.content-title');
    const padding = title ? Number.parseFloat(getComputedStyle(title).paddingLeft || '0') : 0;
    return Number.isFinite(padding) ? Math.min(8, Math.floor(padding / 16)) : 0;
  }

  function getNodeType(row, title) {
    const wsIcon = row.querySelector('ws-viewer-icon mat-icon');
    if (wsIcon) {
      const mapped = iconToType(wsIcon.textContent);
      if (mapped !== 'unknown') return mapped;
    }

    for (const icon of row.querySelectorAll('mat-icon')) {
      if (isCompletionIcon(icon)) continue;
      if (icon.classList.contains('mark-as-complete-mini-icon')) continue;

      const iconName = text(icon.textContent).toLowerCase();
      if (['done', 'done_all', 'expand_more', 'chevron_right', 'keyboard_arrow_right', 'keyboard_arrow_down'].includes(iconName)) continue;

      const mapped = iconToType(iconName);
      if (mapped !== 'unknown') return mapped;
    }

    return typeFromTitle(title);
  }

  function allSidebarRows() {
    const rows = new Set();

    document.querySelectorAll('mat-tree-node.ws-player-tree-node, mat-tree-node').forEach(row => rows.add(row));
    document.querySelectorAll('.content-title').forEach(titleEl => {
      const row = getRowForTitle(titleEl);
      if (row) rows.add(row);
    });

    return Array.from(rows);
  }

  async function expandAllFoldersFast(scroller = findSidebarScroller(), byKey = null) {
    let totalClicked = 0;

    for (let pass = 0; pass < 12; pass++) {
      let clickedThisPass = 0;

      await scanScrollPositions(scroller, async () => {
        if (byKey) {
          for (const row of allSidebarRows()) addSidebarRowToMap(row, byKey, scroller);
        }

        const collapsed = Array.from(document.querySelectorAll('mat-icon.toc-expand-icon'))
          .filter(icon => text(icon.textContent).toLowerCase() === 'chevron_right' && visible(icon));

        for (const icon of collapsed) {
          icon.click();
          clickedThisPass++;
          totalClicked++;
        }
      });

      if (clickedThisPass === 0) break;

      await sleep(T.EXPAND_PASS_WAIT);
    }

    if (totalClicked > 0) log(`Expanded ${totalClicked} sidebar folder(s).`);
  }

  async function scanItems() {
    suppressLeaveDialog();
    const byKey = new Map();
    const scroller = findSidebarScroller();

    await expandAllFoldersFast(scroller, byKey);
    await sleep(T.AFTER_SCAN_WAIT);

    await scanScrollPositions(scroller, async () => {
      for (const row of allSidebarRows()) addSidebarRowToMap(row, byKey, scroller);
    });

    const items = Array.from(byKey.values()).map((item, index) => ({ ...item, idx: index }));

    await hydrateProgressFromApi(items);

    for (const item of items) {
      if (item.folder) continue;
      const row = findLiveNode(item, false);
      if (row) row.setAttribute('data-sba-leaf', String(item.idx));
    }

    log(`Scan complete: ${items.filter(item => !item.folder).length} leaf item(s), ${items.filter(item => item.folder).length} folder(s).`);
    return items;
  }

  function findLiveNode(item, allowScroll = true) {
    let node = document.querySelector(`[data-sba-leaf="${item.idx}"]`);
    if (!node && item.nodeId) node = document.getElementById(item.nodeId);
    if (!node && item.title) {
      const normalized = text(item.title);
      const titleEl = Array.from(document.querySelectorAll('.content-title')).find(el => {
        const row = getRowForTitle(el);
        if (!row) return false;
        const sameTitle = text(el.textContent) === normalized;
        const sameDuration = !item.duration || text(row.querySelector('.mat-caption')?.textContent) === item.duration;
        return sameTitle && sameDuration;
      });
      node = titleEl ? getRowForTitle(titleEl) : null;
    }

    if (node && item.idx !== undefined) node.setAttribute('data-sba-leaf', String(item.idx));
    if (node || !allowScroll) return node;
    return null;
  }

  async function revealLiveNode(item, total = 0) {
    let node = findLiveNode(item, false);
    if (node) return node;

    return null;
  }

  async function getCurrentUserId() {
    try {
      const response = await fetch('/apis/protected/v8/user/validate', {
        credentials: 'include'
      });
      if (!response.ok) return '';
      const data = await response.json();
      return data?.userId || '';
    } catch (e) {
      return '';
    }
  }

  async function hydrateProgressFromApi(items) {
    const leafIds = Array.from(new Set(items
      .filter(item => !item.folder && item.nodeId)
      .map(item => item.nodeId)));

    if (leafIds.length === 0) return;

    const userId = await getCurrentUserId();
    if (!userId) return;

    try {
      const result = {};

      for (let start = 0; start < leafIds.length; start += 50) {
        const chunk = leafIds.slice(start, start + 50);
        const data = await fetchProgressChunk(chunk, userId, true) || await fetchProgressChunk(chunk, userId, false);
        Object.assign(result, normalizeProgressResult(data));
      }

      let hydrated = 0;
      for (const item of items) {
        const progress = findProgressForItem(result, item);
        if (!progress) continue;

        item.progressValue = Number(progress.progress ?? progress.completionPercentage ?? progress.percentComplete ?? 0);
        const status = text(progress.status).toLowerCase();
        const completedOn = progress.completedOn || progress.firstCompletedOn || progress.lastCompletedOn;

        if (item.progressValue >= 1 || status.includes('complete') || !!completedOn) {
          item.alreadyDone = true;
          item.progressState = 'complete';
          item.status = 'done';
          hydrated++;
        } else if (progress.visited || progress.lastAccessedOn || progress.firstAccessedOn || status.includes('started')) {
          item.progressState = 'visited';
          item.status = 'visited';
        }
      }

      log(`Progress fetch matched ${Object.keys(result).length} record(s), marked ${hydrated} complete.`);
    } catch (e) {
      log('Progress fetch failed:', e.message || e);
    }
  }

  async function fetchProgressChunk(contentIds, userId, userIdAsArray) {
    const response = await fetch('/api-gw/wn-apis/infosysheadstart/progress/v1/progress/fetch', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content_id: contentIds,
        source_fields: ['progress', 'content_id', 'visited', 'status', 'completedOn', 'firstCompletedOn', 'lastAccessedOn', 'firstAccessedOn'],
        user_id: userIdAsArray ? [userId] : userId
      })
    });

    if (!response.ok) return null;
    return response.json();
  }

  function normalizeProgressResult(data) {
    const raw = data?.result || data?.contents || data || {};
    if (Array.isArray(raw)) {
      return raw.reduce((acc, entry) => {
        const id = entry.content_id || entry.contentId || entry.identifier;
        if (id) acc[id] = entry;
        return acc;
      }, {});
    }

    if (typeof raw === 'object') return raw;
    return {};
  }

  function findProgressForItem(result, item) {
    const ids = [
      item.nodeId,
      item.nodeId?.replace(/_shared$/, ''),
      item.nodeId?.replace(/^id-/, ''),
      item.nodeId?.split('_shared')[0] + '_shared'
    ].filter(Boolean);

    for (const id of ids) {
      if (result[id]) return result[id];
    }

    return Object.values(result).find(entry => {
      const entryId = entry?.content_id || entry?.contentId || entry?.identifier;
      return ids.includes(entryId);
    });
  }

  async function navigateTo(item) {
    const node = await revealLiveNode(item);
    if (!node) {
      log('Node not found for:', item.title);
      return false;
    }

    const target = node.querySelector('.expand-button') || node.querySelector('.content-title') || node;
    target.scrollIntoView({ block: 'center' });
    await sleep(80);
    log('Clicking sidebar item:', item.title);
    target.click();
    return true;
  }

  function viewerRoot() {
    return document.querySelector('ws-viewer-content, ws-viewer-plugin, [class*="viewer-content"], main') || document.body;
  }

  async function minimizeAssistantIfPresent() {
    const bodyText = text(document.body.textContent).toLowerCase();
    if (!bodyText.includes('hello there! what can i do to lend a hand?') && !bodyText.includes('ask zoiee')) return;

    const buttons = Array.from(document.querySelectorAll('button, [role="button"], mat-icon'));
    const candidate = buttons.find(el => {
      const label = text(el.getAttribute('aria-label') || el.getAttribute('mattooltip') || el.textContent).toLowerCase();
      return label.includes('minimize') || label.includes('close') || label === 'close';
    });

    if (candidate && visible(candidate)) {
      candidate.click();
      await sleep(250);
    }
  }

  async function tryMarkComplete() {
    await sleep(T.MARK_SETTLE);
    await minimizeAssistantIfPresent();

    const root = viewerRoot();
    let button = null;

    for (const icon of root.querySelectorAll('mat-icon')) {
      if (text(icon.textContent).toLowerCase() !== 'done_all') continue;
      if (isCompletionIcon(icon)) continue;
      if (icon.classList.contains('mark-as-complete-mini-icon')) continue;

      let el = icon.parentElement;
      for (let depth = 0; depth < 8 && el; depth++, el = el.parentElement) {
        const clickable = el.tagName === 'BUTTON' ||
          el.getAttribute('role') === 'button' ||
          el.classList.contains('mat-icon-button') ||
          el.classList.contains('mat-raised-button') ||
          el.classList.contains('mat-flat-button');
        const disabled = el.disabled || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

        if (clickable && !disabled && visible(el)) {
          button = el;
          break;
        }
      }

      if (button) break;
    }

    if (!button) {
      button = Array.from(document.querySelectorAll('button[aria-label="Mark as Complete button"], [aria-label*="mark" i], [aria-label*="complete" i]')).find(el => {
        if (text(el.getAttribute('aria-label')).toLowerCase() === 'progress is complete') return false;
        return visible(el) && !el.disabled && !el.hasAttribute('disabled');
      }) || null;
    }

    if (!button) {
      log('No mark-complete control found.');
      return false;
    }

    log('Clicking mark-complete control.');
    button.click();
    await sleep(T.AFTER_MARK);
    await dismissDialog();
    return true;
  }

  async function tryMarkSidebarMini(item) {
    const node = findLiveNode(item, false);
    if (!node || isNodeCompleted(node)) return false;

    const icon = node.querySelector('mat-icon.mark-as-complete-mini-icon');
    if (!icon || !visible(icon)) return false;

    let clickable = icon;
    let el = icon.parentElement;
    for (let depth = 0; depth < 6 && el; depth++, el = el.parentElement) {
      const isClickable = el.tagName === 'BUTTON' ||
        el.getAttribute('role') === 'button' ||
        el.classList.contains('mat-icon-button') ||
        el.classList.contains('mat-tooltip-trigger') ||
        getComputedStyle(el).cursor === 'pointer';
      if (isClickable && visible(el)) {
        clickable = el;
        break;
      }
    }

    clickable.click();
    await sleep(T.AFTER_MARK);
    await dismissDialog();
    return true;
  }

  async function dismissDialog() {
    await sleep(250);
    const dialog = document.querySelector('mat-dialog-container, [role="dialog"]');
    if (!dialog || !visible(dialog)) return;

    const exact = dialog.querySelector('button[aria-label="Mark as Complete button"]');
    if (exact && visible(exact) && !exact.disabled) {
      exact.click();
      return;
    }

    const buttons = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter(visible);
    const confirmWords = ['yes', 'ok', 'confirm', 'done', 'submit', 'mark', 'complete'];
    const confirm = buttons.reverse().find(button => {
      const label = text(button.textContent).toLowerCase();
      return confirmWords.some(word => label.includes(word));
    }) || buttons[0];

    if (confirm) confirm.click();
  }

  function suppressLeaveDialog() {
    try {
      window.onbeforeunload = null;
      window.addEventListener('beforeunload', event => {
        event.stopImmediatePropagation();
        delete event.returnValue;
      }, true);
    } catch (e) {
      // Some frames may reject this. The in-page loop still avoids most reloads.
    }
  }

  async function runAutomation(items, options) {
    if (running) {
      log('Automation already running.');
      return;
    }

    running = true;
    abort = false;
    suppressLeaveDialog();

    items.forEach(item => {
      item.status = item.alreadyDone ? 'done' : 'pending';
    });

    for (let i = 0; i < items.length; i++) {
      if (abort) break;

      const item = items[i];
      item.status = item.status === 'done' ? 'done' : 'current';
      sendProgress({
        current: i,
        total: items.length,
        item,
        items,
        completed: countDone(items),
        skipped: countSkipped(items),
        errors: countFailed(items)
      });

      const liveNode = findLiveNode(item, false);
      if (options.skipAlreadyDone && ((liveNode && isNodeCompleted(liveNode)) || item.alreadyDone)) {
        item.status = 'done';
        item.alreadyDone = true;
        sendProgress({
          current: i + 1,
          total: items.length,
          item,
          items,
          completed: countDone(items),
          skipped: countSkipped(items),
          errors: countFailed(items)
        });
        continue;
      }

      if (options.skipInteractive && INTERACTIVE.has(item.iconType)) {
        item.status = 'skipped';
        sendProgress({
          current: i + 1,
          total: items.length,
          item,
          items,
          completed: countDone(items),
          skipped: countSkipped(items),
          errors: countFailed(items)
        });
        continue;
      }

      const navigated = await navigateTo(item);
      if (!navigated) {
        item.status = 'failed';
        continue;
      }

      await sleep(T.NAV_SETTLE);
      let marked = await tryMarkSidebarMini(item);
      if (!marked) marked = await tryMarkComplete();

      await sleep(900);
      const updatedNode = findLiveNode(item, false);
      const completeOnUi = updatedNode && isNodeCompleted(updatedNode);

      if (completeOnUi) {
        item.status = marked ? 'marked' : 'done';
        item.alreadyDone = true;
      } else {
        item.status = 'skipped';
      }

      sendProgress({
        current: i + 1,
        total: items.length,
        item,
        items,
        completed: countDone(items),
        skipped: countSkipped(items),
        errors: countFailed(items)
      });

      await sleep(T.BETWEEN_ITEMS);
    }

    running = false;
    await chrome.storage.local.set({ sbaRunning: false });
    chrome.runtime.sendMessage({
      action: 'automationFinished',
      completed: countDone(items),
      skipped: countSkipped(items),
      errors: countFailed(items),
      total: items.length
    }).catch(() => {});
  }

  function sendProgress(data) {
    chrome.runtime.sendMessage({ action: 'progressUpdate', ...data }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg.action === 'scanItems') {
      scanItems()
        .then(items => respond({ items }))
        .catch(error => respond({ items: [], error: error.message || String(error) }));
      return true;
    }

    if (msg.action === 'startAutomation') {
      runAutomation(msg.items || [], msg.options || {}).catch(error => {
        running = false;
        chrome.runtime.sendMessage({ action: 'automationFinished', completed: 0, skipped: 0, errors: 1, total: msg.items?.length || 0, error: String(error) }).catch(() => {});
      });
      respond({ ok: true });
      return true;
    }

    if (msg.action === 'stopAutomation') {
      abort = true;
      running = false;
      chrome.storage.local.set({ sbaRunning: false });
      respond({ ok: true });
      return true;
    }

    if (msg.action === 'markCurrentPage') {
      tryMarkComplete().then(ok => respond({ ok }));
      return true;
    }

    if (msg.action === 'ping') {
      respond({ ok: true });
      return true;
    }

    return false;
  });

  suppressLeaveDialog();
  log('Content script ready.');
})();
