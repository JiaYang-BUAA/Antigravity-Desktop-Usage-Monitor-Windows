(() => {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const mainView = '[data-testid="conversation-view"]';
  const auxiliary = '[data-testid="subagent-tab-composer"],[data-testid="side-question-tab-composer"],[data-testid="voice-dock-composer"],[role="dialog"]';
  const tracked = mainView + ',[data-testid="agent-input-box"],[data-testid="model-selector-trigger"]';
  const placeholderStyle = document.createElement('style');
  placeholderStyle.textContent = `
    [data-testid="agent-input-box"] [aria-label="Message input"][contenteditable="true"] + p.pointer-events-none.opacity-60 {
      opacity: .56;
    }
  `;
  document.head.append(placeholderStyle);
  let mountedContext = null;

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
    const boxes = [...document.querySelectorAll('[data-testid="agent-input-box"]')]
      .filter(box => box.querySelector('[aria-label="Message input"][contenteditable="true"]') && mainVisible(box));
    if (boxes.length !== 1) return { slot: null, conversationId: null, model: null };

    const box = boxes[0];
    const ownView = box.closest(mainView);
    const views = ownView ? [ownView] : [...document.querySelectorAll(mainView)].filter(mainVisible);
    let conversationId = views.length === 1 ? views[0].getAttribute('data-cascade-id') : null;
    if (!uuid.test(conversationId ?? '')) conversationId = null;
    const selector = box.querySelector('[data-testid="model-selector-trigger"]');
    const slot = modelSlot(selector, box);
    const label = selector?.getAttribute('aria-label') ?? '';
    const model = (label.match(/^(?:Select model, current|选择模型[，,]当前为|選擇模型[，,]目前為)[:：]\s*(.+)$/i)?.[1]
      ?? selector?.textContent ?? '').trim().slice(0, 100) || null;
    return { slot, conversationId, model };
  }

  function sameContext(current, expected) {
    return current.conversationId === expected.conversationId && current.model === expected.model;
  }

  function hide() {
    mountedContext = null;
    window.__antigravityUsageMonitor?.unmount();
  }

  const observer = new MutationObserver(records => {
    if (!mountedContext) return;
    const relevant = records.some(record => {
      if (record.type === 'attributes') return record.target.matches(tracked);
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches(tracked) || node.querySelector(tracked)));
    });
    if (!relevant) return;
    const current = inspect();
    if (!current.slot || !sameContext(current, mountedContext) || current.slot !== mountedContext.slot) hide();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-cascade-id', 'aria-label'],
  });

  window.__antigravityUsagePlacement = {
    inspect() {
      const { slot, conversationId, model } = inspect();
      const demand = window.__antigravityUsageMonitor?.getDemand();
      return { ready: Boolean(slot), conversationId, model, ...demand };
    },
    show(expected, snapshot) {
      const monitor = window.__antigravityUsageMonitor;
      const current = inspect();
      if (!current.slot || !sameContext(current, expected)) {
        hide();
        return false;
      }
      if (!monitor.mount(current.slot, 'afterend', { inline: true })) return false;
      mountedContext = current;
      monitor.update(snapshot);
      return true;
    },
    dispose() {
      observer.disconnect();
      placeholderStyle.remove();
      delete window.__antigravityUsagePlacement;
      window.__antigravityUsageMonitor?.dispose();
    },
  };
})();
