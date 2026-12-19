(() => {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const mainView = '[data-testid="conversation-view"]';
  const auxiliary = '[data-testid="subagent-tab-composer"],[data-testid="side-question-tab-composer"],[data-testid="voice-dock-composer"],[role="dialog"]';
  const boxSelector = '[data-testid="agent-input-box"]';
  const modelSelector = '[data-testid="model-selector-trigger"]';
  const tracked = [mainView, boxSelector, modelSelector, '[aria-label="Message input"]'].join(',');
  const placeholderStyle = document.createElement('style');
  placeholderStyle.textContent = `
    [data-testid="agent-input-box"] [aria-label="Message input"][contenteditable="true"] + p.pointer-events-none.opacity-60 {
      opacity: .56;
    }
  `;
  document.head.append(placeholderStyle);
  let mountedContext = null;
  let lastAttempt = null;
  let needsSnapshot = true;
  let lastCheck = Date.now();
  // Retry only during a transition. Background polls must not start another
  // burst while the user stays on a page without a composer.
  const retryAt = [250, 1000, 3000];
  let retryIndex = 0;
  let retryTimer = null;
  let disposed = false;

  function resetRetries() {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
    retryIndex = 0;
  }

  function unavailable() {
    if (mountedContext) window.__antigravityUsageMonitor.unmount();
    mountedContext = null;
    needsSnapshot = true;
    if (!disposed && !document.hidden && retryTimer === null && retryIndex < retryAt.length) {
      const delay = retryAt[retryIndex] - (retryAt[retryIndex - 1] ?? 0);
      retryIndex++;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed && !document.hidden) reconcile();
      }, delay);
    }
    return false;
  }

  function mainVisible(element) {
    return !element.closest(auxiliary) &&
      !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
      element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  }

  function modelSlot(selector, box) {
    const footer = selector?.closest('.agy-composer-footer');
    if (!footer || !box.contains(footer)) return null;
    let modelGroup = selector;
    while (modelGroup.parentElement?.parentElement !== footer) {
      modelGroup = modelGroup.parentElement;
      if (!modelGroup || modelGroup === footer) return null;
    }
    const controls = modelGroup.parentElement;
    const layout = getComputedStyle(controls);
    return layout.display.includes('flex') && layout.flexDirection === 'row' ? modelGroup : null;
  }

  function inspect() {
    const boxes = [...document.querySelectorAll(boxSelector)]
      .filter(box => box.querySelector('[aria-label="Message input"][contenteditable="true"]') && mainVisible(box));
    if (boxes.length !== 1) return { slot: null, conversationId: null, model: null };

    const box = boxes[0];
    const ownView = box.closest(mainView);
    const views = ownView ? [ownView] : [...document.querySelectorAll(mainView)].filter(mainVisible);
    let conversationId = views.length === 1 ? views[0].getAttribute('data-cascade-id') : null;
    if (!uuid.test(conversationId ?? '')) conversationId = null;
    const selector = box.querySelector(modelSelector);
    const slot = modelSlot(selector, box);
    // While a turn is running the accessible label appends a /btw hint.
    const label = (selector?.getAttribute('aria-label') ?? '').replace(/[.。]\s*[^.。]*\/btw\b.*$/i, '');
    const model = (label.match(/^(?:Select model, current|选择模型[，,]当前为|選擇模型[，,]目前為)[:：]\s*(.+)$/i)?.[1]
      ?? selector?.textContent ?? '').trim().slice(0, 100) || null;
    return { slot, conversationId, model };
  }

  function sameContext(current, expected) {
    return current.conversationId === expected.conversationId && current.model === expected.model;
  }

  function reconcile(current = inspect(), restored = false) {
    const now = Date.now();
    if (now < lastCheck || now - lastCheck > 30000) resetRetries();
    lastCheck = now;
    // A new conversation can appear after the initial page used up all three
    // retries. Re-arm once for that transition, not on every failed inspection.
    if (current.slot && retryTimer === null &&
        (lastAttempt?.slot !== current.slot || !sameContext(current, lastAttempt))) retryIndex = 0;
    lastAttempt = current;
    const monitor = window.__antigravityUsageMonitor;
    if (!current.slot) return unavailable();
    const changed = mountedContext?.slot !== current.slot || !sameContext(current, mountedContext);
    if (changed) {
      needsSnapshot = true;
      monitor.prepareContext(current.model);
    }
    if (!monitor.mount(current.slot, 'afterend', { inline: true })) return unavailable();
    const host = current.slot.nextElementSibling;
    if (host?.id !== 'antigravity-usage-monitor' || !host.isConnected) return unavailable();
    resetRetries();
    mountedContext = current;
    if (changed || restored) wake();
    return true;
  }

  const observer = new MutationObserver(records => {
    const relevant = records.some(({type, target, addedNodes, removedNodes}) => {
      if (type === 'attributes') {
        return target.matches(tracked) || target.contains(mountedContext?.slot ?? null) ||
          (!mountedContext && target.querySelector(boxSelector));
      }
      if (target instanceof Element && target.closest(modelSelector)) return true;
      return [...addedNodes, ...removedNodes].some(node => node instanceof Element &&
        (node.matches(tracked) || node.querySelector(tracked) ||
          (node.id === 'antigravity-usage-monitor' && !node.isConnected)));
    });
    if (relevant) reconcile();
  });
  // Wake the backend on navigation, restore and likely submits. Do not
  // relay keystrokes, text or UI events from unrelated editors.
  function wake() { window.__antigravityMonitorViewChanged?.(''); }
  function restore() {
    if (document.hidden) {
      resetRetries();
      wake();
      return;
    }
    if (retryTimer === null) retryIndex = 0;
    if (!reconcile(inspect(), true)) wake();
  }
  function submit(event) {
    if (event.type === 'keydown' && (event.key !== 'Enter' || event.shiftKey || event.isComposing)) return;
    if (event.type === 'click' && !event.target?.closest?.('button')) return;
    if (event.target?.closest?.(boxSelector)) wake();
  }
  document.addEventListener?.('visibilitychange', restore);
  window.addEventListener?.('pageshow', restore);
  window.addEventListener?.('focus', restore);
  document.addEventListener?.('keydown', submit, true);
  document.addEventListener?.('click', submit, true);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-cascade-id', 'aria-label', 'contenteditable', 'hidden', 'inert', 'aria-hidden', 'class', 'style'],
  });
  reconcile();

  window.__antigravityUsagePlacement = {
    inspect() {
      const current = inspect();
      const ready = reconcile(current);
      const monitor = window.__antigravityUsageMonitor;
      return { ready, reason: ready ? 'mounted' : current.slot ? 'mount-failed' : 'waiting-composer',
        conversationId: current.conversationId, model: current.model,
        hidden: document.hidden, needsSnapshot, settings: monitor.getSettings(), ...monitor.getDemand() };
    },
    show(expected, snapshot) {
      const current = inspect();
      if (!reconcile(current) || !sameContext(current, expected)) return false;
      window.__antigravityUsageMonitor.update(snapshot);
      needsSnapshot = false;
      return true;
    },
    dispose() {
      disposed = true;
      resetRetries();
      observer.disconnect();
      document.removeEventListener?.('visibilitychange', restore);
      window.removeEventListener?.('pageshow', restore);
      window.removeEventListener?.('focus', restore);
      document.removeEventListener?.('keydown', submit, true);
      document.removeEventListener?.('click', submit, true);
      placeholderStyle.remove();
      delete window.__antigravityUsagePlacement;
      window.__antigravityUsageMonitor?.dispose();
    },
  };
})();
