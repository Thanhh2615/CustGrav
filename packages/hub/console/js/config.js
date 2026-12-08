// ---- Config ----
const PROVIDER_VISUALS = {
  openrouter: { label: 'OpenRouter', color: '#84e', desc: 'Broad model selection', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/openrouter.svg', logoMask: true },
  nvidia:     { label: 'NVIDIA',     color: '#4b8', desc: 'NVIDIA NIM API', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/nvidia.svg', logoMask: true },
  openai:     { label: 'OpenAI',     color: '#090', desc: 'Direct OpenAI API', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/openai.svg', logoMask: true },
  groq:       { label: 'Groq',       color: '#e80', desc: 'Groq LPU inference', logo: 'https://www.groq.com/favicon.svg' },
  anthropic:  { label: 'Anthropic',  color: '#e48', desc: 'Claude models API', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/anthropic.svg', logoMask: true },
  google:     { label: 'Google',     color: '#48e', desc: 'Gemini models API', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/googlegemini.svg', logoMask: true },
  zen:        { label: 'Zen',        color: '#0af', desc: 'OpenCode Zen gateway', logo: 'https://opencode.ai/favicon.ico' },
  'opencode-go': { label: 'OpenCode Go', color: '#0c8', desc: 'OpenCode Go ($10/mo)', logo: 'https://opencode.ai/favicon.ico' },
  ollama:     { label: 'Ollama',     color: '#888', desc: 'Local: localhost:11434', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/ollama.svg', logoMask: true },
  vllm:       { label: 'vLLM',       color: '#888', desc: 'Local: localhost:8000', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/vllm.svg', logoMask: true },
  lmstudio:   { label: 'LM Studio',  color: '#888', desc: 'Local: localhost:1234', logo: 'https://cdn.jsdelivr.net/npm/simple-icons@16.40.0/icons/lmstudio.svg', logoMask: true },
};

const PROVIDER_META = Object.create(null);
const ALL_PROVIDERS = [];
let _providerMetadataPromise = null;
let _providerStatus = [];

async function loadProviderMetadata() {
  if (!_providerMetadataPromise) {
    _providerMetadataPromise = api('GET', '/api/providers').then(data => {
      if (!Array.isArray(data.providers) || !data.providers.length) throw new Error('No providers available');
      for (const provider of data.providers) {
        if (!/^[a-z0-9][a-z0-9-]*$/.test(provider.id)) continue;
        PROVIDER_META[provider.id] = {
          color: '#888', desc: '', ...(PROVIDER_VISUALS[provider.id] || {}),
          label: provider.name || provider.id,
          envKey: provider.envKey,
          baseUrlEnv: provider.baseUrlEnv,
          baseUrl: provider.baseUrl,
        };
        if (!ALL_PROVIDERS.includes(provider.id)) ALL_PROVIDERS.push(provider.id);
      }
      renderProviderSettings();
    }).catch(error => {
      _providerMetadataPromise = null;
      const container = document.getElementById('providerConfigFields');
      if (container) container.textContent = 'Could not load providers: ' + error.message;
      throw error;
    });
  }
  return _providerMetadataPromise;
}

function renderProviderSettings() {
  const container = document.getElementById('providerConfigFields');
  if (!container) return;
  container.replaceChildren();
  for (const id of ALL_PROVIDERS) {
    const meta = PROVIDER_META[id];
    const card = document.createElement('div');
    card.className = 'provider-config-card form-group';
    card.dataset.provider = id;
    const heading = document.createElement('h4');
    heading.innerHTML = logoHtml(meta, 16) + '<span>' + esc(meta.label) + '</span>';
    card.appendChild(heading);
    if (meta.envKey) {
      const label = document.createElement('label');
      label.htmlFor = 'provider-key-' + id;
      label.textContent = 'API key ';
      const status = document.createElement('span');
      status.dataset.providerKeyStatus = id;
      status.className = 'hint';
      label.appendChild(status);
      const input = document.createElement('input');
      input.id = label.htmlFor;
      input.type = 'password';
      input.autocomplete = 'new-password';
      input.placeholder = 'Enter API key';
      input.dataset.providerKey = id;
      input.dataset.envKey = meta.envKey;
      card.append(label, input);
    } else {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Local provider; no API key required.';
      card.appendChild(hint);
    }
    const label = document.createElement('label');
    label.htmlFor = 'provider-url-' + id;
    label.textContent = 'Base URL';
    const input = document.createElement('input');
    input.id = label.htmlFor;
    input.type = 'url';
    input.placeholder = meta.baseUrl || 'https://';
    input.dataset.providerBaseUrl = id;
    input.dataset.envKey = meta.baseUrlEnv;
    input.addEventListener('input', () => { input.dataset.dirty = 'true'; });
    card.append(label, input);
    if (id === 'workers-ai') {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Enter a Workers AI API token and replace ACCOUNT_ID in the base URL with your Cloudflare account ID. Save before browsing models. Model capabilities vary; select a tool-capable model for Agent mode.';
      card.appendChild(hint);
    }
    container.appendChild(card);
  }
}

function updateProviderSettings(status) {
  _providerStatus = status.providers || [];
  const env = status.env || {};
  for (const id of ALL_PROVIDERS) {
    const meta = PROVIDER_META[id];
    const provider = _providerStatus.find(item => item.id === id);
    const key = document.getElementById('provider-key-' + id);
    if (key) {
      const configured = provider?.hasKey || !!env[meta.envKey];
      key.placeholder = configured ? 'Configured — leave empty to keep' : 'Enter API key';
      const badge = document.querySelector('[data-provider-key-status="' + id + '"]');
      if (badge) badge.textContent = configured ? '✓ configured' : '○ not set';
    }
    const baseUrl = document.getElementById('provider-url-' + id);
    if (baseUrl && baseUrl.dataset.dirty !== 'true') baseUrl.value = env[meta.baseUrlEnv] || '';
  }
}

function collectProviderSettings() {
  const updates = {};
  document.querySelectorAll('[data-provider-key]').forEach(input => {
    const value = input.value.trim();
    if (value) updates[input.dataset.envKey] = value;
  });
  document.querySelectorAll('[data-provider-base-url]').forEach(input => {
    if (input.dataset.dirty === 'true') updates[input.dataset.envKey] = input.value.trim();
  });
  return updates;
}

function providerSettingsSaved(updates) {
  document.querySelectorAll('[data-provider-key], [data-provider-base-url]').forEach(input => {
    if (updates[input.dataset.envKey] !== input.value.trim()) return;
    if (input.hasAttribute('data-provider-key')) input.value = '';
    delete input.dataset.dirty;
  });
}

function logoHtml(meta, size) {
  if (!meta || !meta.logo) return '';
  const s = Number(size) || 16;
  const safeLogo = esc(meta.logo);
  const safeColor = esc(meta.color || '#888');
  if (meta.logoMask) {
    return '<span style="display:inline-block;width:'+s+'px;height:'+s+'px;mask-image:url('+safeLogo+');-webkit-mask-image:url('+safeLogo+');mask-size:contain;-webkit-mask-size:contain;background:'+safeColor+';flex-shrink:0;vertical-align:middle"></span>';
  }
  return '<img src="'+safeLogo+'" referrerpolicy="no-referrer" style="width:'+s+'px;height:'+s+'px;border-radius:2px;flex-shrink:0;vertical-align:middle" onerror="this.style.display=\'none\'">';
}

function renderProviderPriority(priority, providers) {
  const container = document.getElementById('providerPriorityList');
  if (providers?.length) _providerStatus = providers;
  const hasKey = (id) => { const p = _providerStatus.find(x => x.id === id); return p ? p.hasKey || (!PROVIDER_META[id]?.envKey && p.enabled) : false; };
  container.innerHTML = priority.map((id, i) => {
    const meta = PROVIDER_META[id] || { label: id, color: '#888', desc: '' };
    const keyStatus = hasKey(id) ? '✓' : '○';
    return '<div class="prio-item" data-provider="'+esc(id)+'" draggable="true" style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--surface2);border-radius:6px;cursor:grab;font-size:13px">' +
      '<span style="color:var(--text3);font-size:11px;width:16px">'+(i+1)+'</span>' +
      (meta.logo?logoHtml(meta,16):'<span style="width:8px;height:8px;border-radius:50%;background:'+esc(meta.color||'#888')+';flex-shrink:0"></span>') +
      '<span style="flex:1;color:var(--text1);font-weight:500">'+esc(meta.label)+'</span>' +
      '<span style="color:'+(hasKey(id)?'var(--green)':'var(--text3)')+';font-size:11px">'+keyStatus+'</span>' +
      '<span style="color:var(--text3);font-size:11px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(meta.desc)+'</span>' +
      '<span style="color:var(--text3);font-size:10px;cursor:pointer;margin-left:4px" onclick="removeProviderPriority('+attrArg(id)+')">✕</span>' +
    '</div>';
  }).join('');
  const addBtn = document.createElement('button');
  addBtn.className = 'btn btn-sm';
  addBtn.style.cssText = 'margin-top:6px;align-self:flex-start';
  addBtn.textContent = '+ Add Provider';
  addBtn.onclick = () => showAddProviderModal(priority, providers);
  container.appendChild(addBtn);
  container.querySelectorAll('.prio-item').forEach(el => {
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', el.dataset.provider); el.style.opacity = '0.4'; });
    el.addEventListener('dragend', (e) => { el.style.opacity = '1'; });
    el.addEventListener('dragover', (e) => { e.preventDefault(); });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/plain');
      const to = el.dataset.provider;
      if (from === to) return;
      const items = container.querySelectorAll('.prio-item');
      const ids = Array.from(items).map(x => x.dataset.provider);
      const fi = ids.indexOf(from), ti = ids.indexOf(to);
      if (fi < 0 || ti < 0) return;
      ids.splice(fi, 1);
      ids.splice(ti, 0, from);
      renderProviderPriority(ids);
    });
  });
}

function removeProviderPriority(id) {
  const items = document.getElementById('providerPriorityList').querySelectorAll('.prio-item');
  const providerIds = Array.from(items).map(x => x.dataset.provider).filter(x => x !== id);
  renderProviderPriority(providerIds);
}

function showAddProviderModal(currentPriority, currentProviders) {
  const existing = document.querySelector('.provider-picker');
  if (existing) existing.remove();
  const ids = Object.keys(PROVIDER_META).filter(id => !currentPriority.includes(id));
  if (ids.length === 0) { toast('All providers already in list'); return; }
  const picker = document.createElement('div');
  picker.className = 'provider-picker';
  picker.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;padding:4px';
  picker.innerHTML = ids.map(id => {
    const meta = PROVIDER_META[id];
    return '<button class="btn btn-sm" data-provider="'+esc(id)+'" style="display:flex;align-items:center;gap:4px;font-size:12px">' +
      (meta.logo?logoHtml(meta,14):'<span style="width:6px;height:6px;border-radius:50%;background:'+esc(meta.color||'#888')+'"></span>')+' '+esc(meta.label) +
    '</button>';
  }).join('');
  picker.querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.provider;
      const allIds = [...currentPriority, id];
      renderProviderPriority(allIds, currentProviders || []);
      picker.remove();
    };
  });
  document.getElementById('providerPriorityList').appendChild(picker);
}

function getProviderPriority() {
  const items = document.getElementById('providerPriorityList').querySelectorAll('.prio-item');
  return Array.from(items).map(el => el.dataset.provider).join(',');
}

function deleteEmpty(obj) {
  Object.keys(obj).forEach(k => { if (!obj[k]) delete obj[k]; });
}

async function saveConfig() {
  const u = {
    PROVIDER_PRIORITY: getProviderPriority(),
    PROXY_PORT: document.getElementById('cfgProxyPort').value,
    API_PORT: document.getElementById('cfgApiPort').value,
    LOG_LEVEL: document.getElementById('cfgLogLevel').value,
    PROXY_RETRIES: document.getElementById('cfgRetries').value,
    PROXY_BACKOFF_MS: document.getElementById('cfgBackoffMs').value,
    RATE_LIMIT_GLOBAL: document.getElementById('cfgRateGlobal').value,
    RATE_LIMIT_PROVIDER: document.getElementById('cfgRateProvider').value,
    RATE_LIMIT_WINDOW_MS: document.getElementById('cfgRateWindow').value,
    CONTEXT_STRIP_MODE: document.getElementById('cfgContextStripMode').value,
    COMPACTION_ENABLED: document.getElementById('cfgCompactionEnabled').value,
    COMPACTION_THRESHOLD: document.getElementById('cfgCompactionThreshold').value,
    COMPACTION_MODEL: document.getElementById('cfgCompactionModel').value,
    COMPACTION_TAIL_TURNS: document.getElementById('cfgCompactionTailTurns').value,
    COMPACTION_REASONING_EFFORT: document.getElementById('cfgCompactionEffort').value,
  };
  deleteEmpty(u);
  u.COMPACTION_MODEL = document.getElementById('cfgCompactionModel').value.trim();
  Object.assign(u, collectProviderSettings());
  try {
    const r = await api('POST', '/api/config', u);
    if (r.ok) {
      providerSettingsSaved(u);
      if (Array.isArray(r.clearedApiKeys) && r.clearedApiKeys.length > 0) {
        toast('Config saved. Stored API key(s) cleared after base URL change: ' + r.clearedApiKeys.join(', '));
      } else {
        toast('Config saved and loaded');
      }
      await reloadAll();
    } else toast('Save failed: ' + r.error, true);
  }
  catch (e) { toast('Save failed: ' + e.message, true); }
}

async function loadRateLimit() {
  try {
    const r = await api('GET', '/api/rate-limit');
    const fmtMax = (v) => v === 0 ? 'unlimited' : v;
    const provStr = Object.entries(r.stats.providers).map(([k,v]) => k+':'+v+'/'+fmtMax(r.config.providerMax)).join(', ') || 'idle';
    document.getElementById('rateLimitStatus').textContent = `Global: ${r.stats.global}/${fmtMax(r.config.globalMax)} · Providers: ${provStr}`;
  } catch { document.getElementById('rateLimitStatus').textContent = 'offline'; }
}

async function resetRateLimits() {
  await api('POST', '/api/rate-limit/reset');
  loadRateLimit();
  toast('Rate limit counters reset');
}

let _localProviders = [];
let _localApplied = true;

async function loadLocalProviders() {
  try {
    const r = await api('GET', '/api/local/discover');
    _localProviders = r.providers || [];
    renderLocalProviders();
  } catch { document.getElementById('localDiscoveryStatus').textContent = 'Failed to load'; }
}

function renderLocalProviders() {
  const container = document.getElementById('localProvidersContainer');
  const status = document.getElementById('localDiscoveryStatus');
  const applyBtn = document.getElementById('applyLocalBtn');
  const online = _localProviders.filter(p => p.online);
  if (_localProviders.length === 0) {
    status.textContent = 'No local providers detected. Run a local LLM server (Ollama, vLLM, LM Studio) then click Re-scan.';
    container.innerHTML = '';
    applyBtn.style.display = 'none';
    return;
  }
  status.textContent = `${_localProviders.length} checked, ${online.length} online`;
  container.innerHTML = _localProviders.map(p => {
    const models = p.models.map(m => `<span style="display:inline-block;padding:2px 8px;background:var(--surface3);border-radius:4px;font-size:11px;font-family:var(--mono);margin:2px">${esc(m)}</span>`).join('');
    const badge = p.online ? '<span style="color:var(--green)">● Online</span>' : '<span style="color:var(--text3)">○ Offline</span>';
    const err = p.error ? `<span style="color:var(--red);font-size:11px;margin-left:6px">${esc(p.error)}</span>` : '';
    return `<div style="display:flex;flex-direction:column;gap:4px;padding:10px 12px;background:var(--surface2);border-radius:8px;border:1px solid ${p.online ? 'var(--green-translucent, rgba(52,211,153,0.2))' : 'var(--border2)'}">
      <div style="display:flex;align-items:center;gap:8px">
        <strong style="font-size:13px">${esc(p.label)}</strong>
        ${badge}${err}
        <span style="font-size:11px;color:var(--text3)">${esc(p.baseUrl)}</span>
        <span style="flex:1"></span>
        <span style="font-size:11px;color:var(--text3)">${p.models.length} model${p.models.length!==1?'s':''}</span>
      </div>
      ${p.online && p.models.length > 0 ? `<div style="display:flex;flex-wrap:wrap;gap:2px;margin-top:2px">${models}</div>` : ''}
    </div>`;
  }).join('');
  _localApplied = false;
  applyBtn.style.display = online.length > 0 ? '' : 'none';
}

async function rescanLocalProviders() {
  document.getElementById('localDiscoveryStatus').textContent = 'Scanning...';
  document.getElementById('localProviderStatus').textContent = '';
  try {
    const r = await api('POST', '/api/local/discover');
    _localProviders = r.providers || [];
    renderLocalProviders();
    toast('Scan complete');
  } catch { document.getElementById('localDiscoveryStatus').textContent = 'Scan failed'; }
}

async function applyLocalProviders() {
  try {
    const r = await api('POST', '/api/local/apply');
    if (r.ok) {
      _localApplied = true;
      document.getElementById('applyLocalBtn').style.display = 'none';
      document.getElementById('localProviderStatus').textContent = 'Applied - local providers added to routing';
      toast('Local providers applied');
      reloadAll();
    }
  } catch { toast('Apply failed', true); }
}

async function loadBlocklist() {
  try {
    const b = await api('GET', '/api/blocklist');
    document.getElementById('cfgBlockProviders').value = (b.blockedProviders||[]).join(', ');
    document.getElementById('cfgBlockModels').value = (b.blockedModels||[]).join(', ');
    document.getElementById('cfgBlockPatterns').value = (b.contentPatterns||[]).join('\n');
  } catch {}
}

async function saveBlocklist() {
  const data = {
    blockedProviders: document.getElementById('cfgBlockProviders').value.split(',').map(s => s.trim()).filter(Boolean),
    blockedModels: document.getElementById('cfgBlockModels').value.split(',').map(s => s.trim()).filter(Boolean),
    contentPatterns: document.getElementById('cfgBlockPatterns').value.split('\n').map(s => s.trim()).filter(Boolean),
  };
  try {
    const r = await api('POST', '/api/blocklist', data);
    document.getElementById('blocklistStatus').textContent = r.ok ? '✓ Saved' : 'Save failed';
    setTimeout(() => { document.getElementById('blocklistStatus').textContent = ''; }, 2000);
  } catch (e) {
    document.getElementById('blocklistStatus').textContent = 'Error: ' + e.message;
  }
}
