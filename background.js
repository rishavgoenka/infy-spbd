// Background service worker
// Handles tab navigation and coordinates the automation process

let automationState = {
  running: false,
  tabId: null,
  items: [],
  currentIndex: 0,
  completed: 0,
  skipped: 0,
  errors: [],
  startTime: null
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'startAutomation') {
    startAutomation(message.tabId, message.items);
    sendResponse({ ok: true });
  } else if (message.action === 'getState') {
    sendResponse({ state: automationState });
  } else if (message.action === 'stopAutomation') {
    automationState.running = false;
    sendResponse({ ok: true });
  } else if (message.action === 'itemDone') {
    handleItemDone(message);
    sendResponse({ ok: true });
  } else if (message.action === 'itemError') {
    handleItemError(message);
    sendResponse({ ok: true });
  }
  return true;
});

async function startAutomation(tabId, items) {
  automationState = {
    running: true,
    tabId,
    items,
    currentIndex: 0,
    completed: 0,
    skipped: 0,
    errors: [],
    startTime: Date.now()
  };

  notifyPopup();
  await processNext();
}

async function processNext() {
  if (!automationState.running) {
    broadcastDone('stopped');
    return;
  }

  if (automationState.currentIndex >= automationState.items.length) {
    automationState.running = false;
    broadcastDone('finished');
    return;
  }

  const item = automationState.items[automationState.currentIndex];
  notifyPopup();

  try {
    // Navigate the tab to the item's URL
    await chrome.tabs.update(automationState.tabId, { url: item.url });
    // content.js will handle the rest and message back
  } catch (e) {
    handleItemError({ error: e.message });
  }
}

function handleItemDone(message) {
  if (message.skipped) {
    automationState.skipped++;
  } else {
    automationState.completed++;
  }
  automationState.currentIndex++;
  notifyPopup();

  // Small delay before next item
  setTimeout(() => processNext(), 1500);
}

function handleItemError(message) {
  automationState.errors.push({
    index: automationState.currentIndex,
    item: automationState.items[automationState.currentIndex],
    error: message.error
  });
  automationState.currentIndex++;
  notifyPopup();
  setTimeout(() => processNext(), 2000);
}

function broadcastDone(reason) {
  notifyPopup();
  chrome.runtime.sendMessage({ action: 'automationDone', reason }).catch(() => {});
}

function notifyPopup() {
  chrome.runtime.sendMessage({
    action: 'stateUpdate',
    state: { ...automationState }
  }).catch(() => {}); // popup may be closed
}
