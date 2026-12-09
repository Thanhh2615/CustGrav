// ---- Requests tab ----
let _reqPage = 1, _reqList = [];

async function renderRequests() {
  try {
    let date = document.getElementById('reqDate').value;
    if (!date) { date = todayStr(); document.getElementById('reqDate').value = date; }
    _reqList = await api('GET', '/api/requests/by-date?date='+encodeURIComponent(date));
    const filter = (document.getElementById('reqFilter').value||'').toLowerCase();
    const tf = document.getElementById('reqTypeFilter').value;
    if (filter) _reqList = _reqList.filter(r => (r.model||'').toLowerCase().includes(filter)||(r.content||'').toLowerCase().includes(filter));
    if (tf !== 'all') _reqList = _reqList.filter(r => r.type === tf);
    if (_reqPage > Math.ceil(_reqList.length/PER_PAGE)) _reqPage = 1;
    document.getElementById('reqCount').textContent = _reqList.length + ' request' + (_reqList.length!==1?'s':'') + ' on ' + date;
    const c = document.getElementById('requestsContent');
    if (_reqList.length === 0) {
      c.innerHTML = '<div class="empty-state"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg><p>No matching requests</p></div>';
      document.getElementById('reqPagination').style.display = 'none';
      return;
    }
    c.innerHTML = '<div class="table-wrap"><table><thead><tr><th style="width:70px">Time</th><th style="width:70px">Type</th><th>Model</th><th style="width:70px">Tokens</th><th>Content</th><th style="width:44px"></th></tr></thead><tbody>' + buildReqRows(_reqList, _reqPage) + '</tbody></table></div>';
    renderPagination(document.getElementById('reqPagination'), _reqPage, _reqList.length, PER_PAGE, 'goReqPage');
  } catch (e) {}
}
function goReqPage(p) { _reqPage = p; renderRequests(); }

async function clearRequests() {
  const date = document.getElementById('reqDate').value || todayStr();
  await api('DELETE','/api/requests'); openDetails.clear(); _reqPage = 1; renderRequests(); reloadAll(); toast('Requests cleared');
}

// ---- History tab (SQLite-based) ----
let _histDate = '';
let _histAll = [];
let _histPage = 1;

function todayStr() { return new Date().toISOString().slice(0,10); }

async function loadHistoryDates() {
  try {
    const dates = await api('GET', '/api/requests/dates');
    const container = document.getElementById('historyDateList');
    const currentDate = document.getElementById('historyDate').value || todayStr();
    container.innerHTML = dates.map(d =>
      `<span class="date-chip${d.date===currentDate?' active':''}" onclick="pickHistoryDate(${attrArg(d.date)})">${esc(d.date)} <span class="dc-count">${Number(d.count)||0}</span></span>`
    ).join('');
    if (!document.getElementById('historyDate').value && dates.length > 0) {
      document.getElementById('historyDate').value = dates[0].date;
    }
    loadRequestsByDate();
    // Also load dates for the selected date
  } catch (e) {}
}

function pickHistoryDate(date) {
  document.getElementById('historyDate').value = date;
  document.querySelectorAll('.date-chip').forEach(c => c.classList.toggle('active', c.textContent.trim().startsWith(date)));
  _histPage = 1;
  loadRequestsByDate();
}

async function loadRequestsByDate() {
  const date = document.getElementById('historyDate').value;
  if (!date) return;
  _histDate = date;
  try {
    _histAll = await api('GET', '/api/requests/by-date?date='+encodeURIComponent(date));
    _histPage = 1;
    renderHistoryTable();
    renderHistoryStats();
  } catch (e) {}
}

let _histSearchData = [];
let _histSearchTotal = 0;
let _histSearchTimer = null;

function filterHistory() {
  clearTimeout(_histSearchTimer);
  _histSearchTimer = setTimeout(doFilterHistory, 300);
}

async function doFilterHistory() {
  const q = (document.getElementById('historySearch').value||'').trim();
  if (q) {
    _histPage = 1;
    await loadSearchResults(q, _histPage);
  } else {
    _histSearchData = [];
    _histSearchTotal = 0;
    _histPage = 1;
    renderHistoryTable();
    renderHistoryStats();
  }
}

async function loadSearchResults(q, page) {
  try {
    const res = await api('GET', '/api/requests/search?q='+encodeURIComponent(q)+'&page='+page+'&per_page='+PER_PAGE);
    _histSearchData = res.rows || [];
    _histSearchTotal = res.total || 0;
    renderHistoryTable();
    renderHistoryStats();
  } catch {}
}

function getFilteredHistory() {
  const q = (document.getElementById('historySearch').value||'').trim();
  if (q) return _histSearchData;
  if (!_histAll) return [];
  return _histAll.filter(r =>
    (r.model||'').toLowerCase().includes(q) ||
    (r.resolved_model||'').toLowerCase().includes(q) ||
    (r.provider||'').toLowerCase().includes(q) ||
    (r.type||'').toLowerCase().includes(q) ||
    (r.content||'').toLowerCase().includes(q)
  );
}

function renderHistoryStats() {
  const q = (document.getElementById('historySearch').value||'').trim();
  const all = getFilteredHistory();
  const statsEl = document.getElementById('historyStats');
  const labelEl = document.getElementById('historyCount');
  if (all.length === 0 && !(q && _histSearchTotal > 0)) { statsEl.style.display = 'none'; return; }
  statsEl.style.display = 'grid';
  const totalTokens = all.reduce((s, r) => s + (r.prompt_tokens||0) + (r.output_tokens||0), 0);
  const totalCost = all.reduce((s, r) => s + (r.cost||0), 0);
  const durations = all.filter(r => r.duration_ms);
  const avgDur = durations.length > 0 ? Math.round(durations.reduce((s, r) => s + (r.duration_ms||0), 0) / durations.length) : null;
  const shown = all.length;
  const total = q ? _histSearchTotal : all.length;
  document.getElementById('hsReqs').textContent = shown + (shown!==total ? '/'+total : '');
  document.getElementById('hsTokens').textContent = totalTokens.toLocaleString();
  document.getElementById('hsCost').textContent = '$' + (totalCost < 0.0001 ? '0' : totalCost.toFixed(6));
  document.getElementById('hsDuration').textContent = avgDur ? avgDur + 'ms' : '—';
  labelEl.textContent = q ? `Search results: ${total} found` : (all.length + ' request' + (all.length!==1?'s':'') + ' on ' + _histDate);
}

function renderHistoryTable() {
  const c = document.getElementById('historyContent');
  const q = (document.getElementById('historySearch').value||'').trim();
  const list = getFilteredHistory();
  if (list.length === 0) {
    const msg = q ? 'No results for "'+esc(q)+'"' : 'No requests on this date';
    const sub = q ? 'Try a different search term.' : 'Start the proxy and send requests to see them here.';
    c.innerHTML = '<div class="empty-state"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><p>'+msg+'</p><p class="sub">'+sub+'</p></div>';
    document.getElementById('historyPagination').style.display = 'none';
    document.getElementById('historyStats').style.display = 'none';
    return;
  }
  const showDate = !!q;
  const cols = showDate ? '<th style="width:60px">Date</th><th style="width:70px">Time</th>' : '<th style="width:70px">Time</th>';
  let html = '<div class="table-wrap"><table><thead><tr>'+cols+'<th style="width:60px">Provider</th><th>Model</th><th style="width:50px">Type</th><th style="width:70px">Tokens</th><th style="width:80px">Cost</th><th style="width:70px">Duration</th><th style="width:44px"></th></tr></thead><tbody>';
  for (const r of list) {
    const ts = new Date(r.timestamp).toLocaleTimeString();
    const ds = showDate ? String(r.timestamp || '').slice(0,10) : '';
    const meta = PROVIDER_META[r.provider] || {};
    const provHtml = meta.logo ? logoHtml(meta,14) : esc(r.provider||'—');
    const typeTag = `<span class="tag tag-${r.type==='error'?'error':r.type==='tool-call'?'tool':r.direction==='incoming'?'incoming':'outgoing'}"><span>${esc(r.type||r.direction||'text')}</span></span>`;
    const tok = (r.prompt_tokens||0)+(r.output_tokens||0);
    const costNum = Number(r.cost);
    const costStr = r.cost ? (Number.isFinite(costNum) ? '$' + (costNum < 0.0001 ? '0' : costNum.toFixed(6)) : String(r.cost)) : '—';
    const durStr = r.duration_ms ? r.duration_ms + 'ms' : '—';
    const rid = esc(r.id);
    const open = openDetails.has(r.id) ? '' : ' style="display:none"';
    html += `<tr>
      ${showDate ? '<td style="font-size:11px;color:var(--text3);white-space:nowrap">'+esc(ds)+'</td>' : ''}
      <td style="font-size:11px;color:var(--text3);white-space:nowrap">${esc(ts)}</td>
      <td style="font-size:12px;white-space:nowrap">${provHtml}</td>
      <td style="font-size:12px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.resolved_model||r.model)}">${esc(r.resolved_model||r.model||'—')}</td>
      <td>${typeTag}</td>
      <td style="font-size:12px;color:var(--text2)">${esc(tok||'—')}</td>
      <td style="font-size:12px;color:${r.cost?'var(--text)':'var(--text3)'}">${esc(costStr)}</td>
      <td style="font-size:12px;color:var(--text2)">${esc(durStr)}</td>
      <td><button class="btn btn-icon btn-ghost" type="button" data-action="toggle-history-detail" data-req-id="${rid}" data-tooltip="Details">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 16 12 12 12 8"/></svg>
      </button></td></tr>
      <tr id="hd-${rid}"${open}><td colspan="${showDate?9:8}"><div class="req-detail-inner">
        <h4>Full Content</h4><pre>${esc(r.content||'—')}</pre>
        ${r.tool_calls ? '<h4 style="margin-top:14px">Tool Calls</h4><pre>'+esc(typeof r.tool_calls==='string'?r.tool_calls:JSON.stringify(r.tool_calls,null,2))+'</pre>' : ''}
        ${r.error ? '<h4 style="margin-top:14px;color:var(--red)">Error</h4><pre style="color:var(--red)">'+esc(r.error)+'</pre>' : ''}
        <p style="font-size:11px;color:var(--text3);margin-top:8px">ID: ${esc(r.id)} · Provider: ${esc(r.provider||'—')} · Model: ${esc(r.model||'—')} · Resolved: ${esc(r.resolved_model||r.model)}</p>
        <p style="font-size:11px;color:var(--text3)">Tokens: ${esc(tok.toLocaleString())} (${esc(r.prompt_tokens||0)} prompt + ${esc(r.output_tokens||0)} output) · Cost: ${esc(costStr)} · Duration: ${esc(durStr)}</p>
        ${r.attempts && Number(r.attempts) > 1 ? '<p style="font-size:11px;color:var(--yellow)">Attempts: '+(Number(r.attempts)||0)+'</p>' : ''}
        ${renderFailoverTimeline(r.failover_events ? (typeof r.failover_events==='string' ? safeJsonParse(r.failover_events) : r.failover_events) : null)}
        <div style="margin-top:8px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-sm" type="button" id="replay-${rid}" data-action="replay-request" data-req-id="${rid}">↻ Replay</button>
          <select id="rmodel-${rid}" style="padding:4px 6px;border-radius:4px;border:1px solid var(--border2);background:#111115;color:var(--text);font-size:11px;font-family:var(--mono);outline:none;max-width:200px">
            <option value="${esc(r.model||'')}">${esc(r.model||'')} (original)</option>
            ${_allModelNames.filter(m => m !== r.model).map(m => '<option value="'+esc(m)+'">'+esc(m)+'</option>').join('')}
          </select>
          <span class="replay-result" id="rr-${rid}" style="display:none;font-size:11px;color:var(--text2);max-height:100px;overflow-y:auto;padding:4px 8px;background:var(--surface2);border-radius:4px"></span>
        </div>
      </div></td></tr>`;
  }
  html += '</tbody></table></div>';
  c.innerHTML = html;
  renderHistoryPagination();
}

function renderHistoryPagination() {
  const q = (document.getElementById('historySearch').value||'').trim();
  const total = q ? _histSearchTotal : (getFilteredHistory()||[]).length;
  if (total <= PER_PAGE) { document.getElementById('historyPagination').style.display = 'none'; return; }
  renderPagination(document.getElementById('historyPagination'), _histPage, total, PER_PAGE, 'histGoPage');
}

function histGoPage(p) {
  _histPage = p;
  const q = (document.getElementById('historySearch').value||'').trim();
  if (q) loadSearchResults(q, p);
  else renderHistoryTable();
}

function toggleHistoryDetail(id) {
  const el = document.getElementById('hd-'+id);
  if (!el) return;
  if (openDetails.has(id)) { openDetails.delete(id); el.style.display = 'none'; }
  else { openDetails.add(id); el.style.display = 'table-row'; el.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }
}

bindReqClickAction('toggle-history-detail', (id) => toggleHistoryDetail(id));
bindReqClickAction('replay-request', (id) => replayRequest(id));
