// ---- Init ----
document.addEventListener('click', function(e) {
  document.querySelectorAll('.psel-menu').forEach(m => { if (!m.closest('.psel-wrap')?.contains(e.target)) m.style.display = 'none'; });
  document.querySelectorAll('.rsel-menu').forEach(m => { if (m.style.display === 'block' && !m.contains(e.target) && !m._trigger?.contains(e.target)) m.style.display = 'none'; });
  document.querySelectorAll('._dropdown-overlay').forEach(m => { if (!m.contains(e.target)) m.remove(); });
});
document.addEventListener('scroll', function(e) {
  const target = e.target;
  document.querySelectorAll('.psel-menu').forEach(m => { if (!m.contains(target)) m.style.display = 'none'; });
  document.querySelectorAll('.rsel-menu').forEach(m => { if (!m.contains(target)) m.style.display = 'none'; });
}, true);
[document.getElementById('reqPagination')].forEach(el => { if (el) el.style.display='none'; });
document.getElementById('historyDate').value = todayStr();
initSidebar(); initShortcuts();
loadProviderMetadata().then(() => { reloadAll(); loadModelConfig(); browseInit(); }).catch(error => toast(error.message, true));
connectSSE(); loadHistoryDates(); loadReasoningEffort();
api('GET','/api/logs').then(logs => { logs.forEach(e => { logBuf.push(e); appendLog(e, true); }); }).catch(()=>{});
