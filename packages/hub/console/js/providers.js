// ---- Provider Select (DOM element creator — used by browseInit) ----
function createProviderSelect(selected, onChange) {
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%';
  wrapper.className = 'psel-wrap';
  const sel = document.createElement('select');
  sel.style.cssText = 'position:absolute;opacity:0;width:0;height:0;pointer-events:none';
  ALL_PROVIDERS.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p;
    const meta = PROVIDER_META[p] || { label: p };
    opt.textContent = meta.label;
    if (p === selected) opt.selected = true;
    sel.appendChild(opt);
  });
  wrapper.appendChild(sel);
  const meta = PROVIDER_META[selected] || PROVIDER_META[ALL_PROVIDERS[0]];
  const trigger = document.createElement('div');
  trigger.className = 'psel-trigger';
  trigger.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;cursor:pointer;outline:none;user-select:none';
  trigger.innerHTML = (meta ? logoHtml(meta, 14) : '') + '<span style="flex:1">' + esc(meta?.label || selected) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;color:var(--text3)"><polyline points="6 9 12 15 18 9"/></svg>';
  wrapper.appendChild(trigger);
  const menu = document.createElement('div');
  menu.className = 'psel-menu';
  menu.style.cssText = 'position:absolute;top:100%;left:0;right:0;background:#1a1a20;border:1px solid var(--border2);border-radius:6px;z-index:200;display:none;max-height:220px;overflow-y:auto;margin-top:2px;box-shadow:0 4px 12px rgba(0,0,0,0.4)';
  ALL_PROVIDERS.forEach(p => {
    const pm = PROVIDER_META[p] || { label: p, color: '#888' };
    const item = document.createElement('div');
    item.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:pointer;font-size:12px;color:var(--text);transition:background 0.12s';
    item.innerHTML = (pm.logo ? logoHtml(pm, 14) : '<span style="width:14px;display:inline-block"></span>') + '<span>' + esc(pm.label) + '</span>';
    item.onmouseenter = () => item.style.background = 'var(--surface3)';
    item.onmouseleave = () => item.style.background = '';
    item.onclick = (e) => {
      e.stopPropagation();
      const nm = PROVIDER_META[p] || { label: p };
      trigger.innerHTML = (nm.logo ? logoHtml(nm, 14) : '') + '<span style="flex:1">' + esc(nm.label) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;color:var(--text3)"><polyline points="6 9 12 15 18 9"/></svg>';
      menu.style.display = 'none'; sel.value = p;
      if (onChange) onChange(p);
    };
    menu.appendChild(item);
  });
  wrapper.appendChild(menu);
  trigger.onclick = (e) => { e.stopPropagation(); menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; };
  return wrapper;
}

// ---- Reasoning Effort ----
let _reData = null;

async function loadReasoningEffort() {
  try {
    _reData = await api('GET', '/api/reasoning-effort');
    renderReasoningEffort();
  } catch (e) {
    const el = document.getElementById('reAutoList');
    if (el) el.innerHTML = '<div style="font-size:12px;color:var(--red)">Failed to load: ' + esc(e.message) + '</div>';
  }
}

function renderReasoningEffort() {
  if (!_reData) return;
  const autoList = document.getElementById('reAutoList');
  const manualList = document.getElementById('reManualList');
  if (!autoList || !manualList) return;

  const EFFORT_OPTIONS = ['default','none','minimal','low','medium','high','xhigh','max'];
  const allConfigured = _reData.config?.models || {};

  // Auto-detected
  if (_reData.autoDetected && _reData.autoDetected.length > 0) {
    autoList.innerHTML = _reData.autoDetected.map(item => {
      const current = allConfigured[item.model] || 'default';
      return `<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--surface2);border-radius:8px;flex-wrap:wrap">
        <div style="flex:1;min-width:0">
          <div style="font-size:12px;font-weight:500;font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(item.model)}</div>
          <div style="font-size:11px;color:var(--text3);margin-top:1px">${esc(item.label || '')}</div>
        </div>
        <select onchange="reSetEffort(${attrArg(item.model)},this.value)"
          style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;outline:none;cursor:pointer">
          ${EFFORT_OPTIONS.map(e => `<option value="${e}" ${e === current ? 'selected' : ''}>${e}</option>`).join('')}
        </select>
        <span style="font-size:11px;padding:2px 8px;border-radius:4px;background:${current === 'default' ? 'var(--surface3)' : 'var(--accentDim)'};color:${current === 'default' ? 'var(--text3)' : 'var(--accent2)'}">
          ${current === 'default' ? 'not set' : '✓ ' + esc(current)}
        </span>
      </div>`;
    }).join('');
  } else {
    autoList.innerHTML = `<div style="font-size:12px;color:var(--text3);padding:12px;background:var(--surface2);border-radius:8px">
      No reasoning models detected in your current model map. Add DeepSeek R-series, NVIDIA stepfun, or OpenAI o-series models to the Models tab first.
    </div>`;
  }

  // Manual overrides (anything in config that's not auto-detected)
  const autoModels = new Set((_reData.autoDetected || []).map(x => x.model));
  const manualEntries = Object.entries(allConfigured).filter(([m]) => !autoModels.has(m));
  if (manualEntries.length === 0) {
    manualList.innerHTML = '<div style="font-size:12px;color:var(--text3)">None.</div>';
  } else {
    manualList.innerHTML = manualEntries.map(([model, effort]) => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--surface2);border-radius:8px">
        <span style="flex:1;font-size:12px;font-family:var(--mono)">${esc(model)}</span>
        <select onchange="reSetEffort(${attrArg(model)},this.value)"
          style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;outline:none">
          ${EFFORT_OPTIONS.map(e => `<option value="${e}" ${e === effort ? 'selected' : ''}>${e}</option>`).join('')}
        </select>
        <button onclick="reRemove(${attrArg(model)})" title="Remove"
          style="background:transparent;border:none;color:var(--text3);cursor:pointer;font-size:14px;padding:2px 6px"
          onmouseenter="this.style.color='var(--red)'" onmouseleave="this.style.color='var(--text3)'">✕</button>
      </div>`).join('');
  }
}

async function reSetEffort(model, effort) {
  try {
    const r = await api('POST', '/api/reasoning-effort', { model, effort });
    if (r.ok) {
      toast('Effort set: ' + model + ' → ' + effort);
      await loadReasoningEffort();
    } else toast('Save failed: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Error: ' + e.message, true); }
}

async function reRemove(model) {
  await reSetEffort(model, 'default');
}

async function reAddManual() {
  const model = document.getElementById('reManualModel').value.trim();
  const effort = document.getElementById('reManualEffort').value;
  if (!model) { toast('Enter a model name', true); return; }
  await reSetEffort(model, effort);
  document.getElementById('reManualModel').value = '';
}

// ---- Browse Tab ----
let _browseProvider = '';
window._fetchedModels = {};
window._toggledModels = {};

function browseInit() {
  const container = document.getElementById('browseProviderSelect');
  if (!container || !ALL_PROVIDERS.length) return;
  container.innerHTML = '';
  const selected = ALL_PROVIDERS.includes(_browseProvider) ? _browseProvider : ALL_PROVIDERS[0];
  const psel = createProviderSelect(selected, selectBrowseProvider);
  container.appendChild(psel);
  selectBrowseProvider(selected);
  primeModelCache();
}

function selectBrowseProvider(provider) {
  _browseProvider = provider;
  // An ad-hoc key belongs to the chosen provider; never reuse it after switching.
  document.getElementById('browseApiKey').value = '';
  document.getElementById('browseSearch').value = '';
  document.getElementById('browseFetchStatus').textContent = '';
  document.getElementById('browseResultsPanel').style.display = window._fetchedModels[provider] ? 'block' : 'none';
  if (window._fetchedModels[provider]) renderBrowseModels();
}

async function primeModelCache() {
  try {
    const data = await api('GET', '/api/provider-models');
    if (!data || !data.providers) return;
    for (const p of data.providers) {
      if (p.models && p.models.length && !window._fetchedModels[p.provider]) {
        window._fetchedModels[p.provider] = p.models;
        if (!window._toggledModels[p.provider]) window._toggledModels[p.provider] = [...p.models];
      }
    }
  } catch {}
}

async function browseFetch(force) {
  const provider = _browseProvider;
  if (!provider) { toast('Select a provider first', true); return; }
  const status = document.getElementById('browseFetchStatus');
  status.textContent = force ? 'Force-refreshing...' : 'Fetching...';
  document.getElementById('browseResultsPanel').style.display = 'none';
  const apiKey = document.getElementById('browseApiKey').value.trim() || undefined;
  try {
    if (force) {
      // Clear server cache first so the next POST actually re-fetches
      await api('DELETE', '/api/provider-models/cache?provider=' + encodeURIComponent(provider)).catch(() => {});
    }
    const res = await api('POST', '/api/provider-models', { provider, apiKey, force: !!force });
    if (res && res.models && !res.error) {
      window._fetchedModels[provider] = res.models;
      window._toggledModels[provider] = [...res.models];
    }
    if (_browseProvider !== provider) return;
    if (res && res.error) {
      status.textContent = res.error;
      document.getElementById('browseResultsPanel').style.display = 'none';
    } else if (res && res.models) {
      document.getElementById('browseResultsPanel').style.display = 'block';
      renderBrowseModels();
      status.textContent = res.models.length + ' models loaded' + (force ? ' (refreshed)' : '');
    } else {
      status.textContent = 'Failed';
    }
  } catch (e) { status.textContent = 'Error: ' + e.message; }
}

function renderBrowseModels() {
  const filter = document.getElementById('browseSearch').value.trim().toLowerCase();
  const list = document.getElementById('browseModelList');
  const count = document.getElementById('browseResultCount');
  const provider = _browseProvider;
  const meta = PROVIDER_META[provider];
  const logo = meta ? logoHtml(meta, 14) : '';
  const models = filter ? (window._fetchedModels[provider]||[]).filter(m => m.toLowerCase().includes(filter)) : (window._fetchedModels[provider]||[]);
  const toggled = window._toggledModels[provider] || [];
  count.textContent = models.length + ' model' + (models.length !== 1 ? 's' : '');
  list.innerHTML = models.map(m => {
    const checked = toggled.includes(m);
    const existing = (() => {
      const pm = (window._matrixData?._provider_models) || {};
      const all = new Set(Object.keys(window._matrixData || {}).filter(k => k !== '_provider_models'));
      for (const providers of Object.values(pm)) {
        for (const v of Object.values(providers)) { if (v) all.add(String(v)); }
      }
      return all;
    })();
    return '<label style="display:flex;align-items:center;gap:8px;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:12px;font-family:var(--mono);color:var(--text2);transition:background 0.12s" onmouseenter="this.style.background=\'var(--surface1)\'" onmouseleave="this.style.background=\'\'">' +
      '<input type="checkbox" class="browse-cb" '+(checked?'checked':'')+' data-model="'+esc(m)+'" style="accent-color:var(--accent)">' +
      (logo||'') +
      '<span style="flex:1;overflow:hidden;text-overflow:ellipsis">'+esc(m)+'</span>' +
      (existing.has(m) ? '<span style="font-size:10px;color:var(--green);white-space:nowrap">✓ in config</span>' : '') +
    '</label>';
  }).join('');
  list.querySelectorAll('.browse-cb').forEach(cb => {
    cb.onchange = function() {
      if (!window._toggledModels[provider]) window._toggledModels[provider] = [];
      if (this.checked) { if (!window._toggledModels[provider].includes(this.dataset.model)) window._toggledModels[provider].push(this.dataset.model); }
      else { window._toggledModels[provider] = window._toggledModels[provider].filter(m => m !== this.dataset.model); }
      updateToggleAllState();
    };
  });
  updateToggleAllState();
}

function updateToggleAllState() {
  const provider = _browseProvider;
  const models = window._fetchedModels[provider] || [];
  const toggled = window._toggledModels[provider] || [];
  const ta = document.getElementById('browseToggleAll');
  if (!ta) return;
  const allChecked = models.length > 0 && models.every(m => toggled.includes(m));
  ta.checked = allChecked;
  ta.indeterminate = !allChecked && models.some(m => toggled.includes(m));
}

function browseToggleAllChange() {
  const provider = _browseProvider;
  const ta = document.getElementById('browseToggleAll');
  const allModels = window._fetchedModels[provider] || [];
  if (ta.checked) { window._toggledModels[provider] = [...allModels]; }
  else { window._toggledModels[provider] = []; }
  renderBrowseModels();
}

async function browseAddSelected() {
  const provider = _browseProvider;
  if (!provider) return;
  const toggled = window._toggledModels[provider] || [];
  if (toggled.length === 0) { toast('No models selected', true); return; }
  // Check what's already in the matrix
  const existing = new Set();
  const pm = (window._matrixData?._provider_models) || {};
  for (const [alias, providers] of Object.entries(pm)) {
    for (const [p, v] of Object.entries(providers)) {
      if (p === provider && v) existing.add(alias + '|' + v);
    }
  }
  let added = 0;
  if (!window._matrixData) window._matrixData = {};
  if (!window._matrixData._provider_models) window._matrixData._provider_models = {};
  toggled.forEach(model => {
    const key = model + '|' + model;
    if (!existing.has(key)) {
      window._matrixData._provider_models[model] = window._matrixData._provider_models[model] || {};
      window._matrixData._provider_models[model][provider] = model;
      existing.add(key);
      added++;
    }
  });
  if (added === 0) { toast('Models already in config'); return; }
  toast('Added ' + added + ' model' + (added !== 1 ? 's' : '') + ', saving...');
  await saveModels();
  const modelsTab = document.querySelector('.nav-item[data-tab="models"]');
  if (modelsTab) modelsTab.click();
}
