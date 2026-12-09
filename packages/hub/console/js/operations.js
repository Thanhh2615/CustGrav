// ---- Log ----
function applyLogFilter() {
  const lvl = document.getElementById('logLevelFilter').value;
  const out = document.getElementById('logOutput'); out.innerHTML = '';
  logBuf.forEach(e => { if (lvl==='all'||e.level===lvl) appendLog(e, true); });
}
function appendLog(e, skipScroll) {
  const out = document.getElementById('logOutput');
  const fl = document.getElementById('logLevelFilter').value;
  if (fl!=='all'&&fl!==e.level) return;
  const d = document.createElement('div'); d.className = 'log-e';
  const lvlText = esc(String(e.level || '').toUpperCase());
  d.innerHTML = `<span class="ts">${esc((e.timestamp||'').slice(11,19))}</span><span class="lvl ${lvlText}">${lvlText}</span>${esc(e.msg)}`;
  out.appendChild(d);
  if (skipScroll || document.getElementById('logAutoScroll').checked) requestAnimationFrame(() => { out.scrollTop = out.scrollHeight; });
}
function clearLogView() { document.getElementById('logOutput').innerHTML=''; logBuf.length=0; api('DELETE','/api/logs').catch(()=>{}); }
function scrollLogToBottom() { requestAnimationFrame(() => { const out = document.getElementById('logOutput'); if (out) out.scrollTop = out.scrollHeight; }); }

// ---- SSE ----
function connectSSE() {
  if (eventSource) eventSource.close();
  eventSource = new EventSource(API+'/api/events');
  eventSource.addEventListener('request', () => {
    reloadAll();
    const tab = document.querySelector('.nav-item.active')?.dataset.tab;
    if (tab === 'requests') renderRequests();
    if (tab === 'cost') loadCostData();
    if (tab === 'history') loadHistoryDates();
    if (tab === 'sessions') loadSessions();
  });
  eventSource.addEventListener('log', e => {
    try { const d = JSON.parse(e.data); logBuf.push(d); if (logBuf.length>1000) logBuf.shift(); appendLog(d); } catch {}
  });
  eventSource.addEventListener('cleared', () => { logBuf.length=0; document.getElementById('logOutput').innerHTML=''; });
  eventSource.onerror = () => { setTimeout(connectSSE, 3000); };
}

function attrArg(value) { return esc(JSON.stringify(String(value))); }
function esc(s) { if (s === null || s === undefined || s === '') return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

function safeJsonParse(s) { try { return JSON.parse(s); } catch { return null; } }

// ---- Sidebar Toggle ----
function toggleSidebar() {
  const sb = document.querySelector('.sidebar');
  const collapsed = sb.classList.toggle('collapsed');
  localStorage.setItem('sidebarCollapsed', collapsed ? '1' : '0');
}
function initSidebar() {
  if (localStorage.getItem('sidebarCollapsed') === '1') document.querySelector('.sidebar').classList.add('collapsed');
}

// ---- Keyboard Shortcuts ----
function initShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.key === '/') { e.preventDefault(); const s = document.querySelector('#globalSearch'); if (s) s.focus(); return; }
    if (e.key === 'r' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); reloadAll(); toast('Refreshed'); return; }
    if (e.key === 'j' || e.key === 'k') {
      const rows = document.querySelectorAll('#historyContent tbody tr:not([id^="hd-"])');
      if (rows.length === 0) return;
      const active = document.querySelector('#historyContent tr.active-row');
      let idx = Array.from(rows).indexOf(active);
      if (e.key === 'j') idx = Math.min(idx + 1, rows.length - 1); else idx = Math.max(idx - 1, 0);
      rows.forEach(r => r.classList.remove('active-row'));
      const next = rows[idx]; if (!next) return;
      next.classList.add('active-row'); next.scrollIntoView({ block: 'nearest' });
      const btn = next.querySelector('button'); if (btn) btn.focus();
    }
  });
}

// ---- Request Replay ----
async function replayRequest(id) {
  const btn = document.getElementById('replay-' + id);
  const sel = document.getElementById('rmodel-' + id);
  if (!btn || !sel) return;
  const model = sel.value;
  btn.disabled = true; btn.innerHTML = '...';
  try {
    const r = await api('POST', '/api/replay', { requestId: id, model });
    if (r.ok) {
      btn.disabled = false; btn.innerHTML = '✓ Replied';
      const detail = document.getElementById('rr-' + id);
      if (detail) { detail.textContent = r.text; detail.style.display = 'block'; }
      setTimeout(() => { btn.innerHTML = '↻ Replay'; btn.disabled = false; }, 3000);
    } else { throw new Error(r.error); }
  } catch (e) { btn.disabled = false; btn.innerHTML = '✕ Failed'; toast(e.message || 'Replay failed', true); }
}

// ---- Failover Timeline Renderer ----
function renderFailoverTimeline(events) {
  if (!events || events.length === 0) return '';
  let html = '<div style="margin-top:10px;padding:10px 12px;background:var(--surface2);border-radius:8px;border:1px solid var(--border2)"><h4 style="margin-bottom:8px;font-size:12px">Failover Timeline</h4><div style="display:flex;flex-direction:column;gap:4px">';
  for (const ev of events) {
    const label = ev.status === 'trying' ? '→ Trying' : ev.status === 'retrying' ? '↻ Retry #'+(Number(ev.attempt)||0) : ev.status === 'failover' ? '⇢ Failover to next' : '✕ Failed';
    const color = ev.status === 'failed' ? 'var(--red)' : ev.status === 'failover' ? 'var(--yellow)' : ev.status === 'retrying' ? 'var(--accent)' : 'var(--text2)';
    html += `<div style="display:flex;align-items:center;gap:8px;font-size:11px"><span style="width:8px;height:8px;border-radius:50%;background:${color};flex-shrink:0"></span><span style="color:${color}">${label}</span><span style="color:var(--text3)">${esc(ev.provider||'')}</span><span style="color:var(--text3);font-family:var(--mono);font-size:10px">${esc(ev.model||'')}</span></div>`;
  }
  html += '</div></div>';
  return html;
}

// ---- Session Compare ----
let _sessCompare = new Set();

async function loadSessions() {
  try {
    const dates = await api('GET', '/api/sessions');
    if (!dates || dates.length === 0) {
      document.getElementById('sessionsContent').innerHTML = '<div class="empty-state"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="14" y2="11"/></svg><p>No sessions yet</p><p class="sub">Sessions appear here as requests are made through the proxy.</p></div>';
      return;
    }
    let html = '<div style="display:flex;flex-direction:column;gap:12px">';
    for (const d of dates) {
      const sessions = await api('GET', '/api/sessions?date='+encodeURIComponent(d.date));
      if (!sessions || sessions.length === 0) continue;
      html += `<div style="margin-bottom:4px">
        <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--surface2);border-radius:8px 8px 0 0;border:1px solid var(--border2);border-bottom:none">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;color:var(--text3)"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          <strong style="font-size:13px;color:var(--text)">${esc(d.date)}</strong>
          <span style="font-size:11px;color:var(--text3)">${sessions.length} session${sessions.length>1?'s':''}</span>
        </div>
        <div style="border:1px solid var(--border2);border-radius:0 0 8px 8px;overflow:hidden">`;
      for (const s of sessions) {
        const checked = _sessCompare.has(s.file) ? 'checked' : '';
        const reqCount = s.requestCount || 0;
        const models = (s.models || []).slice(0, 3);
        const moreModels = (s.models || []).length > 3 ? '+' + ((s.models||[]).length - 3) : '';
        html += `<div style="border-bottom:1px solid var(--border2);${sessions.indexOf(s)===sessions.length-1?'border-bottom:none':''}">
          <div style="display:flex;align-items:center;gap:10px;padding:10px 14px;cursor:pointer;transition:background 0.15s" onclick="toggleSessDetail(${attrArg(s.file)})" onmouseenter="this.style.background='var(--surface2)'" onmouseleave="this.style.background=''">
            <label style="display:flex;align-items:center;cursor:pointer;position:relative" onclick="event.stopPropagation()">
              <input type="checkbox" data-sess-file="${esc(s.file)}" ${checked} onchange="toggleSessCompare(${attrArg(s.file)})" style="accent-color:var(--accent);width:15px;height:15px;cursor:pointer">
            </label>
            <span style="min-width:12px;color:var(--text3);font-size:11px;transition:transform 0.2s" id="sessArrow-${esc(s.file)}">▶</span>
            <div style="flex:1;min-width:0">
              <div style="font-size:12px;font-weight:${reqCount>0?'600':'400'};color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.file)}</div>
              ${models.length ? '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">' + models.map(m => '<span style="font-size:10px;padding:2px 6px;background:var(--accentDim);color:var(--accent2);border-radius:4px;font-family:var(--mono)">' + esc(m) + '</span>').join('') + (moreModels ? '<span style="font-size:10px;color:var(--text3)">…</span>' : '') + '</div>' : ''}
            </div>
            <div style="display:flex;align-items:center;gap:12px;flex-shrink:0">
              <div style="text-align:right;min-width:60px">
                <div style="font-size:13px;font-weight:600;color:${reqCount>0?'var(--text)':'var(--text3)'}">${reqCount}</div>
                <div style="font-size:10px;color:var(--text3)">requests</div>
              </div>
              <div style="text-align:right;min-width:50px">
                <div style="font-size:12px;color:var(--text2)">${esc(s.duration||'—')}</div>
                <div style="font-size:10px;color:var(--text3)">duration</div>
              </div>
            </div>
          </div>
          <div id="sessDetail-${esc(s.file)}" style="display:none;padding:0 14px 12px 44px;font-size:11px;color:var(--text3)"></div>
        </div>`;
      }
      html += '</div></div>';
    }
    html += '</div>';
    document.getElementById('sessionsContent').innerHTML = html;
    updateSessButtons();
  } catch { /* no sessions */ }
}

async function toggleSessDetail(file) {
  const detail = document.getElementById('sessDetail-'+file);
  const arrow = document.getElementById('sessArrow-'+file);
  if (!detail) return;
  if (detail.style.display !== 'none') { detail.style.display = 'none'; if (arrow) arrow.textContent = '▶'; return; }
  // Fetch and show requests for this session
  try {
    const reqs = await api('GET', '/api/sessions/requests?file='+encodeURIComponent(file));
    if (!Array.isArray(reqs) || reqs.length === 0) {
      detail.innerHTML = '<span style="color:var(--text3)">No requests found in DB for this session.</span>';
    } else {
      const fmtDur = ms => ms ? (ms >= 60000 ? Math.floor(ms/60000)+'m '+Math.floor((ms%60000)/1000)+'s' : Math.floor(ms/1000)+'.'+(ms%1000)+'s') : '—';
      const fmtCost = c => { const n = Number(c); return Number.isFinite(n) && n !== 0 ? '$'+n.toFixed(6) : '—'; };
      let tbl = '<table style="width:100%;border-collapse:collapse;font-size:10px"><tr style="color:var(--text3)"><th style="text-align:left;padding:4px 6px;border-bottom:1px solid var(--border2)">Time</th><th style="text-align:left;padding:4px 6px;border-bottom:1px solid var(--border2)">Model</th><th style="text-align:left;padding:4px 6px;border-bottom:1px solid var(--border2)">Provider</th><th style="text-align:right;padding:4px 6px;border-bottom:1px solid var(--border2)">Tokens</th><th style="text-align:right;padding:4px 6px;border-bottom:1px solid var(--border2)">Cost</th><th style="text-align:right;padding:4px 6px;border-bottom:1px solid var(--border2)">Duration</th></tr>';
      for (const r of reqs) {
        tbl += `<tr><td style="padding:3px 6px;border-bottom:1px solid var(--border2)">${esc(new Date(r.timestamp).toLocaleTimeString())}</td><td style="padding:3px 6px;border-bottom:1px solid var(--border2)">${esc(r.model||'—')}</td><td style="padding:3px 6px;border-bottom:1px solid var(--border2)">${esc(r.provider||'—')}</td><td style="padding:3px 6px;border-bottom:1px solid var(--border2);text-align:right">${esc(((r.prompt_tokens||0)+(r.output_tokens||0)).toLocaleString())}</td><td style="padding:3px 6px;border-bottom:1px solid var(--border2);text-align:right">${esc(fmtCost(r.cost))}</td><td style="padding:3px 6px;border-bottom:1px solid var(--border2);text-align:right">${esc(fmtDur(r.duration_ms))}</td></tr>`;
      }
      tbl += '</table>';
      detail.innerHTML = tbl;
    }
    detail.style.display = 'block';
    if (arrow) arrow.textContent = '▼';
  } catch { detail.innerHTML = '<span style="color:var(--red)">Error loading requests</span>'; detail.style.display = 'block'; }
}

function toggleSessCompare(file) {
  if (_sessCompare.has(file)) _sessCompare.delete(file);
  else if (_sessCompare.size < 2) _sessCompare.add(file);
  else toast('Select at most 2 sessions to compare');
  updateSessButtons();
  // Update checkbox visual (including reverting a 3rd checked box)
  document.querySelectorAll('#sessionsContent input[type=checkbox]').forEach(cb => {
    const sessFile = cb.dataset.sessFile;
    if (sessFile !== undefined) cb.checked = _sessCompare.has(sessFile);
  });
}

function updateSessButtons() {
  document.getElementById('sessCompareBtn').style.display = _sessCompare.size === 2 ? '' : 'none';
  document.getElementById('sessClearBtn').style.display = _sessCompare.size > 0 ? '' : 'none';
  const countEl = document.getElementById('sessSelectedCount');
  if (countEl) {
    countEl.style.display = _sessCompare.size > 0 ? '' : 'none';
    countEl.textContent = _sessCompare.size + ' selected';
  }
}

function sessClearCompare() { _sessCompare.clear(); updateSessButtons(); loadSessions(); }

async function sessCompare() {
  if (_sessCompare.size !== 2) return;
  const ids = Array.from(_sessCompare);
  try {
    const [ra, rb] = await Promise.all(ids.map(id => api('GET', '/api/sessions/requests?file='+encodeURIComponent(id))));
    const aReqs = Array.isArray(ra) ? ra : [];
    const bReqs = Array.isArray(rb) ? rb : [];
    const maxLen = Math.max(aReqs.length, bReqs.length);
    const fmtDur = ms => ms ? (ms >= 60000 ? Math.floor(ms/60000)+'m '+Math.floor((ms%60000)/1000)+'s' : Math.floor(ms/1000)+'.'+(ms%1000)+'s') : '—';
    const fmtCost = c => { const n = Number(c); return Number.isFinite(n) && n !== 0 ? '$'+n.toFixed(6) : '—'; };
    const fmtDate = ts => ts ? new Date(ts).toLocaleString() : '—';
    const colD = '<td style="padding:3px 8px;border-bottom:1px solid var(--border2);font-size:11px">';
    const rows = [];
    for (let i = 0; i < maxLen; i++) {
      const ar = aReqs[i] || {};
      const br = bReqs[i] || {};
      if (i === 0) {
        rows.push(`<tr style="background:var(--surface2)"><td colspan="4" style="padding:6px 8px;font-size:11px;font-weight:600;border-bottom:2px solid var(--accent);text-align:center">${esc(ids[0])}</td><td style="padding:6px 8px;border-bottom:2px solid var(--border2)"></td><td colspan="4" style="padding:6px 8px;font-size:11px;font-weight:600;border-bottom:2px solid var(--accent2);text-align:center">${esc(ids[1])}</td></tr>`);
      }
      rows.push(`<tr>${colD}${esc(fmtDate(ar.timestamp))}</td>${colD}${esc(ar.model||'—')}</td>${colD}${esc(((ar.prompt_tokens||0)+(ar.output_tokens||0)).toLocaleString())}</td>${colD}${esc(fmtCost(ar.cost))}</td><td style="padding:3px 8px;border-bottom:1px solid var(--border2);text-align:center;color:var(--text3);font-size:16px">⇄</td>${colD}${esc(fmtDate(br.timestamp))}</td>${colD}${esc(br.model||'—')}</td>${colD}${esc(((br.prompt_tokens||0)+(br.output_tokens||0)).toLocaleString())}</td>${colD}${esc(fmtCost(br.cost))}</td></tr>`);
    }
    if (maxLen === 0) {
      document.getElementById('toast').textContent = 'No requests found for either session'; document.getElementById('toast').style.display = 'block'; setTimeout(() => document.getElementById('toast').style.display = 'none', 3000);
      sessClearCompare(); return;
    }
    const headerCols = ['Time','Model','Tokens','Cost'];
    const hcells = headerCols.map(c => `<th style="text-align:left;padding:4px 8px;border-bottom:1px solid var(--border2);font-size:10px;text-transform:uppercase;color:var(--text3)">${c}</th>`).join('');
    const gutter = '<th style="padding:4px 8px;border-bottom:1px solid var(--border2);width:30px"></th>';
    let html = '<div id="comparePanel" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.6);z-index:1000;display:flex;align-items:center;justify-content:center" onclick="if(event.target===this)this.remove()"><div style="position:relative;background:var(--surface);border-radius:12px;padding:20px;max-width:95vw;max-height:90vh;overflow:auto">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h3 style="font-size:14px">Compare Sessions</h3><span style="font-size:11px;color:var(--text3)">Row-by-row request comparison</span><button class="btn btn-sm btn-ghost" onclick="this.closest(\'#comparePanel\').remove()">✕</button></div>'
      + '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:600px"><thead><tr>'+hcells+gutter+hcells+'</tr></thead><tbody>';
    for (const r of rows) html += r;
    html += '</tbody></table></div><div style="margin-top:8px;font-size:10px;color:var(--text3);text-align:right">Showing ' + maxLen + ' request(s) per session</div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    sessClearCompare();
  } catch (e) { toast('Compare failed', true); sessClearCompare(); }
}

// ---- Unified Search (across requests, sessions, logs) ----
async function searchAll() {
  const q = document.getElementById('globalSearch')?.value?.trim();
  if (!q) return;
  document.getElementById('globalSearchResults')?.remove();
  try {
    const r = await api('GET', '/api/search?q='+encodeURIComponent(q));
    let html = '<div id="globalSearchResults" style="position:fixed;top:60px;right:20px;width:480px;max-height:80vh;background:var(--surface);border:1px solid var(--border2);border-radius:12px;padding:16px;overflow-y:auto;z-index:999;box-shadow:0 8px 32px rgba(0,0,0,0.3)"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="font-size:14px">Results: "'+esc(q)+'"</h3><button class="btn btn-sm btn-ghost" onclick="this.closest(\'#globalSearchResults\').remove()">✕</button></div>';
    const sections = [
      { label: 'Requests', items: r.requests.rows, total: r.requests.total },
      { label: 'Sessions', items: r.sessions.rows, total: r.sessions.total },
      { label: 'Logs', items: r.logs.rows, total: r.logs.total },
    ];
    for (const sec of sections) {
      html += `<div style="margin-bottom:10px"><strong style="font-size:12px">${sec.label} (${sec.total})</strong>`;
      if (sec.items.length === 0) { html += '<div style="font-size:11px;color:var(--text3);padding:4px 0">None found</div></div>'; continue; }
      for (const item of sec.items.slice(0, 10)) {
        if (sec.label === 'Requests') html += `<div style="font-size:11px;padding:4px 6px;border-radius:4px;margin:2px 0;background:var(--surface2);cursor:pointer" onclick="switchTab('history');this.closest('#globalSearchResults').remove()">${esc(item.model||'')} · ${esc(item.provider||'')} · ${esc((item.content||'').slice(0,80))}</div>`;
        else if (sec.label === 'Sessions') html += `<div style="font-size:11px;padding:4px 6px;border-radius:4px;margin:2px 0;background:var(--surface2)">${esc(item.id||'')} · ${esc(item.started_at||'')}</div>`;
        else html += `<div style="font-size:11px;padding:4px 6px;border-radius:4px;margin:2px 0;background:var(--surface2)">[${esc(item.level||'')}] ${esc((item.msg||'').slice(0,120))}</div>`;
      }
      if (sec.items.length > 10) html += `<div style="font-size:10px;color:var(--text3);padding:2px 6px">+${sec.total - 10} more</div>`;
      html += '</div>';
    }
    html += '</div>';
    document.body.insertAdjacentHTML('beforeend', html);
  } catch {}
}
