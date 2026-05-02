// Content script — runs inside infyspringboard pages
// Responsible for:
//   1. Scanning the sidebar to collect all items (called from popup)
//   2. When a page loads during automation, deciding how to handle it
//      and reporting back to background.js

(function () {
  'use strict';

  // ─── Constants ────────────────────────────────────────────────────────────

  // Types that can be auto-marked (just need a visit + click done_all)
  const AUTO_COMPLETABLE_TYPES = ['video', 'pdf', 'html', 'reader', 'channel', 'unknown'];

  // Types that need real interaction — we still visit them but just mark if button available
  const INTERACTIVE_TYPES = ['quiz', 'assessment', 'exercise', 'tryout', 'practice', 'code', 'canvasjs', 'hands-on'];

  // How long to wait for page content to settle (ms)
  const SETTLE_WAIT = 4000;
  const MARK_WAIT = 2000;

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function log(...args) {
    console.log('[SpringAuto]', ...args);
  }

  // Detect current content type from the URL path
  function detectTypeFromUrl(url) {
    if (!url) return 'unknown';
    const lower = url.toLowerCase();
    if (lower.includes('/quiz/')) return 'quiz';
    if (lower.includes('/assessment/')) return 'assessment';
    if (lower.includes('/exercise/')) return 'exercise';
    if (lower.includes('/tryout/') || lower.includes('tryout')) return 'tryout';
    if (lower.includes('/practice/')) return 'practice';
    if (lower.includes('/code/') || lower.includes('handson')) return 'code';
    if (lower.includes('/video/') || lower.includes('youtube')) return 'video';
    if (lower.includes('/pdf/')) return 'pdf';
    if (lower.includes('canvasjs')) return 'canvasjs';
    return 'unknown';
  }

  // Detect type from sidebar icon class or label
  function detectTypeFromIcon(iconEl) {
    if (!iconEl) return 'unknown';
    const text = iconEl.textContent.trim().toLowerCase();
    if (text === 'code') return 'code';
    if (text === 'quiz' || text === 'help_outline') return 'quiz';
    if (text === 'videocam' || text === 'play_circle_filled' || text === 'ondemand_video') return 'video';
    if (text === 'picture_as_pdf') return 'pdf';
    if (text === 'check_box' || text === 'assignment_turned_in') return 'assessment';
    if (text === 'web' || text === 'public' || text === 'open_in_browser') return 'html';
    return 'unknown';
  }

  // ─── Sidebar Scanner ──────────────────────────────────────────────────────

  function scanSidebar() {
    const items = [];

    // mat-tree-node elements in the sidebar
    const nodes = document.querySelectorAll('mat-tree-node.ws-player-tree-node');

    nodes.forEach((node, idx) => {
      // Skip collection/folder nodes (they don't have direct content)
      const level = parseInt(node.getAttribute('level') || '0', 10);

      // Try to get the title
      const titleEl = node.querySelector('.content-title');
      const title = titleEl ? titleEl.textContent.trim() : `Item ${idx + 1}`;

      // Try to detect the icon type
      const iconEl = node.querySelector('mat-icon');
      const iconType = detectTypeFromIcon(iconEl);

      // Try to detect if already completed
      const doneIcon = node.querySelector('mat-icon.mark-as-complete-mini-icon');
      const progressIcon = node.querySelector('mat-icon[fonticon="done"], mat-icon[fonticon="done_all"]');
      const alreadyDone = !!(progressIcon);

      // The node id contains the lex auth id
      const nodeId = node.getAttribute('id') || '';
      const lexId = nodeId.replace('_shared', '').replace('_', '');

      // Duration label
      const durationEl = node.querySelector('.mat-caption');
      const duration = durationEl ? durationEl.textContent.trim() : '';

      // We'll build the URL from the current URL pattern
      // Current URL: /viewer/{type}/{lexId}?collectionId=...&collectionType=...&pathId=...
      // We need pathId to match this node
      const currentUrl = window.location.href;
      const urlParams = new URLSearchParams(window.location.search);
      const collectionId = urlParams.get('collectionId') || '';
      const collectionType = urlParams.get('collectionType') || 'Course';

      // The pathId is this node's lex auth id (without suffix mangling)
      // id format: lex_auth_XXXX_shared → pathId = lex_auth_XXXX_shared
      const pathId = nodeId;

      // Build URL — type will be determined when we visit
      // We'll use the pathId as the viewer id too (same pattern as current page)
      // Real nav happens by clicking the node, but we can also construct the URL
      const baseUrl = window.location.origin + window.location.pathname.replace(/\/viewer\/[^/]+\/[^?]+/, '');

      items.push({
        index: idx,
        title,
        nodeId,
        pathId,
        level,
        duration,
        iconType,
        alreadyDone,
        url: null // Will be resolved by clicking the node
      });
    });

    return items;
  }

  // Alternative: get items with their navigation URLs by inspecting click behavior
  function scanSidebarWithUrls() {
    const items = [];
    const nodes = document.querySelectorAll('mat-tree-node.ws-player-tree-node');
    const urlParams = new URLSearchParams(window.location.search);
    const collectionId = urlParams.get('collectionId') || '';
    const collectionType = urlParams.get('collectionType') || 'Course';

    nodes.forEach((node, idx) => {
      const titleEl = node.querySelector('.content-title');
      const title = titleEl ? titleEl.textContent.trim() : `Item ${idx + 1}`;
      const iconEl = node.querySelector('mat-icon');
      const iconType = detectTypeFromIcon(iconEl);
      const nodeId = node.getAttribute('id') || '';
      const durationEl = node.querySelector('.mat-caption');
      const duration = durationEl ? durationEl.textContent.trim() : '';

      // Check if already marked complete
      // A completed node often has a check/done icon overlay
      const completedMark = node.querySelector('ws-viewer-toc-node-completion-status mat-icon');
      const alreadyDone = completedMark ? completedMark.textContent.trim() === 'done' || completedMark.textContent.trim() === 'done_all' : false;

      // Build the viewer URL — the pattern is:
      // /web/en/viewer/{contentType}/{nodeId}?collectionId=X&collectionType=Course&pathId={nodeId}
      // We detect content type from icon; if unknown we default to a generic type that redirects
      let contentTypeSlug = 'html';
      if (iconType === 'video') contentTypeSlug = 'video';
      else if (iconType === 'quiz' || iconType === 'assessment') contentTypeSlug = 'quiz';
      else if (iconType === 'pdf') contentTypeSlug = 'pdf';
      else if (iconType === 'code' || iconType === 'tryout') contentTypeSlug = 'hands-on';
      else contentTypeSlug = 'html';

      const url = `${window.location.origin}/web/en/viewer/${contentTypeSlug}/${nodeId}?collectionId=${collectionId}&collectionType=${collectionType}&pathId=${nodeId}`;

      items.push({
        index: idx,
        title,
        nodeId,
        pathId: nodeId,
        duration,
        iconType,
        alreadyDone,
        url
      });
    });

    return items;
  }

  // ─── Mark as Complete Logic ────────────────────────────────────────────────

  async function tryMarkComplete() {
    // Look for the mark-as-complete button (done_all icon button)
    // It appears in the top toolbar or as a floating button
    const selectors = [
      'button[title*="mark" i]',
      'button[aria-label*="mark" i]',
      'button[aria-label*="complete" i]',
      '.mark-as-complete-btn',
      'button:has(mat-icon.mark-as-complete-mini-icon)',
      // Generic fallback — any button containing done_all icon
      'button mat-icon[data-mat-icon-type="font"]'
    ];

    // Try to find mark as complete button
    let btn = null;

    // Strategy 1: find button containing done_all mat-icon
    const allIcons = document.querySelectorAll('mat-icon');
    for (const icon of allIcons) {
      if (icon.textContent.trim() === 'done_all') {
        // Walk up to find a clickable button/div
        let el = icon;
        for (let i = 0; i < 5; i++) {
          el = el.parentElement;
          if (!el) break;
          if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.style.cursor === 'pointer') {
            btn = el;
            break;
          }
        }
        if (btn) break;
      }
    }

    // Strategy 2: aria-label containing mark
    if (!btn) {
      btn = document.querySelector('[aria-label*="mark" i][role="button"], button[aria-label*="mark" i]');
    }

    if (btn && !btn.disabled && !btn.classList.contains('disabled')) {
      log('Found mark-complete button, clicking...');
      btn.click();
      await sleep(1000);
      // Confirm any dialog if it appears
      const confirmBtn = document.querySelector('button[class*="primary"], mat-dialog-container button:last-child, .mat-raised-button');
      if (confirmBtn && confirmBtn.offsetParent !== null) {
        confirmBtn.click();
      }
      return true;
    }

    log('No mark-complete button found or it is disabled.');
    return false;
  }

  // ─── Page Load Handler (automation mode) ──────────────────────────────────

  async function handlePageForAutomation() {
    log('Page loaded, checking automation state...');
    await sleep(SETTLE_WAIT);

    const url = window.location.href;
    const type = detectTypeFromUrl(url);
    const isInteractive = INTERACTIVE_TYPES.includes(type);

    log(`Content type: ${type}, interactive: ${isInteractive}`);

    if (isInteractive) {
      // For interactive content (quiz, tryout, code, etc.)
      // We just try to click mark-complete if visible, otherwise skip
      const marked = await tryMarkComplete();
      chrome.runtime.sendMessage({
        action: marked ? 'itemDone' : 'itemDone',
        skipped: !marked,
        type,
        url
      });
    } else {
      // For non-interactive: wait a moment (simulate reading), then mark complete
      await sleep(MARK_WAIT);
      const marked = await tryMarkComplete();
      chrome.runtime.sendMessage({
        action: 'itemDone',
        skipped: !marked,
        type,
        url
      });
    }
  }

  // ─── Message Listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'scanItems') {
      const items = scanSidebarWithUrls();
      sendResponse({ items });
    } else if (message.action === 'triggerComplete') {
      tryMarkComplete().then(ok => sendResponse({ ok }));
      return true;
    } else if (message.action === 'pageLoaded') {
      // background is asking us to process this page
      handlePageForAutomation();
      sendResponse({ ok: true });
    }
    return true;
  });

  // ─── Auto-detect if we're in automation mode ───────────────────────────────

  chrome.storage.local.get(['automationRunning', 'automationTabId'], (data) => {
    if (data.automationRunning) {
      // Small delay to let Angular finish rendering
      setTimeout(() => {
        handlePageForAutomation();
      }, 500);
    }
  });

  // Signal to background that page is ready
  chrome.runtime.sendMessage({ action: 'contentReady', url: window.location.href }).catch(() => {});

  log('Content script loaded on', window.location.href);
})();
