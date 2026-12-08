// ---- Models ----
// ---- Cert, Auth, Webhook ----
async function loadCertInfo() {
  const el = document.getElementById('certInfo');
  if (!el) return;
  try {
    const c = await api('GET', '/api/cert');
    if (c.status === 'not-required') { el.textContent = c.message; return; }
    if (c.status === 'missing') { el.innerHTML = '<p style="color:var(--text3)">No TLS certificate found. Generate with <code style="background:var(--surface2);padding:2px 5px;border-radius:3px">node scripts/gen-certs.mjs</code></p>'; return; }
    if (c.status === 'error') { el.innerHTML = '<p style="color:var(--red)">Error reading cert: '+esc(c.error)+'</p>'; return; }
    const expiring = c.daysRemaining < 30;
    el.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:11px">
      <tr><td style="padding:4px 8px;color:var(--text3)">Subject</td><td style="padding:4px 8px;font-family:var(--mono)">${esc(c.subject||'—')}</td></tr>
      <tr><td style="padding:4px 8px;color:var(--text3)">Issuer</td><td style="padding:4px 8px;font-family:var(--mono)">${esc(c.issuer||'—')}</td></tr>
      <tr><td style="padding:4px 8px;color:var(--text3)">Valid From</td><td style="padding:4px 8px">${esc(c.validFrom||'—')}</td></tr>
      <tr><td style="padding:4px 8px;color:var(--text3)">Valid To</td><td style="padding:4px 8px">${esc(c.validTo||'—')} <span style="color:${expiring?'var(--red)':'var(--green)'};font-weight:600">(${Number(c.daysRemaining)||0} days${expiring?' — EXPIRING SOON':''})</span></td></tr>
      <tr><td style="padding:4px 8px;color:var(--text3)">Fingerprint</td><td style="padding:4px 8px;font-family:var(--mono);font-size:10px">${esc(c.fingerprint||'—')}</td></tr>
    </table>`;
  } catch { el.innerHTML = '<p style="color:var(--text3)">Failed to load cert info</p>'; }
}

// Also update auth status from /api/status
// This is called from reloadAll() which already fetches status
function updateAuthStatus(s) {
  const dot = document.getElementById('authStatusDot');
  const text = document.getElementById('authStatusText');
  const warn = document.getElementById('authWarning');
  const uname = document.getElementById('authUsername');
  if (!dot || !text) return;
  if (s.dashboardAuth) {
    dot.style.background = 'var(--green)';
    text.textContent = 'Basic auth is enabled';
    text.style.color = 'var(--green)';
    if (warn) warn.style.display = 'none';
    if (uname) uname.placeholder = 'Update username (leave empty to keep current)';
  } else {
    dot.style.background = 'var(--text3)';
    text.textContent = 'Auth not configured — dashboard is publicly accessible';
    text.style.color = 'var(--text3)';
    if (uname) uname.placeholder = 'Username';
  }
}

async function saveAuth() {
  const uname = document.getElementById('authUsername');
  const curPass = document.getElementById('authCurrentPassword');
  const pass = document.getElementById('authPassword');
  const btn = document.getElementById('authSaveBtn');
  const warn = document.getElementById('authWarning');
  if (!uname || !pass || !btn) return;
  const username = uname.value.trim();
  const currentPassword = curPass ? curPass.value : undefined;
  const password = pass.value;
  if (!username || !password) { toast('Username and password are required', true); return; }
  if (curPass && !currentPassword) { toast('Current password is required', true); return; }
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const payload = currentPassword !== undefined ? { username, password, currentPassword } : { username, password };
    const r = await api('POST', '/api/auth/configure', payload);
    if (r.ok) {
      toast('Auth credentials saved. Other sessions were invalidated.');
      if (warn) warn.style.display = 'block';
      if (curPass) curPass.value = '';
      pass.value = '';
      uname.value = '';
      reloadAll();
    } else toast('Save failed: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Save failed: ' + e.message, true); }
  btn.disabled = false; btn.textContent = 'Save';
}

async function disableAuth() {
  if (!confirm('Remove dashboard authentication? The dashboard will become publicly accessible.')) return;
  const btn = document.getElementById('authDisableBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Disabling...'; }
  try {
    const r = await api('POST', '/api/auth/disable');
    if (r.ok) { toast('Auth disabled'); reloadAll(); }
    else toast('Failed to disable auth: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Failed to disable auth: ' + e.message, true); }
  if (btn) { btn.disabled = false; btn.textContent = 'Disable Auth'; }
}

// ---- Webhook ----
function loadWebhook() {
  const input = document.getElementById('webhookUrlInput');
  if (!input) return;
  api('GET', '/api/status').then(s => {
    input.value = s.failoverWebhookUrl || '';
  }).catch(() => {});
}

async function saveWebhook() {
  const input = document.getElementById('webhookUrlInput');
  const btn = document.getElementById('webhookSaveBtn');
  if (!input || !btn) return;
  const url = input.value.trim();
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const r = await api('POST', '/api/webhook/configure', { url });
    if (r.ok) { toast('Webhook URL saved'); reloadAll(); }
    else toast('Save failed: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Save failed: ' + e.message, true); }
  btn.disabled = false; btn.textContent = 'Save';
}

async function clearWebhook() {
  if (!confirm('Remove the webhook URL?')) return;
  try {
    const r = await api('POST', '/api/webhook/configure', { url: '' });
    if (r.ok) { toast('Webhook URL cleared'); reloadAll(); }
    else toast('Failed to clear: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Failed to clear: ' + e.message, true); }
}

async function testWebhook() {
  const btn = document.getElementById('webhookTestBtn');
  const result = document.getElementById('webhookTestResult');
  if (!btn || !result) return;
  btn.disabled = true; btn.textContent = 'Sending...';
  try {
    const r = await api('POST', '/api/webhook-test');
    if (r.ok) { result.textContent = '✓ Sent (status '+r.status+')'; result.style.color = 'var(--green)'; }
    else { result.textContent = '✕ Failed: '+(r.error||r.status); result.style.color = 'var(--red)'; }
  } catch (e) { result.textContent = '✕ Error'; result.style.color = 'var(--red)'; }
  btn.disabled = false; btn.textContent = 'Test Webhook';
  setTimeout(() => { result.textContent = ''; }, 5000);
}

let _modelConfig = null; // full models.json data
let _routingMode = 'priority-chain';

async function loadModelConfig() {
  try {
    await loadProviderMetadata();
    _modelConfig = await api('GET', '/api/models');
    _routingMode = _modelConfig._routing_mode || 'priority-chain';
    // Update mode toggle UI
    document.querySelectorAll('#routingModeToggle .mode-toggle-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === _routingMode);
    });
    const pcs = document.getElementById('priorityChainSection');
    if (pcs) pcs.style.display = _routingMode === 'priority-chain' ? 'block' : 'none';
  } catch (e) { console.error('[modelConfig] Failed to load models:', e); }
  try { renderPriorityChain(); } catch (e) { console.error('[modelConfig] renderPriorityChain failed:', e); }
  try { renderModelCards(); } catch (e) { console.error('[modelConfig] renderModelCards failed:', e); }
  try { renderUtilityModels(); } catch (e) { console.error('[modelConfig] renderUtilityModels failed:', e); }
  try { initCustomModelMapping(); renderCustomModelMappings(); } catch (e) {}
}

function setRoutingMode(mode) {
  _routingMode = mode;
  document.querySelectorAll('#routingModeToggle .mode-toggle-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
}

function renderPriorityChain() {
  const container = document.getElementById('providerPriorityList');
  if (!container) return;
  const priority = _modelConfig?._global_provider_priority || [];
  const providers = _modelConfig?.providers || [];
  renderProviderPriority(priority, providers);
}

const MODEL_GROUPS = [
  { alias: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', category: 'Google Gemini', color: '#4285f4', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/googlegemini.svg', logoMask: true, variants: ['gemini-3.5-flash-extra-low', 'gemini-3.5-flash-low', 'gemini-3-flash-agent'], variantLabels: ['Low', 'Medium', 'High'] },
  { alias: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', category: 'Google Gemini', color: '#4285f4', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/googlegemini.svg', logoMask: true, variants: ['gemini-3.1-pro-low', 'gemini-3.1-pro-high'], variantLabels: ['Low', 'High'] },
  { alias: 'claude-sonnet-4-6-thinking', label: 'Claude Sonnet 4.6', category: 'Anthropic', color: '#d97757', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/anthropic.svg', logoMask: true, variants: [], variantLabels: [] },
  { alias: 'claude-opus-4-6-thinking', label: 'Claude Opus 4.6', category: 'Anthropic', color: '#d97757', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/anthropic.svg', logoMask: true, variants: [], variantLabels: [] },
  { alias: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B', category: 'OpenAI', color: '#10a37f', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/openai.svg', logoMask: true, variants: [], variantLabels: [] },
];

function renderModelCards() {
  const grid = document.getElementById('modelCardsGrid');
  if (!grid) return;
  const pm = _modelConfig?._provider_models || {};

  // Track which models have variants configured (to disable main model)
  const variantConfigured = {};
  MODEL_GROUPS.forEach(group => {
    if (group.variants.length > 0) {
      const hasVariantConfig = group.variants.some(v => pm[v] && Object.keys(pm[v]).length > 0);
      variantConfigured[group.alias] = hasVariantConfig;
    }
  });

  grid.innerHTML = MODEL_GROUPS.map(group => {
    const perProvider = pm[group.alias] || {};
    const firstProvider = Object.keys(perProvider)[0] || '';
    const firstModel = perProvider[firstProvider] || '';
    const hasVariants = group.variants.length > 0;
    const variantsDisabled = variantConfigured[group.alias];

    let variantsHtml = '';
    if (hasVariants) {
      variantsHtml = `<div class="model-card-variants">
        <div class="variant-label">Variants</div>
        ${group.variants.map((v, vi) => {
          const vPerProvider = pm[v] || {};
          const vProvider = Object.keys(vPerProvider)[0] || firstProvider || '';
          const vModel = vPerProvider[vProvider] || '';
          return `<div class="variant-row">
            <span class="variant-name">${group.variantLabels[vi]}</span>
            <div style="flex:1;display:flex;gap:6px;align-items:center;min-width:0">
              <div id="prov_${v}" style="flex-shrink:0;min-width:90px"></div>
              <div id="model_${v}" style="flex:1;min-width:0"></div>
            </div>
          </div>`;
        }).join('')}
      </div>`;
    }

    const logoHtml = group.logo
      ? (group.logoMask
        ? `<span style="display:inline-block;width:28px;height:28px;mask-image:url(${esc(group.logo)});-webkit-mask-image:url(${esc(group.logo)});mask-size:contain;-webkit-mask-size:contain;background:${esc(group.color)};flex-shrink:0"></span>`
        : `<img src="${esc(group.logo)}" referrerpolicy="no-referrer" style="width:28px;height:28px;border-radius:6px;flex-shrink:0" onerror="this.style.display='none'">`)
      : `<div class="model-card-icon" style="background:${esc(group.color)}18;color:${esc(group.color)}">${esc(group.icon || '')}</div>`;

    const mainDisabled = hasVariants && variantsDisabled;
    const mainHint = hasVariants
      ? (variantsDisabled
        ? '<span style="font-weight:400;text-transform:none;letter-spacing:0;font-size:10px;color:var(--text3)"> (variants configured — main model disabled)</span>'
        : '<span style="font-weight:400;text-transform:none;letter-spacing:0;font-size:10px;color:var(--text3)"> (click to select, dbl-click to edit)</span>')
      : '<span style="font-weight:400;text-transform:none;letter-spacing:0;font-size:10px;color:var(--text3)">(click to select, dbl-click to edit)</span>';

    return `<div class="model-card" data-alias="${esc(group.alias)}">
      <div class="model-card-header">
        ${logoHtml}
        <div class="model-card-name">${esc(group.label)}</div>
        <div class="model-card-badge" style="background:${group.color}14;color:${group.color}">${esc(group.category)}</div>
      </div>
      <div class="model-card-body">
        <div class="model-card-field">
          <label>Provider${mainDisabled ? ' <span style="color:var(--text3)">(disabled)</span>' : ''}</label>
          <div id="prov_${group.alias}" style="min-width:0;${mainDisabled ? 'opacity:0.5;pointer-events:none' : ''}"></div>
        </div>
        <div class="model-card-field">
          <label>Model Name ${mainHint}</label>
          <div id="model_${group.alias}" style="min-width:0;${mainDisabled ? 'opacity:0.5;pointer-events:none' : ''}"></div>
        </div>
        ${variantsHtml}
      </div>
    </div>`;
  }).join('');

  // Now attach Browse-style resolver selects to each DOM container
  MODEL_GROUPS.forEach(group => {
    const perProvider = pm[group.alias] || {};
    const primaryProv = Object.keys(perProvider)[0] || '';
    const primaryModel = perProvider[primaryProv] || '';
    const hasVariants = group.variants.length > 0;
    const variantsDisabled = variantConfigured[group.alias];

    // Only attach main model fields if no variants are configured
    if (!variantsDisabled) {
      attachModelField('model_' + group.alias, group.alias, primaryProv, primaryModel);
      attachProviderField('prov_' + group.alias, group.alias, primaryProv, (newProv) => {
        const pm2 = _modelConfig._provider_models || {};
        if (!pm2[group.alias]) pm2[group.alias] = {};
        const oldModel = pm2[group.alias][primaryProv] || '';
        pm2[group.alias] = {};
        pm2[group.alias][newProv] = oldModel || '';
        _modelConfig._provider_models = pm2;
        attachModelField('model_' + group.alias, group.alias, newProv, oldModel || '');
        renderUtilityModels();
      });
    } else {
      // Clear the containers when disabled
      const provEl = document.getElementById('prov_' + group.alias);
      const modelEl = document.getElementById('model_' + group.alias);
      if (provEl) provEl.innerHTML = '<span style="color:var(--text3);font-size:12px">Configure variants below</span>';
      if (modelEl) modelEl.innerHTML = '<span style="color:var(--text3);font-size:12px">Configure variants below</span>';
    }

    group.variants.forEach(v => {
      const vPerProvider = pm[v] || {};
      const vProv = Object.keys(vPerProvider)[0] || primaryProv || '';
      const vModel = vPerProvider[vProv] || '';
      attachModelField('model_' + v, v, vProv, vModel);
      attachProviderField('prov_' + v, v, vProv, (newProv) => {
        const pm2 = _modelConfig._provider_models || {};
        if (!pm2[v]) pm2[v] = {};
        const oldModel = pm2[v][vProv] || '';
        pm2[v] = {};
        pm2[v][newProv] = oldModel || '';
        _modelConfig._provider_models = pm2;
        attachModelField('model_' + v, v, newProv, oldModel || '');
        renderUtilityModels();
        // Re-render to update main model disabled state
        renderModelCards();
      });
    });
  });
}

function attachProviderField(containerId, alias, selected, onChange) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  const meta = PROVIDER_META[selected] || PROVIDER_META[ALL_PROVIDERS[0]];
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%';
  wrapper.className = 'psel-wrap';
  const sel = document.createElement('select');
  sel.style.cssText = 'position:absolute;opacity:0;width:0;height:0;pointer-events:none';
  ALL_PROVIDERS.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p; opt.textContent = PROVIDER_META[p]?.label || p;
    if (p === selected) opt.selected = true;
    sel.appendChild(opt);
  });
  wrapper.appendChild(sel);
  const trigger = document.createElement('div');
  trigger.className = 'psel-trigger';
  trigger.style.cssText = 'display:flex;align-items:center;gap:6px;padding:7px 10px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;cursor:pointer;outline:none;user-select:none;min-height:34px';
  trigger.innerHTML = (meta ? logoHtml(meta, 14) : '') + '<span style="flex:1">' + esc(meta?.label || selected) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;color:var(--text3);flex-shrink:0"><polyline points="6 9 12 15 18 9"/></svg>';
  wrapper.appendChild(trigger);
  const menu = document.createElement('div');
  menu.className = 'psel-menu';
  menu.style.cssText = 'position:fixed;background:#1a1a20;border:1px solid var(--border2);border-radius:6px;z-index:9999;display:none;max-height:220px;overflow-y:auto;box-shadow:0 4px 16px rgba(0,0,0,0.5)';
  ALL_PROVIDERS.forEach(p => {
    const pm2 = PROVIDER_META[p] || { label: p, color: '#888' };
    const item = document.createElement('div');
    item.style.cssText = 'display:flex;align-items:center;gap:6px;padding:7px 10px;cursor:pointer;font-size:12px;color:var(--text);transition:background 0.1s';
    item.innerHTML = (pm2.logo ? '<img src="' + esc(pm2.logo) + '" referrerpolicy="no-referrer" style="width:14px;height:14px;' + (pm2.logoMask ? 'filter:brightness(0) invert(1);opacity:0.6' : '') + '" onerror="this.style.display=\'none\'">' : '<span style="width:14px;height:14px;border-radius:50%;background:' + esc(pm2.color || '#888') + ';flex-shrink:0;display:inline-block"></span>') + '<span>' + esc(pm2.label) + '</span>';
    item.onmouseenter = () => item.style.background = 'var(--surface3)';
    item.onmouseleave = () => item.style.background = '';
    item.onclick = (e) => {
      e.stopPropagation();
      const nm = PROVIDER_META[p] || { label: p };
      trigger.innerHTML = (nm.logo ? '<img src="' + esc(nm.logo) + '" referrerpolicy="no-referrer" style="width:14px;height:14px;' + (nm.logoMask ? 'filter:brightness(0) invert(1);opacity:0.6' : '') + '" onerror="this.style.display=\'none\'">' : '<span style="width:14px;height:14px;border-radius:50%;background:' + esc(nm.color || '#888') + ';flex-shrink:0;display:inline-block"></span>') + '<span style="flex:1">' + esc(nm.label) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;color:var(--text3);flex-shrink:0"><polyline points="6 9 12 15 18 9"/></svg>';
      menu.style.display = 'none'; sel.value = p;
      if (onChange) onChange(p);
    };
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  menu._trigger = trigger;
  trigger.onclick = (e) => {
    e.stopPropagation();
    if (menu.style.display === 'block') { menu.style.display = 'none'; return; }
    var r = trigger.getBoundingClientRect();
    var spaceBelow = window.innerHeight - r.bottom;
    var menuH = Math.min(220, ALL_PROVIDERS.length * 36 + 8);
    if (spaceBelow < menuH && r.top > menuH) {
      menu.style.top = (r.top - menuH - 2) + 'px';
    } else {
      menu.style.top = (r.bottom + 2) + 'px';
    }
    menu.style.left = r.left + 'px';
    menu.style.width = r.width + 'px';
    menu.style.display = 'block';
  };
  container.appendChild(wrapper);
}

function attachModelField(containerId, alias, provider, modelName) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (container._modelMenu) container._modelMenu.remove();
  container.innerHTML = '';
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%';
  const hi = document.createElement('input');
  hi.type = 'hidden'; hi.className = 'rsel-value'; hi.value = modelName || '';
  wrapper.appendChild(hi);
  const trigger = document.createElement('div');
  trigger.className = 'rsel-trigger';
  trigger.style.cssText = 'display:flex;align-items:center;gap:4px;padding:7px 10px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:13px;font-family:var(--mono);cursor:pointer;outline:none;user-select:none;min-height:34px';
  const pm = PROVIDER_META[provider] || PROVIDER_META.openrouter;
  trigger.innerHTML = '<span style="display:inline-flex;width:14px;height:14px;flex-shrink:0">' + logoHtml(pm, 14) + '</span><span class="rsel-text" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:' + (modelName ? 'var(--text)' : 'var(--text3)') + '">' + esc(modelName || 'Select model...') + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;flex-shrink:0;color:var(--text3)"><polyline points="6 9 12 15 18 9"/></svg>';
  wrapper.appendChild(trigger);
  const menu = document.createElement('div');
  menu.className = 'rsel-menu';
  menu.style.cssText = 'position:fixed;background:#1a1a20;border:1px solid var(--border2);border-radius:6px;z-index:9999;display:none;max-height:280px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.5)';
  const search = document.createElement('input');
  search.placeholder = 'Search or type a model name...';
  search.setAttribute('aria-label', 'Search or enter ' + (PROVIDER_META[provider]?.label || provider) + ' model name');
  search.style.cssText = 'width:100%;padding:7px 10px;border:none;border-bottom:1px solid var(--border2);background:transparent;color:var(--text);font-size:11px;font-family:var(--mono);outline:none';
  menu.appendChild(search);
  const manual = document.createElement('button');
  manual.type = 'button';
  manual.className = 'rsel-manual';
  manual.style.cssText = 'width:100%;padding:8px 10px;border:0;border-bottom:1px solid var(--border2);background:var(--accentDim);color:var(--accent2);font-size:12px;text-align:left;cursor:pointer';
  manual.hidden = true;
  menu.appendChild(manual);
  const list = document.createElement('div');
  list.style.cssText = 'max-height:220px;overflow-y:auto';
  menu.appendChild(list);
  function selectModel(value) {
    const selected = String(value || '').trim();
    if (!selected) return;
    hi.value = selected;
    const text = trigger.querySelector('.rsel-text');
    text.textContent = selected;
    text.style.color = 'var(--text)';
    menu.style.display = 'none';
    // The custom-mapping form is a draft until its Add button is pressed.
    if (containerId !== 'customModelResolved') setModelName(alias, provider, selected);
  }
  manual.onclick = function(e) { e.stopPropagation(); selectModel(search.value); };
  function renderList(filter) {
    const enabled = window._toggledModels?.[provider] || [];
    const cached = enabled.length ? enabled : window._fetchedModels?.[provider] || [];
    const filtered = filter ? cached.filter(m => m.toLowerCase().includes(filter.toLowerCase())) : cached.slice(0, 80);
    manual.hidden = !filter.trim();
    manual.textContent = 'Use model name: ' + filter.trim();
    list.innerHTML = filtered.map(m => {
      const sel2 = m === hi.value;
      return '<div class="rsel-item" data-model="' + esc(m) + '" style="display:flex;align-items:center;gap:6px;padding:6px 10px;cursor:pointer;font-size:12px;font-family:var(--mono);color:' + (sel2 ? 'var(--accent2)' : 'var(--text2)') + ';transition:background 0.1s' + (sel2 ? ';background:var(--accentDim)' : '') + '">' +
        (sel2 ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;flex-shrink:0"><polyline points="20 6 9 17 4 12"/></svg>' : '<span style="width:10px;flex-shrink:0"></span>') +
        '<span style="flex:1;overflow:hidden;text-overflow:ellipsis">' + esc(m) + '</span></div>';
    }).join('');
    list.querySelectorAll('.rsel-item').forEach(el => {
      el.onclick = function(e) {
        e.stopPropagation();
        selectModel(this.dataset.model);
      };
    });
    if (!filtered.length) {
      const hint = document.createElement('div');
      hint.style.cssText = 'padding:10px;color:var(--text3);font-size:11px';
      hint.textContent = filter.trim() ? 'Press Enter to use this model name.' : 'Type a model name, or discover models in Browse.';
      list.appendChild(hint);
    }
  }
  renderList('');
  document.body.appendChild(menu);
  container._modelMenu = menu;
  menu._trigger = trigger;
  trigger.onclick = function(e) {
    e.stopPropagation();
    if (menu.style.display === 'block') { menu.style.display = 'none'; return; }
    var r = trigger.getBoundingClientRect();
    var spaceBelow = window.innerHeight - r.bottom;
    var cached = window._toggledModels?.[provider] || window._fetchedModels?.[provider] || [];
    var menuH = Math.min(280, Math.max(110, cached.length * 32 + 80));
    if (spaceBelow < menuH && r.top > menuH) {
      menu.style.top = (r.top - menuH - 2) + 'px';
    } else {
      menu.style.top = (r.bottom + 2) + 'px';
    }
    menu.style.left = r.left + 'px';
    menu.style.width = r.width + 'px';
    menu.style.display = 'block';
    search.value = ''; renderList(''); setTimeout(() => search.focus(), 50);
  };
  search.oninput = function() { renderList(this.value); };
  search.onkeydown = function(e) {
    if (e.key === 'Escape') menu.style.display = 'none';
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (search.value.trim()) selectModel(search.value);
      else { const fi = list.querySelector('.rsel-item'); if (fi) fi.click(); }
    }
  };
  wrapper.updateProvider = function(newProvider) {
    provider = newProvider;
    const nm = PROVIDER_META[newProvider] || PROVIDER_META.openrouter;
    const logoEl = trigger.querySelector('span[style*="inline-flex"]');
    if (logoEl) logoEl.innerHTML = logoHtml(nm, 14);
    search.setAttribute('aria-label', 'Search or enter ' + (nm.label || newProvider) + ' model name');
    renderList(search.value);
  };
  container.appendChild(wrapper);
}

function createModelNameFieldHtml(alias, provider, modelName, context) {
  const display = modelName || 'Not configured';
  const color = modelName ? 'var(--text)' : 'var(--text3)';
  return `<div class="model-name-field" data-alias="${esc(alias)}" data-context="${esc(context)}">
    <div class="model-name-display" onclick="onModelNameClick(event, this)" ondblclick="onModelNameDblClick(event, this)">
      <span class="model-name-text" style="color:${color}">${esc(display)}</span>
      <span class="model-name-edit-icon">✎</span>
    </div>
    <input class="model-name-edit" type="text" style="display:none" value="${esc(modelName)}"
      onblur="onModelNameEditBlur(this)" onkeydown="if(event.key==='Enter')this.blur();if(event.key==='Escape'){this.dataset.cancel='1';this.blur()}">
  </div>`;
}

function onProviderChange(sel, alias, context) {
  const provider = sel.value;
  const pm = _modelConfig._provider_models || {};
  if (!pm[alias]) pm[alias] = {};
  const oldProvider = Object.keys(pm[alias])[0];
  if (oldProvider && oldProvider !== provider) {
    const oldModel = pm[alias][oldProvider];
    delete pm[alias][oldProvider];
    pm[alias][provider] = oldModel || '';
  }
  _modelConfig._provider_models = pm;
  // Re-render to update model name display
  renderModelCards();
  renderUtilityModels();
}

function onModelNameClick(e, display) {
  e.stopPropagation();
  const field = display.closest('.model-name-field');
  const alias = field.dataset.alias;
  const editInput = field.querySelector('.model-name-edit');
  const provider = field.closest('.model-card')?.querySelector('select')?.value || 'openrouter';
  const models = window._toggledModels[provider] || window._fetchedModels[provider] || [];

  if (models.length === 0) {
    // Try lazy fetch
    api('GET', '/api/provider-models?provider=' + encodeURIComponent(provider)).then(r => {
      if (r && r.models && r.models.length) {
        window._fetchedModels[provider] = r.models;
        window._toggledModels[provider] = [...r.models];
        showModelDropdown(field, alias, provider, r.models);
      } else {
        toast('No cached models for ' + provider + ' — use Browse tab to fetch', true);
      }
    }).catch(() => {});
    return;
  }
  showModelDropdown(field, alias, provider, models);
}

function showModelDropdown(field, alias, provider, models) {
  const existing = document.querySelector('._dropdown-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = '_dropdown-overlay';
  const search = document.createElement('input');
  search.className = '_dropdown-search';
  search.placeholder = 'Search ' + (PROVIDER_META[provider]?.label || provider) + ' models...';
  overlay.appendChild(search);
  const list = document.createElement('div');
  list.className = '_dropdown-list';
  overlay.appendChild(list);

  const currentVal = _modelConfig._provider_models?.[alias]?.[provider] || '';

  function renderItems(filter) {
    const filtered = filter ? models.filter(m => m.toLowerCase().includes(filter.toLowerCase())) : models.slice(0, 80);
    list.innerHTML = filtered.map(m => {
      const sel = m === currentVal;
      return `<div class="_dropdown-item${sel ? ' selected' : ''}" data-model="${esc(m)}">${sel ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:10px;height:10px;flex-shrink:0"><polyline points="20 6 9 17 4 12"/></svg>' : '<span style="width:10px;flex-shrink:0"></span>'}<span>${esc(m)}</span></div>`;
    }).join('');
    list.querySelectorAll('._dropdown-item').forEach(el => {
      el.addEventListener('mousedown', e => {
        e.preventDefault();
        const model = el.dataset.model;
        setModelName(alias, provider, model);
        overlay.remove();
      });
    });
  }

  renderItems('');
  search.addEventListener('input', () => renderItems(search.value));
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape') overlay.remove();
    if (e.key === 'Enter') { const first = list.querySelector('._dropdown-item'); if (first) first.dispatchEvent(new MouseEvent('mousedown')); }
  });

  document.body.appendChild(overlay);
  const rect = field.querySelector('.model-name-display').getBoundingClientRect();
  overlay.style.left = rect.left + 'px';
  overlay.style.top = (rect.bottom + 4) + 'px';
  if (rect.left + 380 > window.innerWidth) overlay.style.left = (window.innerWidth - 390) + 'px';
  setTimeout(() => search.focus(), 30);

  const close = (e) => { if (!overlay.contains(e.target)) { overlay.remove(); document.removeEventListener('mousedown', close); } };
  setTimeout(() => document.addEventListener('mousedown', close), 100);
}

function onModelNameDblClick(e, display) {
  e.stopPropagation();
  const field = display.closest('.model-name-field');
  const displayEl = field.querySelector('.model-name-display');
  const editInput = field.querySelector('.model-name-edit');
  displayEl.style.display = 'none';
  editInput.style.display = 'block';
  editInput.focus();
  editInput.select();
}

function onModelNameEditBlur(input) {
  if (input.dataset.cancel) { input.dataset.cancel = ''; input.style.display = 'none'; input.closest('.model-name-field').querySelector('.model-name-display').style.display = ''; return; }
  const field = input.closest('.model-name-field');
  const alias = field.dataset.alias;
  const display = field.querySelector('.model-name-display');
  const text = field.querySelector('.model-name-text');
  const model = input.value.trim();
  const provider = field.closest('.model-card')?.querySelector('select')?.value || 'openrouter';
  setModelName(alias, provider, model);
  input.style.display = 'none';
  display.style.display = '';
}

function setModelName(alias, provider, model) {
  const pm = _modelConfig._provider_models || {};
  if (!pm[alias]) pm[alias] = {};
  if (provider) pm[alias][provider] = model;
  _modelConfig._provider_models = pm;
  if (alias === 'default') {
    _modelConfig._default_model = model;
    _modelConfig._default_provider = provider;
  }
  renderModelCards();
  renderUtilityModels();
}

function renderUtilityModels() {
  const defaultProvContainer = document.getElementById('defaultProviderSelect');
  if (defaultProvContainer) {
    const currentDefault = _modelConfig?._default_provider || (_modelConfig?._global_provider_priority?.[0]) || 'zen';
    attachProviderField('defaultProviderSelect', 'default', currentDefault, function(val) {
      _modelConfig._default_provider = val;
      attachModelField('defaultModelSelect', 'default', val, _modelConfig._default_model || '');
    });
    attachModelField('defaultModelSelect', 'default', currentDefault, _modelConfig._default_model || '');
  }
  renderFallbackConfigList();
  renderContextWindowList();

  // Initialize fallback provider selector
  const fpContainer = document.getElementById('fallbackProviderSelect');
  if (fpContainer && !fpContainer.querySelector('.rsel-trigger')) {
    const firstProv = _modelConfig?._global_provider_priority?.[0] || 'zen';
    attachProviderField('fallbackProviderSelect', 'fallback', firstProv, () => {});
  }
}

function renderModelFallbackList() {
  const container = document.getElementById('modelFallbackList');
  if (!container || !_modelConfig) return;

  const pm = _modelConfig._provider_models || {};
  const fallbackModels = [];

  for (const [alias, providers] of Object.entries(pm)) {
    if (alias === 'default') continue;
    for (const [provider, model] of Object.entries(providers)) {
      if (Array.isArray(model) && model.length > 1) {
        fallbackModels.push({ alias, provider, models: model });
      }
    }
  }

  if (fallbackModels.length === 0) {
    container.innerHTML = '<p style="color:var(--text3);margin:0;font-size:12px">No model fallbacks configured. All models use single provider mappings.</p>';
    return;
  }

  container.innerHTML = fallbackModels.map(({ alias, provider, models }) => {
    const modelList = models.map((m, i) => {
      const isPrimary = i === 0;
      return `<div style="display:flex;align-items:center;gap:4px">
        <span style="display:inline-block;padding:2px 8px;border-radius:4px;font-family:var(--mono);font-size:11px;${isPrimary ? 'background:var(--accentDim);color:var(--accent2)' : 'background:var(--surface2);color:var(--text3)'}">${isPrimary ? 'Primary' : 'Fallback ' + i}: ${esc(m)}</span>
        ${!isPrimary ? `<button class="btn btn-sm btn-ghost" onclick="removeFallbackModel(${attrArg(alias)},${attrArg(provider)},${i})" style="font-size:10px;padding:2px 4px;color:var(--text3)">✕</button>` : ''}
      </div>`;
    }).join('');
    return `<div style="padding:8px 12px;background:var(--surface2);border-radius:6px;margin-bottom:6px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-weight:600;color:var(--text)">${esc(alias)}</span>
          <span style="color:var(--text3)">→</span>
          <span style="color:var(--accent2)">${esc(provider)}</span>
        </div>
        <button class="btn btn-sm btn-ghost" onclick="removeFallbackConfig(${attrArg(alias)},${attrArg(provider)})" style="font-size:10px;padding:2px 6px;color:var(--text3)">Remove All</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${modelList}</div>
    </div>`;
  }).join('');
}

function renderFallbackConfigList() {
  const container = document.getElementById('fallbackConfigList');
  if (!container || !_modelConfig) return;

  const pm = _modelConfig._provider_models || {};
  const fallbackModels = [];

  for (const [alias, providers] of Object.entries(pm)) {
    if (alias === 'default') continue;
    for (const [provider, model] of Object.entries(providers)) {
      if (Array.isArray(model) && model.length > 1) {
        fallbackModels.push({ alias, provider, models: model });
      }
    }
  }

  if (fallbackModels.length === 0) {
    container.innerHTML = '<p style="color:var(--text3);margin:0;font-size:12px">No model fallbacks configured. All models use single provider mappings.</p>';
    return;
  }

  container.innerHTML = fallbackModels.map(({ alias, provider, models }) => {
    const modelList = models.map((m, i) => {
      const isPrimary = i === 0;
      return `<div style="display:flex;align-items:center;gap:4px">
        <span style="display:inline-block;padding:2px 8px;border-radius:4px;font-family:var(--mono);font-size:11px;${isPrimary ? 'background:var(--accentDim);color:var(--accent2)' : 'background:var(--surface2);color:var(--text3)'}">${isPrimary ? 'Primary' : 'Fallback ' + i}: ${esc(m)}</span>
        ${!isPrimary ? `<button class="btn btn-sm btn-ghost" onclick="removeFallbackModel(${attrArg(alias)},${attrArg(provider)},${i})" style="font-size:10px;padding:2px 4px;color:var(--text3)">✕</button>` : ''}
      </div>`;
    }).join('');
    return `<div style="padding:8px 12px;background:var(--surface2);border-radius:6px;margin-bottom:6px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-weight:600;color:var(--text)">${esc(alias)}</span>
          <span style="color:var(--text3)">→</span>
          <span style="color:var(--accent2)">${esc(provider)}</span>
        </div>
        <button class="btn btn-sm btn-ghost" onclick="removeFallbackConfig(${attrArg(alias)},${attrArg(provider)})" style="font-size:10px;padding:2px 6px;color:var(--text3)">Remove All</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${modelList}</div>
    </div>`;
  }).join('');
}

function addFallbackModel() {
  const alias = document.getElementById('fallbackModelAlias').value.trim();
  const provider = document.getElementById('fallbackProviderSelect')?.querySelector('select')?.value || '';
  const model = document.getElementById('fallbackModelName').value.trim();

  if (!alias || !provider || !model) {
    toast('Fill in all fields', true);
    return;
  }

  const pm = _modelConfig._provider_models || {};
  if (!pm[alias]) pm[alias] = {};

  const existing = pm[alias][provider];
  if (Array.isArray(existing)) {
    if (existing.includes(model)) {
      toast('Model already in fallback list', true);
      return;
    }
    pm[alias][provider] = [...existing, model];
  } else if (existing) {
    pm[alias][provider] = [existing, model];
  } else {
    pm[alias][provider] = model;
  }

  _modelConfig._provider_models = pm;
  document.getElementById('fallbackModelAlias').value = '';
  document.getElementById('fallbackModelName').value = '';
  renderFallbackConfigList();
  toast('Fallback model added');
}

function removeFallbackModel(alias, provider, index) {
  const pm = _modelConfig._provider_models || {};
  const existing = pm[alias]?.[provider];
  if (!Array.isArray(existing)) return;

  const newArr = existing.filter((_, i) => i !== index);
  if (newArr.length === 1) {
    pm[alias][provider] = newArr[0];
  } else if (newArr.length === 0) {
    delete pm[alias][provider];
    if (Object.keys(pm[alias]).length === 0) delete pm[alias];
  } else {
    pm[alias][provider] = newArr;
  }

  _modelConfig._provider_models = pm;
  renderFallbackConfigList();
}

function removeFallbackConfig(alias, provider) {
  const pm = _modelConfig._provider_models || {};
  if (pm[alias]) {
    delete pm[alias][provider];
    if (Object.keys(pm[alias]).length === 0) delete pm[alias];
  }
  _modelConfig._provider_models = pm;
  renderFallbackConfigList();
}

// Context Window functions
function renderContextWindowList() {
  const container = document.getElementById('contextWindowList');
  if (!container || !_modelConfig) return;

  const cw = _modelConfig._context_windows || {};
  const entries = Object.entries(cw);

  if (entries.length === 0) {
    container.innerHTML = '<p style="color:var(--text3);margin:0;font-size:12px">No context windows configured. Default: 128,000 tokens for all models.</p>';
    return;
  }

  container.innerHTML = entries.sort((a, b) => b[1] - a[1]).map(([model, tokens]) => {
    return `<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 10px;background:var(--surface2);border-radius:6px;margin-bottom:4px">
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-family:var(--mono);font-size:12px;color:var(--text)">${esc(model)}</span>
        <span style="color:var(--text3)">→</span>
        <span style="font-family:var(--mono);font-size:12px;color:var(--accent2)">${(Number(tokens)||0).toLocaleString()} tokens</span>
      </div>
      <button class="btn btn-sm btn-ghost" onclick="removeContextWindow(${attrArg(model)})" style="font-size:10px;padding:2px 6px;color:var(--text3)">✕</button>
    </div>`;
  }).join('');
}

function addContextWindow() {
  const model = document.getElementById('cwModelInput').value.trim();
  const tokens = parseInt(document.getElementById('cwTokensInput').value);

  if (!model || !tokens || tokens < 1000) {
    toast('Enter valid model name and token count (min 1000)', true);
    return;
  }

  if (!_modelConfig._context_windows) _modelConfig._context_windows = {};
  _modelConfig._context_windows[model] = tokens;

  document.getElementById('cwModelInput').value = '';
  document.getElementById('cwTokensInput').value = '';
  renderContextWindowList();
  toast('Context window added');
}

function removeContextWindow(model) {
  if (_modelConfig._context_windows) {
    delete _modelConfig._context_windows[model];
    renderContextWindowList();
  }
}

async function saveContextWindows() {
  if (!_modelConfig) { toast('No config loaded', true); return; }
  try {
    var r = await api('POST', '/api/models', _modelConfig);
    if (r.ok) { toast('Context windows saved'); }
    else toast('Save failed: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Save failed: ' + e.message, true); }
}



function onUtilityModelChange() {}

async function saveModelConfig() {
  if (!_modelConfig) { toast('No config loaded', true); return; }
  _modelConfig._routing_mode = _routingMode;
  var dp = _modelConfig._default_provider || '';
  var dm = _modelConfig._default_model || _modelConfig._provider_models?.default?.[dp] || '';
  if (dp && !dm) { dp = ''; }
  if (dm && !dp) { dm = ''; }
  _modelConfig._default_provider = dp;
  _modelConfig._default_model = dm;
  try {
    var r = await api('POST', '/api/models', _modelConfig);
    if (r.ok) { toast('Model config saved'); loadModelConfig(); }
    else toast('Save failed: ' + (r.error || 'unknown'), true);
  } catch (e) { toast('Save failed: ' + e.message, true); }
}

// Legacy compatibility — browseAddSelected still calls addRow()
function addRow(k, v, provider) {
  if (!_modelConfig) _modelConfig = {};
  if (provider) {
    if (!_modelConfig._provider_models) _modelConfig._provider_models = {};
    if (!_modelConfig._provider_models[k]) _modelConfig._provider_models[k] = {};
    _modelConfig._provider_models[k][provider] = v;
  } else {
    _modelConfig[k] = v;
  }
  renderModelCards();
  renderUtilityModels();
}
function addModelRow() {}

function initCustomModelMapping() {
  const provContainer = document.getElementById('customModelProvider');
  if (provContainer) {
    attachProviderField('customModelProvider', 'custom', 'openrouter', function(val) {
      attachModelField('customModelResolved', 'custom_' + val, val, '');
    });
    attachModelField('customModelResolved', 'custom_openrouter', 'openrouter', '');
  }
}

function populateCustomModelDropdown(provider) {
  attachModelField('customModelResolved', 'custom_' + provider, provider, '');
}

function addCustomModelMapping() {
  var alias = document.getElementById('customModelAlias')?.value.trim();
  var providerWrap = document.getElementById('customModelProvider')?.querySelector('.psel-wrap');
  var provider = providerWrap?.querySelector('select')?.value || 'openrouter';
  var modelWrap = document.getElementById('customModelResolved');
  var hi = modelWrap?.querySelector('.rsel-value');
  var modelText = hi ? hi.value : '';
  if (!alias) { toast('Model name is required', true); return; }
  if (!modelText) { toast('Select a model', true); return; }
  var pm = _modelConfig._provider_models || {};
  if (!pm[alias]) pm[alias] = {};
  pm[alias][provider] = modelText;
  _modelConfig._provider_models = pm;
  document.getElementById('customModelAlias').value = '';
  renderCustomModelMappings();
  renderModelCards();
  toast('Mapped "' + alias + '" to ' + provider + '/' + modelText);
}

function removeCustomModelMapping(alias) {
  const pm = _modelConfig._provider_models || {};
  delete pm[alias];
  _modelConfig._provider_models = pm;
  renderCustomModelMappings();
  renderModelCards();
}

function renderCustomModelMappings() {
  const container = document.getElementById('customModelMappingsList');
  if (!container) return;
  const pm = _modelConfig?._provider_models || {};
  const customModels = Object.keys(pm).filter(k => !MODEL_GROUPS.some(g => g.alias === k || g.variants.includes(k)));
  if (customModels.length === 0) { container.innerHTML = '<p style="font-size:11px;color:var(--text3)">No custom mappings yet.</p>'; return; }
  container.innerHTML = customModels.map(alias => {
    const providers = pm[alias];
    const entries = Object.entries(providers);
    return entries.map(function(entry) {
      const prov = entry[0];
      const model = entry[1];
      return '<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--surface2);border-radius:6px;margin-bottom:4px">' +
        '<span style="font-size:12px;font-family:var(--mono);color:var(--text);flex:1">' + esc(alias) + '</span>' +
        '<span style="font-size:11px;color:var(--text3)">→</span>' +
        '<span style="font-size:11px;color:var(--accent2);font-family:var(--mono)">' + esc(prov) + '</span>' +
        '<span style="font-size:11px;color:var(--text3)">/</span>' +
        '<span style="font-size:11px;color:var(--text2);font-family:var(--mono);flex:1">' + esc(model) + '</span>' +
        '<button class="btn btn-sm btn-danger" onclick="removeCustomModelMapping(' + attrArg(alias) + ')" style="padding:2px 8px;font-size:11px">✕</button>' +
      '</div>';
    }).join('');
  }).join('');
}
