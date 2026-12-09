const API = '';
let eventSource = null;
const logBuf = [];
const pages = {dashboard:'Overview & stats',requests:'Request history',config:'Settings & credentials',models:'Model mappings',browse:'Browse & add models',cost:'Cost tracking',log:'Real-time proxy log',history:'Browse by date',sessions:'Session compare','model-options':'Model inference options'};
const openDetails = new Set(); // tracks open detail rows by request.id
const PER_PAGE = 25;

// Navigation
function switchTab(tab) {
  const navItem = document.querySelector(`.nav-item[data-tab="${tab}"]`);
  if (navItem) navItem.click();
}
document.querySelectorAll('.nav-item').forEach(el => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    el.classList.add('active');
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    const tab = el.dataset.tab;
    document.getElementById('sec-' + tab).classList.add('active');
    document.getElementById('pageTitle').textContent = el.textContent.trim();
    document.querySelector('.subtitle').textContent = pages[tab] || '';
    refreshTab(tab);
  });
});

function refreshTab(tab) {
  if (tab === 'requests') renderRequests();
  else if (tab === 'models') { loadModelConfig(); }
  else if (tab === 'browse') { if (_browseProvider && window._fetchedModels[_browseProvider]) { document.getElementById('browseResultsPanel').style.display = 'block'; renderBrowseModels(); } }
  else if (tab === 'cost') loadCostData();
  else if (tab === 'dashboard') { reloadAll(); }
  else if (tab === 'config') { loadRateLimit(); loadBlocklist(); loadCertInfo(); loadWebhook(); }
  else if (tab === 'history') { loadHistoryDates(); }
  else if (tab === 'sessions') { loadSessions(); }
  else if (tab === 'log') { scrollLogToBottom(); }
  else if (tab === 'model-options') { loadReasoningEffort(); }
}

// Refresh button
(document.getElementById('refreshBtn') || document.querySelector('.topbar-actions .btn'))?.addEventListener('click', () => {
  const active = document.querySelector('.nav-item.active');
  const tab = active?.dataset?.tab;
  if (tab) refreshTab(tab);
  if (tab !== 'dashboard') reloadAll();
});

function navigateTo(url) {
  window.location.assign(url);
}

async function logout() {
  try { await api('POST', '/api/auth/logout'); } catch {}
  navigateTo('/login.html');
}

document.getElementById('logoutBtn')?.addEventListener('click', () => {
  void logout();
});

function toast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3000);
}

async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(API + path, opts);
  if (!res.ok) {
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch {}
    const msg = (typeof parsed?.error === 'string' && parsed.error.trim())
      ? parsed.error.trim()
      : (text.trim() || `HTTP ${res.status}`);
    if (res.status === 401 && parsed?.error === 'unauthorized' && window.location.pathname !== '/login.html') {
      const next = encodeURIComponent((window.location.pathname || '/') + (window.location.search || ''));
      navigateTo('/login.html?next=' + next);
    }
    throw new Error(msg);
  }
  return res.json();
}

async function reloadAll() {
  try {
    const s = await api('GET', '/api/status');
    document.getElementById('statRequests').textContent = s.stats.totalRequests;
    document.getElementById('statTokens').textContent = s.stats.totalTokens.toLocaleString();
    document.getElementById('statPromptTokens').textContent = (s.stats.prompt_tokens||0).toLocaleString();
    document.getElementById('statOutputTokens').textContent = (s.stats.output_tokens||0).toLocaleString();
    document.getElementById('statTokensSub').textContent = `${(s.stats.prompt_tokens||0).toLocaleString()} in · ${(s.stats.output_tokens||0).toLocaleString()} out`;
    document.getElementById('statToolCalls').textContent = s.stats.totalToolCalls;
    document.getElementById('statErrors').textContent = s.stats.errors;
    document.getElementById('reqBadge').textContent = s.stats.totalRequests;
    const dm = PROVIDER_META[s.provider] || {};
    document.getElementById('dashProvider').innerHTML = (dm.logo?logoHtml(dm,16):'')+'<span style="width:6px;height:6px;border-radius:50%;background:var(--green);display:inline-block;margin-right:6px"></span> ' + esc(s.provider||'—');
    document.getElementById('dashBaseUrl').textContent = s.baseUrl||'—';
    document.getElementById('dashProxyPort').textContent = s.proxyPort;
    document.getElementById('dashApiPort').textContent = s.apiPort;
    const pfm = PROVIDER_META[s.provider] || {};
    document.getElementById('providerText').innerHTML = (pfm.logo?logoHtml(pfm,14):'')+esc(s.provider||'—');
    document.getElementById('statusDot').className = 'proxy-status-indicator '+(s.configured?'online':'offline');
    document.getElementById('statusText').textContent = s.configured ? 'Running' : 'Config needed';
    const et = document.getElementById('envTable');
    et.innerHTML = '';
    for (const [k, v] of Object.entries(s.env)) {
      et.innerHTML += `<tr><td style="font-weight:500;white-space:nowrap;color:var(--text2);font-size:12px;width:200px">${esc(k)}</td><td style="font-family:var(--mono);font-size:12px;color:var(--text2)">${esc(v||'—')}</td></tr>`;
    }
    renderProviderPriority(s.providerPriority || ['openrouter','nvidia'], s.providers || []);
    document.getElementById('cfgProxyPort').value = s.proxyPort;
    document.getElementById('cfgApiPort').value = s.apiPort;
    document.getElementById('cfgLogLevel').value = s.logLevel;
    document.getElementById('cfgRetries').value = s.retries ?? 2;
    document.getElementById('cfgBackoffMs').value = s.backoffMs ?? 1000;
    document.getElementById('cfgRateGlobal').value = s.rateLimitGlobal ?? 60;
    document.getElementById('cfgRateProvider').value = s.rateLimitProvider ?? 30;
    document.getElementById('cfgRateWindow').value = s.rateLimitWindow ?? 60000;
    // Webhook URL
    const whUrl = s.failoverWebhookUrl || '';
    const whEl = document.getElementById('webhookUrlInput');
    if (whEl) whEl.value = whUrl;
    const whDisplay = document.getElementById('webhookUrlDisplay');
    if (whDisplay) { whDisplay.textContent = whUrl || 'Not configured'; whDisplay.style.color = whUrl ? 'var(--text)' : 'var(--text3)'; }
    // Context strip mode
    const csmEl = document.getElementById('cfgContextStripMode');
    if (csmEl) csmEl.value = s.contextStripMode || 'passthrough';
    // Compaction settings
    const ceEl = document.getElementById('cfgCompactionEnabled');
    if (ceEl) ceEl.value = s.compactionEnabled ? 'true' : 'false';
    const ctEl = document.getElementById('cfgCompactionThreshold');
    if (ctEl) ctEl.value = s.compactionThreshold || '0.8';
    const cmEl = document.getElementById('cfgCompactionModel');
    if (cmEl) cmEl.value = s.compactionModel || '';
    const cttEl = document.getElementById('cfgCompactionTailTurns');
    if (cttEl) cttEl.value = s.compactionTailTurns || '2';
    document.getElementById('cfgCompactionEffort').value = s.compactionReasoningEffort || 'inherit';
    // Auth status
    updateAuthStatus(s);
    updateProviderSettings(s);
  } catch (e) {}
  loadLocalProviders();
}

// ---- Paginated table renderer ----
function renderPagination(container, page, total, perPage, onPage) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  container.style.display = pages > 1 ? 'flex' : 'none';
  let html = `<button class="page-btn" onclick="(${onPage})(${page-1})" ${page<=1?'disabled':''}>‹ Prev</button>`;
  const start = Math.max(1, page-2), end = Math.min(pages, page+2);
  if (start > 1) html += `<button class="page-btn" onclick="(${onPage})(1)">1</button>${start>2?'<span class="page-info">…</span>':''}`;
  for (let i = start; i <= end; i++) html += `<button class="page-btn${i===page?' active':''}" onclick="(${onPage})(${i})">${i}</button>`;
  if (end < pages) html += `${end<pages-1?'<span class="page-info">…</span>':''}<button class="page-btn" onclick="(${onPage})(${pages})">${pages}</button>`;
  html += `<button class="page-btn" onclick="(${onPage})(${page+1})" ${page>=pages?'disabled':''}>Next ›</button>`;
  html += `<span class="page-info">${(page-1)*perPage+1}–${Math.min(page*perPage,total)} of ${total}</span>`;
  container.innerHTML = html;
}

function buildReqRows(list, page) {
  const start = (page-1)*PER_PAGE;
  const pageItems = list.slice(start, start+PER_PAGE);
  let html = '', idx = start;
  for (const r of pageItems) {
    idx++;
    const pt = r.prompt_tokens || 0, ot = r.output_tokens || 0, tc = pt + ot;
    const costNum = Number(r.cost);
    const hasCost = Number.isFinite(costNum) && costNum !== 0;
    const costStr = hasCost ? '$' + (costNum < 0.0001 ? '0' : costNum.toFixed(6)) : '—';
    const ts = esc(new Date(r.timestamp).toLocaleTimeString());
    const safeType = esc(r.type);
    const safeDir = esc(r.direction);
    const typeTag = `<span class="tag tag-${safeType}"><span>${safeType}</span></span>`;
    const dirTag = `<span class="tag tag-${safeDir}" style="margin-left:4px;font-size:10px">${r.direction==='incoming'?'IN':'OUT'}</span>`;
    const toolStr = r.toolCalls ? (typeof r.toolCalls==='string'?r.toolCalls:JSON.stringify(r.toolCalls)).length+' chars' : '';
    const durStr = r.duration_ms ? r.duration_ms + 'ms' : '—';
    const rid = esc(r.id);
    const open = openDetails.has(r.id) ? '' : ' style="display:none"';
    html += `<tr>
      <td style="font-size:11px;color:var(--text3);white-space:nowrap">${ts}</td>
      <td>${typeTag}${dirTag}</td>
      <td style="font-size:12px;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.resolved_model||r.model)}">${esc(r.model||'—')}</td>
      <td style="font-size:12px;color:var(--text2)">${esc(tc||'—')}</td>
      <td><span class="td-wrap">${r.content ? esc(r.content.slice(0,90)) : esc(toolStr||'—')}</span></td>
      <td><button class="btn btn-icon btn-ghost" type="button" data-action="toggle-detail" data-req-id="${rid}" data-tooltip="Details">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 16 12 12 12 8"/></svg>
      </button></td></tr>
      <tr id="d-${rid}"${open}><td colspan="6"><div class="req-detail-inner">
        <h4>Full Content</h4><pre>${esc(r.content||'—')}</pre>
        ${r.toolCalls ? '<h4 style="margin-top:14px">Tool Calls</h4><pre>'+esc(typeof r.toolCalls==='string'?r.toolCalls:JSON.stringify(r.toolCalls,null,2))+'</pre>' : ''}
        ${r.error ? '<h4 style="margin-top:14px;color:var(--red)">Error</h4><pre style="color:var(--red)">'+esc(r.error)+'</pre>' : ''}
        <p style="font-size:11px;color:var(--text3);margin-top:8px">Tokens: ${esc(tc.toLocaleString())} (${esc(pt)} prompt + ${esc(ot)} output) · Cost: ${esc(costStr)} · Duration: ${esc(durStr)}</p>
        <p style="font-size:11px;color:var(--text3);margin-top:4px">ID: ${esc(r.id)} · Provider: ${esc(r.provider||'—')} · Model: ${esc(r.model||'—')} · Resolved: ${esc(r.resolved_model||r.model)}</p>
      </div></td></tr>`;
  }
  return html;
}

// Detail toggle — uses persistent openDetails set
function toggleDetail(id) {
  const el = document.getElementById('d-'+id);
  if (!el) return;
  if (openDetails.has(id)) { openDetails.delete(id); el.style.display = 'none'; }
  else { openDetails.add(id); el.style.display = 'table-row'; el.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }
}

/** Delegate clicks on buttons carrying data-action and data-req-id safely without inline JS interpolation. */
function bindReqClickAction(action, handler) {
  document.addEventListener('click', (e) => {
    const el = e.target?.closest ? e.target : e.target?.parentElement;
    const btn = el?.closest?.(`[data-action="${action}"][data-req-id]`);
    if (!btn) return;
    const reqId = btn.getAttribute('data-req-id');
    if (reqId !== null) handler(reqId);
  });
}

bindReqClickAction('toggle-detail', (id) => toggleDetail(id));
