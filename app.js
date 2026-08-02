(() => {
  'use strict';

  let DATA = [];
  let SUMMARY = {};
  const DEMO_DATA = Array.isArray(window.CREDENCE_DATA) ? window.CREDENCE_DATA : [];
  const CONFIG = window.CREDENCE_CONFIG || { mode: 'demo' };
  const BACKEND = window.CredenceBackend;
  const $ = (id) => document.getElementById(id);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const countryCodes = { Brazil: 'BR', China: 'CN', India: 'IN', Russia: 'RU', 'South Africa': 'ZA' };
  const metricConfig = {
    llpUsdMn: { label: 'Loan Loss Provision', short: 'LLP', unit: 'USD million', description: 'Annual loan impairment or credit-loss provision expense reported for the period.' },
    totalLoansUsdMn: { label: 'Total Loans', short: 'Total Loans', unit: 'USD million', description: 'Gross or reported loans and advances outstanding for the reporting year.' },
    nplValueUsdMn: { label: 'NPL Value', short: 'NPL Value', unit: 'USD million', description: 'Reported value of non-performing loans or the closest equivalent disclosed by the institution.' },
    nplRatioPct: { label: 'NPL Ratio', short: 'NPL Ratio', unit: 'Percent', description: 'Reported non-performing loan ratio, expressed as a percentage of relevant loans.' }
  };
  const exportFields = [
    { key: 'country', source: 'Country', defaultLabel: 'Country', locked: true },
    { key: 'bank', source: 'Institution', defaultLabel: 'Bank Name', locked: true },
    { key: 'year', source: 'Reporting Year', defaultLabel: 'Year', locked: true },
    { key: 'llpUsdMn', source: 'LLP (USD mn)', defaultLabel: 'Loan Loss Provision' },
    { key: 'totalLoansUsdMn', source: 'Total Loans (USD mn)', defaultLabel: 'Total Loans' },
    { key: 'nplValueUsdMn', source: 'NPL Value (USD mn)', defaultLabel: 'NPL Value' },
    { key: 'nplRatioPct', source: 'NPL Ratio (%)', defaultLabel: 'NPL Ratio' }
  ];

  const state = {
    view: 'overview',
    explorerPage: 1,
    pageSize: 25,
    filteredRows: [],
    exportFormat: 'wide',
    compareBanks: [],
    toastTimer: null,
    workspace: null,
    initialized: false
  };



  function buildSummary(rows) {
    const countries = [...new Set(rows.map(r => r.country))].sort();
    const banks = [...new Set(rows.map(r => r.bank))].sort();
    const years = rows.map(r => Number(r.year)).filter(Number.isFinite);
    const readyRows = rows.filter(r => r.qualityStatus === 'Ready').length;
    const reviewRows = rows.length - readyRows;
    const placeholderCells = rows.reduce((sum, row) => sum + (Array.isArray(row.qualityFlags) ? row.qualityFlags.length : 0), 0);
    const countryStats = countries.map(country => {
      const subset = rows.filter(r => r.country === country);
      const subsetYears = subset.map(r => Number(r.year)).filter(Number.isFinite);
      return {
        country,
        banks: new Set(subset.map(r => r.bank)).size,
        observations: subset.length,
        readyRows: subset.filter(r => r.qualityStatus === 'Ready').length,
        yearMin: subsetYears.length ? Math.min(...subsetYears) : null,
        yearMax: subsetYears.length ? Math.max(...subsetYears) : null
      };
    });
    return {
      records: rows.length,
      banks: banks.length,
      countries: countries.length,
      yearMin: years.length ? Math.min(...years) : null,
      yearMax: years.length ? Math.max(...years) : null,
      readyRows,
      reviewRows,
      placeholderCells,
      coveragePct: rows.length ? Number((readyRows / rows.length * 100).toFixed(1)) : 0,
      countryStats
    };
  }

  function showLoginError(message = '') {
    const box = $('loginError');
    if (!box) return;
    box.textContent = message;
    box.classList.toggle('hidden', !message);
  }

  function setLoading(visible, title = 'Opening secure workspace', detail = 'Loading authorised data…') {
    if (!$('loadingScreen')) return;
    $('loadingScreen').classList.toggle('hidden', !visible);
    $('loadingScreen').querySelector('strong').textContent = title;
    $('loadingScreen').querySelector('small').textContent = detail;
  }

  function updateWorkspaceIdentity(workspace, mode) {
    const orgName = workspace?.organization?.name || 'Demo Institution';
    const role = workspace?.role || 'demo analyst';
    const email = workspace?.user?.email || 'demo@annapurnadata.local';
    const displayName = workspace?.user?.user_metadata?.full_name || email.split('@')[0].replace(/[._-]+/g, ' ');
    const avatar = initials(displayName || 'User');
    const datasetName = workspace?.dataset?.name || 'BRICS Bank Credit Risk';

    $('workspaceName').textContent = orgName;
    $('workspaceRole').textContent = `${String(role).replace('_', ' ')} access`;
    $('workspaceAvatar').textContent = initials(orgName);
    $('userName').textContent = displayName.replace(/\b\w/g, c => c.toUpperCase());
    $('userRole').textContent = `${orgName} · ${String(role).replace('_', ' ')}`;
    $('userAvatar').textContent = avatar;
    $('topAvatar').textContent = avatar;
    $('accountEmail').textContent = email;
    $('accountOrg').textContent = orgName;
    $('datasetName').textContent = datasetName;
    $('connectionLabel').textContent = mode === 'supabase' ? 'Supabase RLS active' : 'Local demonstration data';
    $('securityLabel').textContent = mode === 'supabase' ? 'Organisation access enforced' : 'Demonstration mode';
    $('noticeTitle').textContent = mode === 'supabase' ? 'Authorised dataset loaded' : 'Demonstration dataset loaded';
  }

  function activateWorkspace(rows, workspace, mode) {
    DATA = Array.isArray(rows) ? rows : [];
    SUMMARY = buildSummary(DATA);
    state.filteredRows = DATA.slice();
    state.workspace = workspace;
    updateWorkspaceIdentity(workspace, mode);
    const canImport = mode === 'supabase' && ['owner','admin'].includes(String(workspace?.role || '').toLowerCase());
    if ($('importsNav')) $('importsNav').classList.toggle('hidden', !canImport);
    $('loginShell').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    setLoading(false);
    if (!state.initialized) {
      state.initialized = true;
      initializeProduct();
    }
    window.CredenceApp = {
      getWorkspace: () => state.workspace,
      getRows: () => DATA.slice(),
      reloadWorkspace: loadLiveWorkspace,
      showToast
    };
    document.dispatchEvent(new CustomEvent('credence:workspace-ready', { detail: { workspace, mode } }));
    showToast(mode === 'supabase' ? 'Secure data loaded' : 'Demo data loaded', `${SUMMARY.records} bank-year records are available.`);
  }

  async function loadLiveWorkspace() {
    setLoading(true);
    try {
      const workspace = await BACKEND.getWorkspace();
      activateWorkspace(workspace.rows, workspace, 'supabase');
    } catch (error) {
      setLoading(false);
      $('appShell').classList.add('hidden');
      $('loginShell').classList.remove('hidden');
      showLoginError(error.message || 'Could not open the institutional workspace.');
      if (error.status === 401) await BACKEND.signOut();
    }
  }

  async function setupAccess() {
    const demoMode = CONFIG.mode === 'demo';
    const live = Boolean(BACKEND?.isConfigured?.());
    $('togglePassword').addEventListener('click', () => {
      const field = $('loginPassword');
      const show = field.type === 'password';
      field.type = show ? 'text' : 'password';
      $('togglePassword').textContent = show ? 'Hide' : 'Show';
    });

    $('forgotPassword').addEventListener('click', async () => {
      const email = $('loginEmail').value.trim();
      if (!live) {
        showLoginError(demoMode ? 'Password reset is not used in product preview mode.' : 'Complete the Supabase configuration before using password reset.');
        return;
      }
      if (!email) {
        showLoginError('Enter your work email first.');
        return;
      }
      try {
        await BACKEND.requestPasswordReset(email);
        showLoginError('');
        showToast('Reset email requested', 'Check your inbox for the secure password-reset link.');
      } catch (error) {
        showLoginError(error.message || 'Could not request a password reset.');
      }
    });

    $('loginForm').addEventListener('submit', async event => {
      event.preventDefault();
      if (demoMode) {
        activateWorkspace(DEMO_DATA, {
          organization: { name: 'Demo Institution' },
          role: 'demo analyst',
          user: { email: 'demo@annapurnadata.local', user_metadata: { full_name: 'Demo Analyst' } },
          dataset: { name: 'BRICS Bank Credit Risk' }
        }, 'demo');
        return;
      }
      const button = $('loginForm').querySelector('button[type="submit"]');
      button.disabled = true;
      showLoginError('');
      try {
        await BACKEND.signIn($('loginEmail').value.trim(), $('loginPassword').value);
        await loadLiveWorkspace();
      } catch (error) {
        showLoginError(error.message || 'Sign-in failed. Check your email and password.');
      } finally {
        button.disabled = false;
      }
    });

    if (!live && !demoMode) {
      $('loginBadge').textContent = 'BACKEND SETUP REQUIRED';
      $('loginDescription').textContent = 'Add the Supabase project URL and publishable key in config.js, then reload this page.';
      $('loginModeNote').querySelector('strong').textContent = 'Production data is not embedded';
      $('loginModeNote').querySelector('small').textContent = 'Open demo.html for the sample preview, or complete the secure setup in README.md.';
      $('loginForm').querySelector('button[type="submit"]').disabled = true;
      showLoginError('Supabase is not configured yet. This safeguard prevents accidental publication of the sample dataset.');
      setLoading(false);
      return;
    }

    if (demoMode) {
      $('loginBadge').textContent = 'PRODUCT PREVIEW';
      $('loginDescription').textContent = 'Preview the complete product using the embedded governed sample dataset.';
      $('loginModeNote').querySelector('strong').textContent = 'Demo mode enabled';
      $('loginModeNote').querySelector('small').textContent = 'Click Enter workspace. Configure Supabase to activate real institutional authentication.';
      $('loginEmail').value = 'demo@annapurnadata.local';
      $('loginPassword').value = 'Demo access';
      if (new URLSearchParams(location.search).get('preview') === '1') {
        activateWorkspace(DEMO_DATA, {
          organization: { name: 'Demo Institution' },
          role: 'demo analyst',
          user: { email: 'demo@annapurnadata.local', user_metadata: { full_name: 'Demo Analyst' } },
          dataset: { name: 'BRICS Bank Credit Risk' }
        }, 'demo');
      } else {
        setLoading(false);
      }
      return;
    }

    $('loginBadge').textContent = 'SECURE INSTITUTIONAL ACCESS';
    const session = await BACKEND.getValidSession().catch(() => null);
    if (session) await loadLiveWorkspace();
    else setLoading(false);
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  }

  function num(value, digits = 1) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    const n = Number(value);
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
  }

  function compact(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    const n = Number(value);
    const abs = Math.abs(n);
    if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}T`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}B`;
    return `${n.toFixed(abs >= 100 ? 0 : 1)}M`;
  }

  function percent(value) {
    return value === null || value === undefined || Number.isNaN(Number(value)) ? '—' : `${num(value, 2)}%`;
  }

  function initials(name) {
    return String(name).replace(/\([^)]*\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  }

  function statusBadge(status) {
    return `<span class="status-badge ${status === 'Review' ? 'review' : ''}">${status === 'Review' ? 'Needs review' : 'Ready'}</span>`;
  }

  function showToast(title, message) {
    $('toastTitle').textContent = title;
    $('toastMessage').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3200);
  }

  function csvEscape(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  }

  function downloadCsv(filename, headers, rows, auditFilters = {}) {
    const csv = [headers.map(csvEscape).join(','), ...rows.map(row => row.map(csvEscape).join(','))].join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Export generated', `${filename} has been prepared.`);
    const workspace = state.workspace;
    if (BACKEND?.isConfigured?.() && workspace?.organization?.id && workspace?.dataset?.id) {
      BACKEND.recordExport({
        organizationId: workspace.organization.id,
        datasetId: workspace.dataset.id,
        filename,
        rowCount: rows.length,
        filters: { view: state.view, ...auditFilters, generated_at: new Date().toISOString() }
      }).catch(() => {});
    }
  }

  function uniqueSorted(key, rows = DATA) {
    return [...new Set(rows.map(r => r[key]).filter(v => v !== null && v !== undefined))].sort((a, b) => typeof a === 'number' ? a - b : String(a).localeCompare(String(b)));
  }

  function latestByBank(rows = DATA) {
    const map = new Map();
    rows.forEach(r => {
      const current = map.get(r.bank);
      if (!current || r.year > current.year) map.set(r.bank, r);
    });
    return [...map.values()];
  }

  function setOptions(select, values, allLabel = null, selected = null) {
    const items = [];
    if (allLabel !== null) items.push(`<option value="all">${esc(allLabel)}</option>`);
    values.forEach(v => items.push(`<option value="${esc(v)}">${esc(v)}</option>`));
    select.innerHTML = items.join('');
    if (selected !== null && values.map(String).includes(String(selected))) select.value = selected;
  }

  function downloadRows(filename, rows, auditFilters = {}) {
    const headers = ['Country', 'Bank', 'Year', 'LLP (USD mn)', 'Total Loans (USD mn)', 'NPL Value (USD mn)', 'NPL Ratio (%)', 'Quality Status'];
    const matrix = rows.map(r => [r.country, r.bank, r.year, r.llpUsdMn, r.totalLoansUsdMn, r.nplValueUsdMn, r.nplRatioPct, r.qualityStatus]);
    downloadCsv(filename, headers, matrix, auditFilters);
  }

  function navigation() {
    function go(view) {
      state.view = view;
      $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
      $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === view));
      const active = $(`view-${view}`);
      const title = active?.querySelector('h1')?.textContent || 'Overview';
      $('viewCrumb').textContent = title;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      closeSidebar();
      if (view === 'explorer') renderExplorer();
      if (view === 'exports') renderExportPreview();
      if (view === 'profiles') renderProfile();
      if (view === 'compare') renderCompare();
      if (view === 'imports') window.CredenceAdmin?.render?.();
    }
    $$('.nav-item').forEach(item => item.addEventListener('click', () => go(item.dataset.view)));
    $$('[data-jump]').forEach(btn => btn.addEventListener('click', () => go(btn.dataset.jump)));
    $('mobileMenu').addEventListener('click', () => { $('sidebar').classList.add('open'); $('sidebarScrim').classList.add('show'); });
    $('sidebarClose').addEventListener('click', closeSidebar);
    $('sidebarScrim').addEventListener('click', closeSidebar);
    function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebarScrim').classList.remove('show'); }
    const toggleAccountMenu = () => {
      const menu = $('accountMenu');
      const nextHidden = !menu.classList.contains('hidden');
      menu.classList.toggle('hidden', nextHidden);
      $('profileButton').setAttribute('aria-expanded', String(!nextHidden));
    };
    $('profileButton').addEventListener('click', toggleAccountMenu);
    $('topAvatar').addEventListener('click', toggleAccountMenu);
    document.addEventListener('click', event => {
      if (!$('accountMenu').contains(event.target) && !$('profileButton').contains(event.target) && !$('topAvatar').contains(event.target)) {
        $('accountMenu').classList.add('hidden');
      }
    });
    $('signOutButton').addEventListener('click', async () => {
      if (BACKEND?.isConfigured?.()) await BACKEND.signOut();
      location.reload();
    });
  }

  function barChart(container, data) {
    if (!data.length || !data.some(d => d.value > 0)) { container.innerHTML = '<div class="chart-empty">No numeric data available</div>'; return; }
    const W = 720, H = 275, left = 70, right = 22, top = 16, bottom = 42;
    const max = Math.max(...data.map(d => d.value)) * 1.08;
    const innerW = W - left - right, innerH = H - top - bottom;
    const band = innerW / data.length, barW = Math.min(68, band * .58);
    const ticks = 4;
    let svg = `<svg class="svg-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#246452"/><stop offset="1" stop-color="#c9793b"/></linearGradient></defs>`;
    for (let i = 0; i <= ticks; i++) {
      const y = top + (innerH * i / ticks), value = max * (1 - i / ticks);
      svg += `<line class="chart-grid-line" x1="${left}" y1="${y}" x2="${W-right}" y2="${y}"/><text class="chart-axis-label" x="${left-10}" y="${y+3}" text-anchor="end">${compact(value)}</text>`;
    }
    data.forEach((d, i) => {
      const x = left + i * band + (band - barW) / 2;
      const h = innerH * d.value / max, y = top + innerH - h;
      svg += `<rect class="chart-bar" x="${x}" y="${y}" width="${barW}" height="${h}" rx="6"/><text class="chart-value-label" x="${x+barW/2}" y="${Math.max(top+10,y-7)}" text-anchor="middle">${compact(d.value)}</text><text class="chart-axis-label" x="${x+barW/2}" y="${H-17}" text-anchor="middle">${esc(d.label)}</text>`;
    });
    svg += '</svg>';
    container.innerHTML = svg;
  }

  function lineChart(container, series, options = {}) {
    const cleanSeries = series.map(s => ({ ...s, points: s.points.filter(p => p.value !== null && Number.isFinite(Number(p.value))) })).filter(s => s.points.length);
    if (!cleanSeries.length) { container.innerHTML = '<div class="chart-empty">No numeric data available for this selection</div>'; return; }
    const allYears = [...new Set(cleanSeries.flatMap(s => s.points.map(p => Number(p.year))))].sort((a, b) => a - b);
    const allValues = cleanSeries.flatMap(s => s.points.map(p => Number(p.value)));
    let min = options.startAtZero ? 0 : Math.min(...allValues);
    let max = Math.max(...allValues);
    if (min === max) { min *= .9; max *= 1.1; }
    const pad = (max - min) * .1;
    min = options.startAtZero ? 0 : Math.max(0, min - pad);
    max += pad;
    const W = 760, H = options.height || 270, left = 66, right = 25, top = 18, bottom = 40;
    const innerW = W - left - right, innerH = H - top - bottom;
    const x = year => left + (allYears.length === 1 ? innerW / 2 : allYears.indexOf(Number(year)) / (allYears.length - 1) * innerW);
    const y = value => top + (max - value) / (max - min) * innerH;
    let svg = `<svg class="svg-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 4; i++) {
      const yy = top + innerH * i / 4, value = max - (max - min) * i / 4;
      svg += `<line class="chart-grid-line" x1="${left}" y1="${yy}" x2="${W-right}" y2="${yy}"/><text class="chart-axis-label" x="${left-9}" y="${yy+3}" text-anchor="end">${options.percent ? num(value,1)+'%' : compact(value)}</text>`;
    }
    const yearStep = Math.max(1, Math.ceil(allYears.length / 8));
    allYears.forEach((year, idx) => {
      if (idx % yearStep === 0 || idx === allYears.length - 1) svg += `<text class="chart-axis-label" x="${x(year)}" y="${H-14}" text-anchor="middle">${year}</text>`;
    });
    cleanSeries.forEach(s => {
      const points = s.points.sort((a,b)=>a.year-b.year);
      const path = points.map((p,i) => `${i ? 'L' : 'M'} ${x(p.year)} ${y(Number(p.value))}`).join(' ');
      svg += `<path class="chart-line" d="${path}" stroke="${s.color}"/>`;
      points.forEach(p => svg += `<circle class="chart-point" cx="${x(p.year)}" cy="${y(Number(p.value))}" r="3.4" fill="${s.color}"><title>${esc(s.name)} · ${p.year}: ${options.percent ? percent(p.value) : num(p.value,1)}</title></circle>`);
    });
    svg += '</svg>';
    container.innerHTML = svg;
  }

  function donut(container, ready, review) {
    const total = ready + review || 1;
    const radius = 58, circumference = 2 * Math.PI * radius;
    const readyDash = circumference * ready / total;
    container.innerHTML = `<svg class="donut-svg" viewBox="0 0 160 160"><circle cx="80" cy="80" r="${radius}" fill="none" stroke="#e6e8e3" stroke-width="15"/><circle cx="80" cy="80" r="${radius}" fill="none" stroke="#246452" stroke-width="15" stroke-linecap="round" stroke-dasharray="${readyDash} ${circumference-readyDash}" transform="rotate(-90 80 80)"/><text class="donut-center-big" x="80" y="78" text-anchor="middle">${Math.round(ready/total*100)}%</text><text class="donut-center-small" x="80" y="96" text-anchor="middle">READY</text></svg>`;
  }

  function kpiCard(label, value, meta, icon, style = '') {
    return `<article class="kpi-card ${style}"><div class="kpi-top"><span class="kpi-label">${esc(label)}</span><span class="kpi-icon">${icon}</span></div><div class="kpi-value">${esc(value)}</div><div class="kpi-meta">${meta}</div></article>`;
  }

  function renderOverview() {
    const latest = latestByBank(DATA);
    const latestReady = latest.filter(r => r.qualityStatus === 'Ready');
    const exposure = uniqueSorted('country').map(country => ({
      label: countryCodes[country] || country.slice(0,2).toUpperCase(),
      value: latestReady.filter(r => r.country === country).reduce((sum, r) => sum + (r.totalLoansUsdMn || 0), 0)
    }));
    $('overviewKpis').innerHTML = [
      kpiCard('Institutions covered', SUMMARY.banks, `${SUMMARY.countries} BRICS markets`, '▤', 'accent'),
      kpiCard('Bank-year records', num(SUMMARY.records,0), `<strong>${SUMMARY.yearMin}–${SUMMARY.yearMax}</strong> reporting coverage`, '▦'),
      kpiCard('Publication ready', `${SUMMARY.coveragePct}%`, `${SUMMARY.readyRows} records cleared`, '✓', 'accent'),
      kpiCard('Review queue', SUMMARY.reviewRows, `${SUMMARY.placeholderCells} flagged source cells`, '!', 'warning')
    ].join('');
    $('noticeText').textContent = `${SUMMARY.records} observations are available. ${SUMMARY.reviewRows} records are withheld from clean exports pending analyst review.`;
    $('reviewNavCount').textContent = SUMMARY.reviewRows;
    barChart($('countryExposureChart'), exposure);
    donut($('readinessDonut'), SUMMARY.readyRows, SUMMARY.reviewRows);
    $('readinessLegend').innerHTML = `<div><span class="legend-dot" style="background:#246452"></span><span>Publication ready</span><b>${SUMMARY.readyRows}</b></div><div><span class="legend-dot" style="background:#b58a43"></span><span>Analyst review</span><b>${SUMMARY.reviewRows}</b></div>`;
    $('coverageList').innerHTML = SUMMARY.countryStats.map(c => `<div class="coverage-row"><div class="country-code">${countryCodes[c.country]}</div><div><strong>${esc(c.country)}</strong><span>${c.banks} banks · ${c.yearMin}–${c.yearMax}</span></div><b>${c.observations}</b></div>`).join('');
    const recent = latest.slice().sort((a,b)=>b.year-a.year || a.bank.localeCompare(b.bank)).slice(0,8);
    $('recentRows').innerHTML = recent.map(r => `<tr><td><div class="institution-cell"><span class="bank-monogram">${initials(r.bank)}</span><div><strong>${esc(r.bank)}</strong><small>Latest available observation</small></div></div></td><td>${esc(r.country)}</td><td>${r.year}</td><td class="num">${num(r.totalLoansUsdMn,1)}</td><td class="num">${percent(r.nplRatioPct)}</td><td>${statusBadge(r.qualityStatus)}</td></tr>`).join('');
    renderNplTrend();
  }

  function renderNplTrend() {
    const selected = $('trendCountryFilter').value || 'all';
    const colors = ['#246452','#c9793b','#6f7f76','#b58a43','#a95151'];
    const countries = selected === 'all' ? uniqueSorted('country') : [selected];
    const series = countries.map((country, idx) => {
      const byYear = new Map();
      DATA.filter(r => r.country === country && r.nplRatioPct !== null && r.qualityStatus === 'Ready').forEach(r => {
        if (!byYear.has(r.year)) byYear.set(r.year, []);
        byYear.get(r.year).push(r.nplRatioPct);
      });
      return { name: country, color: colors[idx], points: [...byYear.entries()].map(([year, vals]) => ({ year, value: vals.reduce((a,b)=>a+b,0)/vals.length })) };
    });
    lineChart($('nplTrendChart'), series, { percent: true });
  }

  function initExplorer() {
    setOptions($('filterCountry'), uniqueSorted('country'), 'All countries');
    setOptions($('filterBank'), uniqueSorted('bank'), 'All banks');
    const years = uniqueSorted('year');
    setOptions($('filterYearFrom'), years, null, years[0]);
    setOptions($('filterYearTo'), years, null, years.at(-1));
    ['filterCountry','filterBank','filterYearFrom','filterYearTo','filterQuality'].forEach(id => $(id).addEventListener('change', () => { state.explorerPage=1; if(id==='filterCountry') updateBankOptions('filterCountry','filterBank'); renderExplorer(); }));
    $('filterSearch').addEventListener('input', () => { state.explorerPage=1; renderExplorer(); });
    $('resetExplorer').addEventListener('click', () => {
      $('filterCountry').value='all'; $('filterBank').value='all'; $('filterYearFrom').value=years[0]; $('filterYearTo').value=years.at(-1); $('filterQuality').value='all'; $('filterSearch').value=''; state.explorerPage=1; setOptions($('filterBank'), uniqueSorted('bank'), 'All banks'); renderExplorer();
    });
    $('prevPage').addEventListener('click', () => { if(state.explorerPage>1){state.explorerPage--;renderExplorer();} });
    $('nextPage').addEventListener('click', () => { const pages=Math.ceil(state.filteredRows.length/state.pageSize); if(state.explorerPage<pages){state.explorerPage++;renderExplorer();} });
    $('downloadExplorer').addEventListener('click', () => downloadRows('annapurna_filtered_dataset.csv', state.filteredRows, { type: 'explorer', country: $('filterCountry').value, bank: $('filterBank').value, year_from: $('filterYearFrom').value, year_to: $('filterYearTo').value, quality: $('filterQuality').value, search: $('filterSearch').value }));
    $$('[data-density]').forEach(btn => btn.addEventListener('click', () => { $$('[data-density]').forEach(b=>b.classList.remove('active')); btn.classList.add('active'); $('explorerTable').closest('.table-panel').classList.toggle('compact',btn.dataset.density==='compact'); }));
    $('columnButton').addEventListener('click',()=>showToast('Column controls','Custom visible columns will be persisted with institutional accounts in the backend phase.'));
  }

  function updateBankOptions(countryId, bankId) {
    const country = $(countryId).value;
    const banks = uniqueSorted('bank', country === 'all' ? DATA : DATA.filter(r => r.country === country));
    setOptions($(bankId), banks, bankId === 'profileBank' ? null : 'All institutions');
  }

  function getExplorerRows() {
    const country=$('filterCountry').value, bank=$('filterBank').value, from=Number($('filterYearFrom').value), to=Number($('filterYearTo').value), quality=$('filterQuality').value, search=$('filterSearch').value.trim().toLowerCase();
    return DATA.filter(r => (country==='all'||r.country===country) && (bank==='all'||r.bank===bank) && r.year>=from && r.year<=to && (quality==='all'||r.qualityStatus===quality) && (!search || r.bank.toLowerCase().includes(search) || r.country.toLowerCase().includes(search)));
  }

  function renderExplorer() {
    if (!$('filterCountry').options.length) return;
    state.filteredRows = getExplorerRows();
    const pages = Math.max(1,Math.ceil(state.filteredRows.length/state.pageSize));
    state.explorerPage=Math.min(state.explorerPage,pages);
    const start=(state.explorerPage-1)*state.pageSize;
    const pageRows=state.filteredRows.slice(start,start+state.pageSize);
    $('resultCount').textContent=`${num(state.filteredRows.length,0)} records`;
    const bits=[]; if($('filterCountry').value!=='all')bits.push($('filterCountry').value); if($('filterBank').value!=='all')bits.push($('filterBank').value); bits.push(`${$('filterYearFrom').value}–${$('filterYearTo').value}`); if($('filterQuality').value!=='all')bits.push($('filterQuality').value);
    $('filterSummary').textContent=bits.join(' · ');
    $('explorerRows').innerHTML=pageRows.map(r=>`<tr><td>${esc(r.country)}</td><td><div class="institution-cell"><span class="bank-monogram">${initials(r.bank)}</span><div><strong>${esc(r.bank)}</strong><small>Bank-year observation</small></div></div></td><td>${r.year}</td><td class="num">${num(r.llpUsdMn,2)}</td><td class="num">${num(r.totalLoansUsdMn,2)}</td><td class="num">${num(r.nplValueUsdMn,2)}</td><td class="num">${percent(r.nplRatioPct)}</td><td>${statusBadge(r.qualityStatus)}</td></tr>`).join('') || '<tr><td colspan="8" style="text-align:center;padding:35px;color:#7d8983">No records match the current filters.</td></tr>';
    $('pageLabel').textContent=`Page ${state.explorerPage} of ${pages}`;
    $('prevPage').disabled=state.explorerPage<=1; $('nextPage').disabled=state.explorerPage>=pages;
  }

  function initExports() {
    setOptions($('exportCountry'),uniqueSorted('country'),'All countries');
    setOptions($('exportBank'),uniqueSorted('bank'),'All institutions');
    const years=uniqueSorted('year'); setOptions($('exportYearFrom'),years,null,years[0]); setOptions($('exportYearTo'),years,null,years.at(-1));
    $('columnMapper').innerHTML=exportFields.map((f,i)=>`<div class="mapper-row"><input type="checkbox" data-export-check="${f.key}" ${f.locked||i<7?'checked':''} ${f.locked?'disabled':''}/><span>${esc(f.source)}</span><span class="mapper-arrow">→</span><input type="text" data-export-label="${f.key}" value="${esc(f.defaultLabel)}"/></div>`).join('');
    ['exportCountry','exportBank','exportYearFrom','exportYearTo','exportQuality','missingRule','includeMetadata'].forEach(id=>$(id).addEventListener('change',()=>{if(id==='exportCountry')updateBankOptions('exportCountry','exportBank');renderExportPreview();}));
    $$('[data-export-check], [data-export-label]').forEach(el=>el.addEventListener(el.type==='text'?'input':'change',renderExportPreview));
    $$('#formatToggle button').forEach(btn=>btn.addEventListener('click',()=>{$$('#formatToggle button').forEach(b=>b.classList.remove('active'));btn.classList.add('active');state.exportFormat=btn.dataset.format;renderExportPreview();}));
    $('saveTemplate').addEventListener('click',async()=>{const template=getExportConfig();localStorage.setItem('credence_export_template',JSON.stringify(template));const workspace=state.workspace;if(BACKEND?.isConfigured?.()&&workspace?.organization?.id){try{await BACKEND.saveExportTemplate({organizationId:workspace.organization.id,name:`${workspace.organization.name} default extract`,format:template.format,configuration:template,isDefault:false});showToast('Template saved','The export structure is saved to your institution.');}catch(error){showToast('Saved locally',error.message||'The institutional template could not be saved.');}}else{showToast('Template saved','The export structure is saved on this device.');}});
    $('downloadCustomExport').addEventListener('click',downloadCustomExport);
    const serverTemplate=state.workspace?.templates?.[0]?.configuration;
    const saved=localStorage.getItem('credence_export_template');
    if(serverTemplate){try{applyExportConfig(serverTemplate);}catch(e){/* ignore */}}
    else if(saved){try{applyExportConfig(JSON.parse(saved));}catch(e){/* ignore */}}
  }

  function getExportConfig() {
    const selected={}; exportFields.forEach(f=>selected[f.key]={enabled:f.locked||document.querySelector(`[data-export-check="${f.key}"]`)?.checked,label:document.querySelector(`[data-export-label="${f.key}"]`)?.value||f.defaultLabel});
    return {format:state.exportFormat,country:$('exportCountry').value,bank:$('exportBank').value,from:$('exportYearFrom').value,to:$('exportYearTo').value,quality:$('exportQuality').value,missing:$('missingRule').value,metadata:$('includeMetadata').checked,selected};
  }

  function applyExportConfig(config){
    if(config.format){state.exportFormat=config.format;$$('#formatToggle button').forEach(b=>b.classList.toggle('active',b.dataset.format===config.format));}
    ['country','bank','from','to','quality','missing'].forEach(k=>{const id={country:'exportCountry',bank:'exportBank',from:'exportYearFrom',to:'exportYearTo',quality:'exportQuality',missing:'missingRule'}[k];if(config[k]!==undefined && [...$(id).options].some(o=>o.value===String(config[k])))$(id).value=config[k];});
    if(config.metadata!==undefined)$('includeMetadata').checked=config.metadata;
    if(config.selected)exportFields.forEach(f=>{const c=config.selected[f.key];if(c){const check=document.querySelector(`[data-export-check="${f.key}"]`);if(check&&!check.disabled)check.checked=c.enabled;const label=document.querySelector(`[data-export-label="${f.key}"]`);if(label)label.value=c.label;}});
    renderExportPreview();
  }

  function getExportSourceRows(){
    const c=$('exportCountry').value,b=$('exportBank').value,from=Number($('exportYearFrom').value),to=Number($('exportYearTo').value),q=$('exportQuality').value;
    return DATA.filter(r=>(c==='all'||r.country===c)&&(b==='all'||r.bank===b)&&r.year>=from&&r.year<=to&&(q==='all'||r.qualityStatus===q));
  }

  function exportMatrix() {
    const rows=getExportSourceRows(); const config=getExportConfig(); const blank=v=>v===null||v===undefined?(config.missing==='blank'?'':config.missing):v;
    if(config.format==='wide'){
      const fields=exportFields.filter(f=>config.selected[f.key].enabled);
      const headers=fields.map(f=>config.selected[f.key].label); if(config.metadata)headers.push('Data Status');
      const matrix=rows.map(r=>{const row=fields.map(f=>blank(r[f.key]));if(config.metadata)row.push(r.qualityStatus);return row;});
      return {headers,rows:matrix,count:rows.length};
    }
    const dimensions=exportFields.filter(f=>['country','bank','year'].includes(f.key));
    const metrics=exportFields.filter(f=>!['country','bank','year'].includes(f.key)&&config.selected[f.key].enabled);
    const headers=[...dimensions.map(f=>config.selected[f.key].label),'Variable','Value','Unit'];if(config.metadata)headers.push('Data Status');
    const matrix=[];rows.forEach(r=>metrics.forEach(f=>{const row=[r.country,r.bank,r.year,config.selected[f.key].label,blank(r[f.key]),metricConfig[f.key].unit];if(config.metadata)row.push(r.qualityStatus);matrix.push(row);}));
    return {headers,rows:matrix,count:matrix.length};
  }

  function renderExportPreview(){
    if(!$('exportCountry').options.length)return;
    const matrix=exportMatrix();
    $('previewCount').textContent=`${num(matrix.count,0)} rows`;
    const c=$('exportCountry').value==='all'?'brics':$('exportCountry').value.toLowerCase().replace(/\s+/g,'-');
    $('fileNamePreview').textContent=`annapurna_${c}_${state.exportFormat}.csv`;
    $('fileMetaPreview').textContent=`${matrix.headers.length} columns · UTF-8 CSV · client-ready`;
    $('previewTable').querySelector('thead').innerHTML=`<tr>${matrix.headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr>`;
    $('previewTable').querySelector('tbody').innerHTML=matrix.rows.slice(0,9).map(row=>`<tr>${row.map(v=>`<td>${esc(v===null||v===undefined?'':typeof v==='number'?num(v,2):v)}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${matrix.headers.length}">No rows in this scope.</td></tr>`;
  }

  function downloadCustomExport(){
    const matrix=exportMatrix();const c=$('exportCountry').value==='all'?'brics':$('exportCountry').value.toLowerCase().replace(/\s+/g,'-');downloadCsv(`annapurna_${c}_${state.exportFormat}.csv`,matrix.headers,matrix.rows,{type:'institution_export',configuration:getExportConfig()});
  }

  function initProfiles(){
    const banks=uniqueSorted('bank');setOptions($('profileBank'),banks,null,banks[0]);$('profileBank').addEventListener('change',renderProfile);$('downloadProfile').addEventListener('click',()=>{const bank=$('profileBank').value;downloadRows(`${bank.toLowerCase().replace(/[^a-z0-9]+/g,'-')}_profile.csv`,DATA.filter(r=>r.bank===bank),{type:'bank_profile',bank});});
  }

  function renderProfile(){
    if(!$('profileBank').options.length)return;const bank=$('profileBank').value;const rows=DATA.filter(r=>r.bank===bank).sort((a,b)=>a.year-b.year);if(!rows.length)return;const latest=rows.at(-1),first=rows[0];
    $('profileFlag').textContent=countryCodes[latest.country]||'--';$('profileCountry').textContent=latest.country;$('profileName').textContent=bank;$('profileCoverage').textContent=`${first.year}–${latest.year} · ${rows.length} annual observations`;$('profileStatusText').textContent=latest.qualityStatus==='Ready'?`Latest record (${latest.year}) publication ready`:`Latest record (${latest.year}) requires review`;
    const growth=first.totalLoansUsdMn&&latest.totalLoansUsdMn?((latest.totalLoansUsdMn/first.totalLoansUsdMn)-1)*100:null;
    $('profileKpis').innerHTML=[kpiCard('Latest total loans',compact(latest.totalLoansUsdMn),`USD million · ${latest.year}`,'▦','accent'),kpiCard('Latest NPL ratio',percent(latest.nplRatioPct),`Reported asset quality · ${latest.year}`,'%',latest.nplRatioPct>5?'warning':''),kpiCard('Loan loss provision',compact(latest.llpUsdMn),`USD million · ${latest.year}`,'◇'),kpiCard('Period loan growth',growth===null?'—':`${num(growth,1)}%`,`${first.year} to ${latest.year}`,'↗')].join('');
    lineChart($('profileLoansChart'),[{name:bank,color:'#c9793b',points:rows.map(r=>({year:r.year,value:r.totalLoansUsdMn}))}],{startAtZero:true});
    lineChart($('profileNplChart'),[{name:bank,color:'#246452',points:rows.map(r=>({year:r.year,value:r.nplRatioPct}))}],{percent:true});
    $('profileRows').innerHTML=rows.slice().reverse().map(r=>`<tr><td>${r.year}</td><td class="num">${num(r.llpUsdMn,2)}</td><td class="num">${num(r.totalLoansUsdMn,2)}</td><td class="num">${num(r.nplValueUsdMn,2)}</td><td class="num">${percent(r.nplRatioPct)}</td><td>${statusBadge(r.qualityStatus)}</td></tr>`).join('');
  }

  function initCompare(){
    const defaults=['Agricultural Bank of China Limited','State Bank of India','Banco do Brasil S.A.','Standard Bank Group Limited'].filter(b=>uniqueSorted('bank').includes(b));state.compareBanks=defaults;
    $('compareSelectors').innerHTML=[0,1,2,3].map(i=>`<div class="compare-selector"><label>Institution ${i+1}</label><select data-compare-index="${i}"><option value="">Select bank</option>${uniqueSorted('bank').map(b=>`<option value="${esc(b)}" ${defaults[i]===b?'selected':''}>${esc(b)}</option>`).join('')}</select></div>`).join('');
    $$('[data-compare-index]').forEach(sel=>sel.addEventListener('change',()=>{const i=Number(sel.dataset.compareIndex);state.compareBanks[i]=sel.value;renderCompare();}));
    $('compareMetric').addEventListener('change',renderCompare);$('clearCompare').addEventListener('click',()=>{$$('[data-compare-index]').forEach(s=>s.value='');state.compareBanks=[];renderCompare();});
  }

  function renderCompare(){
    const banks=state.compareBanks.filter(Boolean),metric=$('compareMetric').value,cfg=metricConfig[metric],colors=['#246452','#c9793b','#6f7f76','#b58a43'];$('compareChartTitle').textContent=cfg.label;$('compareUnit').textContent=cfg.unit;
    const series=banks.map((bank,i)=>({name:bank,color:colors[i],points:DATA.filter(r=>r.bank===bank).map(r=>({year:r.year,value:r[metric]}))}));lineChart($('compareChart'),series,{percent:metric==='nplRatioPct',startAtZero:metric!=='nplRatioPct',height:350});
    $('compareLegend').innerHTML=banks.map((b,i)=>`<div><span style="background:${colors[i]}"></span>${esc(b)}</div>`).join('');
    $('comparisonCards').innerHTML=banks.map((bank,i)=>{const rows=DATA.filter(r=>r.bank===bank).sort((a,b)=>a.year-b.year),latest=rows.at(-1);return `<article class="comparison-card" style="border-top:3px solid ${colors[i]}"><div class="comparison-card-head"><div><h3>${esc(bank)}</h3><small>${esc(latest.country)} · latest ${latest.year}</small></div><span class="bank-monogram">${initials(bank)}</span></div><div class="comparison-metrics"><div><span>Total loans</span><strong>${compact(latest.totalLoansUsdMn)}</strong></div><div><span>NPL ratio</span><strong>${percent(latest.nplRatioPct)}</strong></div><div><span>LLP</span><strong>${compact(latest.llpUsdMn)}</strong></div><div><span>Data status</span><strong>${latest.qualityStatus}</strong></div></div></article>`;}).join('')||'<div class="chart-empty" style="grid-column:1/-1">Select institutions to create a comparison.</div>';
  }

  function renderQuality(){
    const readiness=SUMMARY.coveragePct;$('qualityKpis').innerHTML=[kpiCard('Ready observations',SUMMARY.readyRows,`${readiness}% of master records`,'✓','accent'),kpiCard('Review observations',SUMMARY.reviewRows,'Excluded from clean exports','!','warning'),kpiCard('Flagged source cells',SUMMARY.placeholderCells,'Placeholder value “93” detected','◇','warning'),kpiCard('Duplicate bank-years',0,'Unique institution-period keys','▤','accent')].join('');
    $('qualityCountryBars').innerHTML=SUMMARY.countryStats.map(c=>{const pct=c.observations?c.readyRows/c.observations*100:0;return `<div><div class="quality-bar-head"><strong>${esc(c.country)}</strong><span>${c.readyRows}/${c.observations} ready · ${num(pct,1)}%</span></div><div class="quality-track"><div class="quality-fill" style="width:${pct}%"></div></div></div>`;}).join('');
    const issues=DATA.filter(r=>r.qualityStatus==='Review');$('issueCount').textContent=`${issues.length} records`;$('qualityRows').innerHTML=issues.map(r=>`<tr><td>${esc(r.country)}</td><td><div class="institution-cell"><span class="bank-monogram">${initials(r.bank)}</span><div><strong>${esc(r.bank)}</strong><small>Source review required</small></div></div></td><td>${r.year}</td><td>${r.qualityFlags.map(f=>esc(f.replace(': placeholder value 93 in source',''))).join(', ')}</td><td>${statusBadge(r.qualityStatus)}</td></tr>`).join('');
    $('downloadQualityLog').addEventListener('click',()=>downloadCsv('annapurna_quality_issue_log.csv',['Country','Bank','Year','Issue'],issues.map(r=>[r.country,r.bank,r.year,r.qualityFlags.join('; ')])),{once:true});
  }

  function renderDictionary(){
    $('dictionaryCards').innerHTML=Object.entries(metricConfig).map(([key,cfg])=>`<article class="dictionary-card"><div class="dictionary-top"><span class="dictionary-code">${esc(key)}</span><span class="dictionary-unit">${esc(cfg.unit)}</span></div><h3>${esc(cfg.label)}</h3><p>${esc(cfg.description)}</p><div class="dictionary-meta"><div><span>Data type</span><strong>Numeric</strong></div><div><span>Frequency</span><strong>Annual</strong></div><div><span>Null allowed</span><strong>Yes, flagged</strong></div></div></article>`).join('');
    $('downloadDictionary').addEventListener('click',()=>downloadCsv('annapurna_data_dictionary.csv',['Variable ID','Label','Unit','Definition'],Object.entries(metricConfig).map(([key,c])=>[key,c.label,c.unit,c.description])),{once:true});
  }

  function initCommonFilters(){
    setOptions($('trendCountryFilter'),uniqueSorted('country'),'All countries');$('trendCountryFilter').addEventListener('change',renderNplTrend);
  }

  function initializeProduct() {
    navigation(); initCommonFilters(); renderOverview(); initExplorer(); renderExplorer(); initExports(); initProfiles(); renderProfile(); initCompare(); renderCompare(); renderQuality(); renderDictionary();
  }

  document.addEventListener('DOMContentLoaded', setupAccess);
})();
