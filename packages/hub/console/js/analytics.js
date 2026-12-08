// ---- Cost ----
function toggleCostTable(id) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('open');
}
let _costCharts = [];

function destroyCostCharts() {
  _costCharts.forEach(c => { try { c.destroy(); } catch {} });
  _costCharts = [];
}

const CHART_COLORS = ['#7c3aed','#a855f7','#22c55e','#eab308','#3b82f6','#ef4444','#ec4899','#f97316','#14b8a6','#8b5cf6'];

function chartTheme() {
  const s = getComputedStyle(document.body);
  return {
    text: (s.getPropertyValue('--text2') || '#94a3b8').trim(),
    text1: (s.getPropertyValue('--text') || '#f1f5f9').trim(),
    grid: (s.getPropertyValue('--border2') || 'rgba(255,255,255,0.06)').trim(),
    accent: (s.getPropertyValue('--accent') || '#7c3aed').trim(),
    surface2: (s.getPropertyValue('--surface2') || '#1a1a26').trim(),
    surface: (s.getPropertyValue('--surface') || '#12121a').trim(),
  };
}

function buildCostTableHtml(rows, headers, keyCol, valCols) {
  if (!rows || !rows.length) return '<div style="color:var(--text3);padding:4px">No data</div>';
  const fmt = (n) => '$' + (Number(n) || 0).toFixed(4);
  const fmtN = (n) => (Number(n) || 0).toLocaleString();
  let h = '<table><tr>'+headers.map(hh => '<th>'+esc(hh)+'</th>').join('')+'</tr>';
  rows.forEach(r => {
    h += '<tr><td style="font-weight:500;color:var(--text)">'+esc(r[keyCol]||'')+'</td>';
    valCols.forEach(vc => {
      if (vc === 'cost') h += '<td style="color:var(--accent)">'+fmt(r.total_cost)+'</td>';
      else if (vc === 'tokens') h += '<td>'+fmtN((r.prompt_tokens||0)+(r.output_tokens||0))+'</td>';
      else h += '<td>'+fmtN(r[vc]||0)+'</td>';
    });
    h += '</tr>';
  });
  return h + '</table>';
}

function setCostToday() {
  document.getElementById('costDate').value = todayStr();
  loadCostData();
}

function setCostAll() {
  document.getElementById('costDate').value = '';
  loadCostData();
}

// Track which canvases were replaced with a "no data" message so we can restore them
const _costChartIds = ['costByProviderChart','costByModelChart','costByDayChart'];
function restoreCostCanvases() {
  for (const id of _costChartIds) {
    if (document.getElementById(id)) continue;
    // The canvas was replaced by a div inside the chart-wrap. Find the parent that USED to hold the canvas.
    // We stored a hidden marker when showCostEmpty ran; if not, fall back to locating the parent card's chart-wrap.
    const stale = document.getElementById(id + 'Stale');
    if (stale && stale.parentElement) {
      const wrap = stale.parentElement;
      wrap.innerHTML = '<canvas id="'+id+'"></canvas>';
    }
  }
}

function showCostEmpty(canvasId, msg) {
  const c = document.getElementById(canvasId);
  if (!c || !c.parentElement) return;
  const wrap = c.parentElement;
  wrap.innerHTML = '<div id="'+canvasId+'Stale" style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text3);font-size:13px">'+esc(msg)+'</div>';
}

async function loadCostData() {
  // First, ensure all canvases exist (they may have been replaced by "no data" overlays)
  restoreCostCanvases();
  try {
    const date = (document.getElementById('costDate').value || '').trim();
    const endpoint = date ? `/api/cost?date=${encodeURIComponent(date)}` : '/api/cost?all=1';
    const data = await api('GET', endpoint);
    if (!data) return;
    const theme = chartTheme();
    destroyCostCharts();

    // Update scope label
    const scopeEl = document.getElementById('costScopeLabel');
    if (date) {
      scopeEl.textContent = `for ${date}`;
      document.getElementById('costTotalSub').textContent = `on ${date}`;
    } else {
      scopeEl.textContent = 'all time';
      document.getElementById('costTotalSub').textContent = 'all time';
    }
    document.getElementById('costTotalTokensSub').textContent = date ? 'prompt + output on ' + date : 'prompt + output';
    document.getElementById('costTotalReqsSub').textContent = date ? 'routed on ' + date : 'routed through proxy';
    document.getElementById('costAvgCostSub').textContent = date ? 'per request on ' + date : 'per request average';

    // Summary stats — derive from the returned data (day scope = single row)
    let total = data.total || {};
    if (data.scope === 'day' && data.byDay && data.byDay.length) {
      const r = data.byDay[0];
      total = { requests: r.requests, prompt_tokens: r.prompt_tokens, output_tokens: r.output_tokens, total_cost: r.total_cost };
    }
    document.getElementById('costTotalVal').textContent = '$' + (Number(total.total_cost) || 0).toFixed(4);
    document.getElementById('costTotalTokens').textContent = ((total.prompt_tokens||0)+(total.output_tokens||0)).toLocaleString();
    document.getElementById('costTotalReqs').textContent = (total.requests||0).toLocaleString();
    const avg = total.requests ? (Number(total.total_cost) / total.requests) : 0;
    document.getElementById('costAvgCost').textContent = '$' + (avg < 0.0001 ? '0' : avg.toFixed(6));

    // Helper to create chart with proper sizing
    function createCostChart(canvasId, type, labels, datasets, opts) {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return null;
      const ctx = canvas.getContext('2d');
      const parent = canvas.parentElement;
      const w = parent.clientWidth || 300;
      parent.style.height = type === 'doughnut' ? Math.max(220, Math.min(320, w * 0.5)) + 'px' : Math.max(220, Math.min(280, w * 0.45)) + 'px';
      canvas.height = parseInt(parent.style.height);
      canvas.width = w;
      const chart = new Chart(ctx, {
        type, data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          color: theme.text,
          borderColor: theme.grid,
          font: { family: 'var(--font)' },
          plugins: {
            legend: { position: type === 'doughnut' ? 'right' : 'bottom', align: 'center', labels: { color: theme.text, boxWidth: 12, padding: 8, font: { size: 10 } } },
            tooltip: { backgroundColor: theme.surface2, titleColor: theme.text1, bodyColor: theme.text1, borderColor: theme.grid, borderWidth: 1, cornerRadius: 8, padding: 10, bodyFont: { size: 12 } },
          },
          ...opts,
        },
      });
      _costCharts.push(chart);
      return chart;
    }

    function sumTokens(r) { return (r.prompt_tokens||0)+(r.output_tokens||0); }
    function costVal(r) { return Number(r.total_cost) || 0; }

    // By Provider — Doughnut chart (tokens)
    const prov = data.byProvider || [];
    const pLabels = prov.map(r => esc(r.key));
    const pColors = prov.map(r => {
      const meta = PROVIDER_META[r.key];
      return meta ? meta.color + 'cc' : '#7c3aedcc';
    });
    const pBorder = prov.map(r => {
      const meta = PROVIDER_META[r.key];
      return meta ? meta.color : '#7c3aed';
    });
    if (prov.length) {
      createCostChart('costByProviderChart', 'doughnut', pLabels, [{
        data: prov.map(r => sumTokens(r) || costVal(r) || 1),
        backgroundColor: pColors,
        borderColor: pBorder,
        borderWidth: 2,
        hoverOffset: 8,
      }], {
        cutout: '55%',
        plugins: {
          legend: { display: true, labels: { color: theme.text, boxWidth: 12, padding: 8, font: { size: 10 }, generateLabels: function(chart) {
            const data = chart.data;
            return data.labels.map((label, i) => {
              const r = prov[i];
              const tok = sumTokens(r);
              return {
                text: label + '  ' + (tok ? tok.toLocaleString()+' tok' : '$' + costVal(r).toFixed(4)),
                fillStyle: data.datasets[0].backgroundColor[i],
                strokeStyle: data.datasets[0].borderColor[i],
                lineWidth: 2,
                index: i,
              };
            });
          }}},
        },
      });
    } else {
      showCostEmpty('costByProviderChart', 'No provider data yet');
    }
    document.getElementById('costByProviderTable').innerHTML = buildCostTableHtml(data.byProvider, ['Provider','Requests','Tokens','Cost'], 'key', ['requests','tokens','cost']);

    // By Model — Horizontal Bar (top 10 by tokens)
    const models = (data.byModel||[]).sort((a, b) => sumTokens(b) - sumTokens(a)).slice(0, 10);
    if (models.length) {
      createCostChart('costByModelChart', 'bar', models.map(r => {
        const label = r.key || 'unknown';
        return label.length > 28 ? label.slice(0, 25) + '...' : label;
      }).reverse(), [{
        data: models.map(r => sumTokens(r)).reverse(),
        backgroundColor: models.map((_, i) => CHART_COLORS[i % CHART_COLORS.length] + '99').reverse(),
        borderColor: models.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]).reverse(),
        borderWidth: 1,
        borderRadius: 4,
      }], {
        indexAxis: 'y',
        scales: {
          x: { ticks: { color: theme.text, font: { size: 10 }, callback: (v) => Number(v) >= 1000 ? (Number(v)/1000).toFixed(1)+'k' : Number(v).toFixed(0) }, grid: { color: theme.grid } },
          y: { ticks: { color: theme.text, font: { size: 10, family: 'var(--mono)' } }, grid: { display: false } },
        },
        plugins: { legend: { display: false } },
      });
    } else {
      showCostEmpty('costByModelChart', 'No model data yet');
    }
    document.getElementById('costByModelTable').innerHTML = buildCostTableHtml(data.byModel, ['Model','Requests','Tokens','Cost'], 'key', ['requests','tokens','cost']);

    // By Day — Line chart (tokens)
    const days = (data.byDay||[]).sort((a, b) => (a.key||'').localeCompare(b.key||''));
    if (days.length) {
      createCostChart('costByDayChart', 'line', days.map(r => {
        const d = r.key || '';
        return d.length > 10 ? d.slice(5) : d;
      }), [{
        data: days.map(r => sumTokens(r)),
        backgroundColor: theme.accent + '22',
        borderColor: theme.accent,
        borderWidth: 2,
        pointBackgroundColor: theme.accent,
        pointBorderColor: '#0a0a0f',
        pointBorderWidth: 1,
        pointRadius: 3,
        pointHoverRadius: 6,
        fill: true,
        tension: 0.2,
      }], {
        scales: {
          x: { ticks: { color: theme.text, font: { size: 10 }, maxTicksLimit: 12 }, grid: { color: theme.grid } },
          y: { ticks: { color: theme.text, font: { size: 10 }, callback: (v) => Number(v) >= 1000 ? (Number(v)/1000).toFixed(1)+'k' : Number(v).toFixed(0) }, grid: { color: theme.grid } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => sumTokens(days[ctx.dataIndex]).toLocaleString() + ' tok' + (costVal(days[ctx.dataIndex]) ? '  ($' + costVal(days[ctx.dataIndex]).toFixed(4) + ')' : ''),
            },
          },
        },
      });
    } else {
      showCostEmpty('costByDayChart', 'No daily data yet');
    }
    document.getElementById('costByDayTable').innerHTML = buildCostTableHtml(data.byDay, ['Date','Requests','Tokens','Cost'], 'key', ['requests','tokens','cost']);

    loadPricingConfig();
  } catch (e) {
    const ids = ['costByProviderChart','costByModelChart','costByDayChart'];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        if (el.parentElement) {
          el.parentElement.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--red);font-size:13px">Failed: '+esc(e.message)+'</div>';
        }
      } else {
        showCostEmpty(id, 'Failed: ' + (e.message || 'unknown error'));
      }
    });
  }
}

// ---- Pricing Config Editor ----
let _pricingData = null;
let _allModelNames = [];

async function loadPricingConfig() {
  const status = document.getElementById('pricingStatus');
  status.textContent = 'Loading...';
  try {
    _pricingData = await api('GET', '/api/pricing');
    renderPricingEditor(_pricingData);
    status.textContent = '';
  } catch (e) {
    document.getElementById('pricingEditor').innerHTML = '<span style="color:var(--red)">Failed to load pricing: '+esc(e.message)+'</span>';
    status.textContent = 'Error';
  }
}

function renderPricingEditor(data) {
  const safeData = data && typeof data === 'object' ? data : {};
  const meta = safeData['$meta'] || {};
  document.getElementById('pricingAutoFree').checked = meta.autoFree !== false;
  const safePriceNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const providerIds = ALL_PROVIDERS;
  let html = '';
  for (const pid of providerIds) {
    const safePid = esc(pid);
    const pmeta = PROVIDER_META[pid] || { label: pid, color: '#888' };
    const prov = (safeData[pid] && typeof safeData[pid] === 'object') ? safeData[pid] : {};
    const entries = Object.entries(prov).filter(([k]) => k !== 'default');
    const def = (prov['default'] && typeof prov['default'] === 'object') ? prov['default'] : { input: 0, output: 0 };
    const defIn = esc(safePriceNum(def.input));
    const defOut = esc(safePriceNum(def.output));
    html += `<div class="env-section" style="padding:14px;margin-bottom:8px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        ${pmeta.logo?logoHtml(pmeta,16):'<span style="width:8px;height:8px;border-radius:50%;background:'+esc(pmeta.color||'#888')+';flex-shrink:0"></span>'}
        <span style="font-size:13px;font-weight:600">${esc(pmeta.label)}</span>
        <span style="flex:1"></span>
        <span style="font-size:10px;color:var(--text3);margin-right:4px">Input / 1M</span>
        <span style="font-size:10px;color:var(--text3);margin-right:10px">Output / 1M</span>
        <span style="font-size:11px;color:var(--text3);margin-right:4px">Default</span>
        <input class="pdef-in" data-provider="${safePid}" type="number" step="any" min="0" value="${defIn}" style="width:68px;padding:4px 6px;border-radius:4px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:11px;font-family:var(--mono);outline:none;text-align:right" title="Input price per 1M tokens">
        <input class="pdef-out" data-provider="${safePid}" type="number" step="any" min="0" value="${defOut}" style="width:68px;padding:4px 6px;border-radius:4px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:11px;font-family:var(--mono);outline:none;text-align:right" title="Default output price per 1M tokens">
        <button class="btn btn-sm btn-ghost" onclick="addPricingRow(${attrArg(pid)})" style="font-size:11px">+ Model</button>
      </div>
      <div id="pe-${safePid}">
        <div style="display:grid;grid-template-columns:1fr 80px 80px 28px;gap:6px;margin-bottom:4px;align-items:center;font-size:10px;color:var(--text3);padding:0 4px">
          <span>Model</span><span style="text-align:right">Input $</span><span style="text-align:right">Output $</span><span></span>
        </div>
        ${entries.length === 0 ? '<div style="font-size:12px;color:var(--text3);padding:4px 0">No model-specific overrides.</div>' : ''}
        ${entries.map(([model, price], i) => {
          const pIn = esc(safePriceNum(price && price.input));
          const pOut = esc(safePriceNum(price && price.output));
          return `
          <div class="prow" data-provider="${safePid}" data-idx="${i}" style="display:grid;grid-template-columns:1fr 80px 80px 28px;gap:6px;margin-bottom:6px;align-items:center">
            <input class="pmodel" value="${esc(model)}" placeholder="model-name" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none">
            <input class="pinput" type="number" step="any" min="0" value="${pIn}" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none;text-align:right" title="Input price per 1M tokens">
            <input class="poutput" type="number" step="any" min="0" value="${pOut}" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none;text-align:right" title="Output price per 1M tokens">
            <button class="btn btn-icon" onclick="removePricingRow(this)" style="width:28px;height:28px;padding:0;font-size:14px;color:var(--text3)">✕</button>
          </div>
        `;
        }).join('')}
      </div>
    </div>`;
  }
  html += `<div style="font-size:11px;color:var(--text3);padding-top:8px">Default prices are used when no model-specific override exists. Set to 0 for free models.</div>`;
  document.getElementById('pricingEditor').innerHTML = html;
}

function toggleAutoFree() {
  const checked = document.getElementById('pricingAutoFree').checked;
  if (!_pricingData) return;
  if (!_pricingData['$meta']) _pricingData['$meta'] = {};
  _pricingData['$meta'].autoFree = checked;
}

function addPricingRow(provider) {
  const container = document.getElementById('pe-'+provider);
  const rows = container.querySelectorAll('.prow');
  const idx = rows.length;
  const div = document.createElement('div');
  div.className = 'prow';
  div.style.cssText = 'display:grid;grid-template-columns:1fr 80px 80px 28px;gap:6px;margin-bottom:6px;align-items:center';
  div.innerHTML = `
    <input class="pmodel" value="" placeholder="model-name" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none">
    <input class="pinput" type="number" step="any" min="0" value="0" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none;text-align:right">
    <input class="poutput" type="number" step="any" min="0" value="0" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border2);background:#1a1a20;color:var(--text);font-size:12px;font-family:var(--mono);outline:none;text-align:right">
    <button class="btn btn-icon" onclick="removePricingRow(this)" style="width:28px;height:28px;padding:0;font-size:14px;color:var(--text3)">✕</button>
  `;
  container.appendChild(div);
  // Remove the empty-placeholder text if present
  const ph = container.querySelector('div[style*="color:var(--text3);padding:4px 0"]');
  if (ph) ph.remove();
}

function removePricingRow(btn) {
  const row = btn.closest('.prow');
  if (!row) return;
  const container = row.parentElement;
  row.remove();
  if (container.querySelectorAll('.prow').length === 0) {
    container.innerHTML = '<div style="font-size:12px;color:var(--text3);padding:4px 0">No model-specific overrides.</div>';
  }
}

function collectPricingFromEditor() {
  const data = { '$meta': _pricingData?.['$meta'] || { autoFree: true } };
  data['$meta'].autoFree = document.getElementById('pricingAutoFree').checked;
  const providerIds = ALL_PROVIDERS;
  for (const pid of providerIds) {
    const entries = {};
    const defIn = parseFloat(document.querySelector(`.pdef-in[data-provider="${pid}"]`)?.value) || 0;
    const defOut = parseFloat(document.querySelector(`.pdef-out[data-provider="${pid}"]`)?.value) || 0;
    entries['default'] = { input: defIn, output: defOut };
    const rows = document.querySelectorAll(`#pe-${pid} .prow`);
    rows.forEach(row => {
      const model = row.querySelector('.pmodel').value.trim();
      const input = parseFloat(row.querySelector('.pinput').value) || 0;
      const output = parseFloat(row.querySelector('.poutput').value) || 0;
      if (model) entries[model] = { input, output };
    });
    data[pid] = entries;
  }
  return data;
}

async function savePricingConfig() {
  const status = document.getElementById('pricingStatus');
  status.textContent = 'Saving...';
  try {
    const data = collectPricingFromEditor();
    const r = await api('POST', '/api/pricing', data);
    if (r.ok) {
      _pricingData = data;
      status.textContent = '✓ Saved';
      setTimeout(() => { status.textContent = ''; }, 2000);
      // Refresh cost data since pricing changed
      loadCostData();
    } else {
      status.textContent = 'Save failed: ' + (r.error || 'unknown');
    }
  } catch (e) {
    status.textContent = 'Error: ' + e.message;
  }
}
