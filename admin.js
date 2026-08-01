(() => {
  'use strict';

  const BACKEND = window.CredenceBackend;
  const $ = id => document.getElementById(id);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const fields = [
    { key: 'firm_name', label: 'Institution name', description: 'Canonical legal or reporting name', required: true, patterns: ['bank name','bank','institution name','institution','firm name','company name','company'] },
    { key: 'country', label: 'Country', description: 'Full country name', required: true, patterns: ['country','nation','market'] },
    { key: 'country_code', label: 'Country code', description: 'Two-letter ISO code; may be derived', required: false, patterns: ['country code','iso code','iso2','country_code'] },
    { key: 'fiscal_year', label: 'Fiscal year', description: 'Four-digit reporting year', required: true, patterns: ['fiscal year','reporting year','financial year','year','fy'] },
    { key: 'llpUsdMn', label: 'Loan Loss Provision', description: 'USD million', required: false, patterns: ['loan loss provision','llp usd mn','llp','impairment provision','credit impairment'] },
    { key: 'totalLoansUsdMn', label: 'Total Loans', description: 'USD million', required: false, patterns: ['total loans usd mn','total loans','gross loans','loans and advances','loan book'] },
    { key: 'nplValueUsdMn', label: 'NPL Value', description: 'USD million', required: false, patterns: ['npl value usd mn','npl value','non performing loans value','non-performing loans','npl amount'] },
    { key: 'nplRatioPct', label: 'NPL Ratio', description: 'Percent', required: false, patterns: ['npl ratio pct','npl ratio','non performing loan ratio','non-performing loan ratio','gross npl ratio'] }
  ];

  const metricKeys = fields.slice(4).map(field => field.key);
  const countryCodeMap = {
    argentina: 'AR', australia: 'AU', bangladesh: 'BD', brazil: 'BR', canada: 'CA', chile: 'CL', china: 'CN',
    egypt: 'EG', india: 'IN', indonesia: 'ID', japan: 'JP', kenya: 'KE', malaysia: 'MY', mexico: 'MX', nepal: 'NP',
    nigeria: 'NG', pakistan: 'PK', philippines: 'PH', russia: 'RU', 'saudi arabia': 'SA', singapore: 'SG',
    'south africa': 'ZA', 'sri lanka': 'LK', thailand: 'TH', turkey: 'TR', 'united arab emirates': 'AE',
    'united kingdom': 'GB', 'united states': 'US', usa: 'US', vietnam: 'VN'
  };

  const state = {
    workspace: null,
    initialized: false,
    file: null,
    workbook: null,
    sheetNames: [],
    sheetName: null,
    headers: [],
    rawRows: [],
    mapping: {},
    normalizedRows: [],
    localSummary: null,
    batch: null,
    serverRows: []
  };

  function esc(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#039;','"':'&quot;' }[char]));
  }

  function safeName(name) {
    return String(name || 'source-file').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'source-file';
  }

  function normalizeHeader(value) {
    return String(value ?? '').trim().toLowerCase().replace(/[_./()-]+/g, ' ').replace(/\s+/g, ' ');
  }

  function uniqueHeaders(values) {
    const used = new Map();
    return values.map((value, index) => {
      const base = String(value ?? '').trim() || `Column ${index + 1}`;
      const count = (used.get(base) || 0) + 1;
      used.set(base, count);
      return count === 1 ? base : `${base} (${count})`;
    });
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
        else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') { row.push(field); field = ''; }
      else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
      else field += char;
    }
    if (field.length || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
    return rows;
  }

  function matrixToRecords(matrix) {
    const headerIndex = matrix.findIndex(row => Array.isArray(row) && row.filter(value => String(value ?? '').trim()).length >= 2);
    if (headerIndex < 0) throw new Error('No usable header row was found in this file.');
    const headers = uniqueHeaders(matrix[headerIndex]);
    const records = matrix.slice(headerIndex + 1)
      .filter(row => Array.isArray(row) && row.some(value => String(value ?? '').trim() !== ''))
      .map(row => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? null])));
    return { headers, records, headerIndex: headerIndex + 1 };
  }

  function autoMap(headers) {
    const normalized = headers.map(header => ({ header, normalized: normalizeHeader(header) }));
    const used = new Set();
    const mapping = {};
    fields.forEach(field => {
      let match = normalized.find(item => !used.has(item.header) && field.patterns.some(pattern => item.normalized === pattern));
      if (!match) match = normalized.find(item => !used.has(item.header) && field.patterns.some(pattern => item.normalized.includes(pattern) || pattern.includes(item.normalized)));
      mapping[field.key] = match?.header || '';
      if (match) used.add(match.header);
    });
    return mapping;
  }

  function setStep(step) {
    $$('[data-import-step]').forEach(item => {
      const current = Number(item.dataset.importStep);
      item.classList.toggle('active', current === step);
      item.classList.toggle('complete', current < step);
    });
  }

  function showPanel(id, visible = true) {
    $(id)?.classList.toggle('hidden', !visible);
  }

  function toast(title, message) {
    window.CredenceApp?.showToast?.(title, message);
  }

  async function parseSelectedFile(file) {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) throw new Error('The selected file is larger than the 6 MB pilot limit.');
    const extension = file.name.split('.').pop().toLowerCase();
    state.file = file;
    state.workbook = null;
    state.sheetNames = [];

    if (extension === 'csv') {
      const matrix = parseCsv(await file.text());
      state.workbook = { CSV: matrix };
      state.sheetNames = ['CSV'];
    } else if (['xlsx','xls'].includes(extension)) {
      if (!window.XLSX) throw new Error('The Excel reader could not load. Check your internet connection and reload the page.');
      const workbook = window.XLSX.read(await file.arrayBuffer(), { type: 'array', raw: true, cellDates: false });
      state.workbook = workbook;
      state.sheetNames = workbook.SheetNames.slice();
    } else {
      throw new Error('Use a CSV, XLSX, or XLS file.');
    }

    $('importFileName').textContent = `${file.name} · ${(file.size / 1024).toFixed(file.size > 1024 * 1024 ? 0 : 1)} KB`;
    $('importSheet').innerHTML = state.sheetNames.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
    showPanel('importSheetLabel', state.sheetNames.length > 1);
    showPanel('importFileOptions', true);
    await selectSheet(state.sheetNames[0]);
  }

  async function selectSheet(name) {
    state.sheetName = name;
    let matrix;
    if (state.workbook?.CSV) matrix = state.workbook.CSV;
    else {
      const sheet = state.workbook?.Sheets?.[name];
      if (!sheet) throw new Error('The selected worksheet could not be read.');
      matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true, blankrows: false });
    }
    const parsed = matrixToRecords(matrix);
    state.headers = parsed.headers;
    state.rawRows = parsed.records;
    state.mapping = autoMap(state.headers);
    state.normalizedRows = [];
    state.localSummary = null;
    state.batch = null;
    $('importSourceSummary').innerHTML = `<span><strong>${state.rawRows.length.toLocaleString()}</strong><small>data rows</small></span><span><strong>${state.headers.length}</strong><small>source columns</small></span><span><strong>${esc(name)}</strong><small>worksheet</small></span>`;
    renderMapping();
    showPanel('importMappingPanel', true);
    showPanel('importValidationPanel', false);
    showPanel('importPublishPanel', false);
    setStep(2);
  }

  function renderMapping() {
    const options = `<option value="">Not mapped</option>${state.headers.map(header => `<option value="${esc(header)}">${esc(header)}</option>`).join('')}`;
    $('importMappingGrid').innerHTML = fields.map(field => `
      <div class="mapping-row ${field.required ? 'required' : ''}">
        <div class="mapping-target"><span>${field.required ? 'Required' : 'Optional'}</span><strong>${esc(field.label)}</strong><small>${esc(field.description)}</small></div>
        <span class="mapping-arrow">→</span>
        <label><select data-map-field="${field.key}">${options}</select></label>
      </div>`).join('');
    $$('[data-map-field]').forEach(select => {
      select.value = state.mapping[select.dataset.mapField] || '';
      select.addEventListener('change', () => {
        state.mapping[select.dataset.mapField] = select.value;
        updateMappingStatus();
      });
    });
    updateMappingStatus();
  }

  function updateMappingStatus() {
    const missing = fields.filter(field => field.required && !state.mapping[field.key]);
    const metricCount = metricKeys.filter(key => state.mapping[key]).length;
    const valid = missing.length === 0 && metricCount > 0;
    $('mappingStatus').textContent = valid
      ? `${metricCount} financial variables mapped · ready to validate`
      : missing.length ? `Missing: ${missing.map(field => field.label).join(', ')}` : 'Map at least one financial variable';
    $('validateImportLocal').disabled = !valid;
  }

  function sentinelSet() {
    return new Set($('importSentinels').value.split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
  }

  function parseNumeric(value, sentinels) {
    if (value === null || value === undefined || String(value).trim() === '') return { value: null, blank: true };
    const source = String(value).trim();
    if (sentinels.has(source.toLowerCase())) return { value: null, sentinel: true };
    let cleaned = source.replace(/[$€£¥₹₨,\s]/g, '').replace(/%$/, '');
    let negative = false;
    if (/^\(.+\)$/.test(cleaned)) { negative = true; cleaned = cleaned.slice(1, -1); }
    const number = Number(cleaned);
    if (!Number.isFinite(number)) return { value: null, error: `Not numeric: ${source}` };
    return { value: negative ? -number : number };
  }

  function deriveCountryCode(country, mappedCode) {
    const supplied = String(mappedCode ?? '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(supplied)) return supplied;
    return countryCodeMap[String(country ?? '').trim().toLowerCase()] || '';
  }

  function normalizeRows() {
    const sentinels = sentinelSet();
    const rows = state.rawRows.map((raw, index) => {
      const issues = [];
      const warnings = [];
      const qualityFlags = [];
      const firmName = String(raw[state.mapping.firm_name] ?? '').trim();
      const country = String(raw[state.mapping.country] ?? '').trim();
      const yearText = String(raw[state.mapping.fiscal_year] ?? '').trim();
      const fiscalYear = /^\d{4}$/.test(yearText) ? Number(yearText) : null;
      const countryCode = deriveCountryCode(country, state.mapping.country_code ? raw[state.mapping.country_code] : '');
      if (!firmName) issues.push('Institution name is required');
      if (!country) issues.push('Country is required');
      if (!countryCode) issues.push('Country code is missing or cannot be derived');
      if (!fiscalYear || fiscalYear < 1900 || fiscalYear > 2200) issues.push('Fiscal year must be a valid four-digit year');

      const values = {};
      let nonNullMetrics = 0;
      metricKeys.forEach(key => {
        if (!state.mapping[key]) return;
        const parsed = parseNumeric(raw[state.mapping[key]], sentinels);
        values[key] = parsed.value;
        if (parsed.error) issues.push(`${fields.find(field => field.key === key).label}: ${parsed.error}`);
        if (parsed.sentinel) {
          const message = `${key}: source placeholder ${String(raw[state.mapping[key]]).trim()} withheld`;
          warnings.push(message);
          qualityFlags.push(message);
        }
        if (parsed.value !== null) nonNullMetrics += 1;
      });
      if (!nonNullMetrics) issues.push('At least one mapped financial variable must contain a numeric value');

      return {
        row_number: index + 2,
        raw_data: raw,
        normalized_data: {
          firm_name: firmName,
          country,
          country_code: countryCode,
          fiscal_year: fiscalYear,
          entity_type: 'bank',
          values,
          quality_flags: qualityFlags
        },
        issues,
        warnings,
        status: issues.length ? 'error' : warnings.length ? 'warning' : 'valid'
      };
    });

    const keyCounts = new Map();
    rows.forEach(row => {
      const n = row.normalized_data;
      const key = `${n.firm_name.toLowerCase()}|${n.country_code}|${n.fiscal_year}`;
      keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
    });
    rows.forEach(row => {
      const n = row.normalized_data;
      const key = `${n.firm_name.toLowerCase()}|${n.country_code}|${n.fiscal_year}`;
      if (n.firm_name && n.fiscal_year && keyCounts.get(key) > 1) {
        row.issues.push('Duplicate institution-year record exists in this file');
        row.status = 'error';
      }
    });

    state.normalizedRows = rows;
    state.localSummary = {
      rows: rows.length,
      valid: rows.filter(row => row.status === 'valid').length,
      warnings: rows.filter(row => row.status === 'warning').length,
      errors: rows.filter(row => row.status === 'error').length
    };
  }

  function statusPill(status) {
    return `<span class="import-row-status ${status}">${esc(status)}</span>`;
  }

  function renderLocalValidation() {
    const summary = state.localSummary;
    $('importValidationBadge').textContent = `${summary.rows.toLocaleString()} rows`;
    $('importValidationKpis').innerHTML = [
      ['Total rows', summary.rows, 'neutral'],
      ['Ready', summary.valid, 'valid'],
      ['Warnings', summary.warnings, 'warning'],
      ['Errors', summary.errors, 'error']
    ].map(([label,value,tone]) => `<div class="validation-kpi ${tone}"><span>${label}</span><strong>${Number(value).toLocaleString()}</strong></div>`).join('');

    $('importPreviewHead').innerHTML = '<tr><th>Row</th><th>Institution</th><th>Country</th><th>Year</th><th>Status</th><th>Issue preview</th></tr>';
    $('importPreviewRows').innerHTML = state.normalizedRows.slice(0, 12).map(row => {
      const n = row.normalized_data;
      const messages = [...row.issues, ...row.warnings];
      return `<tr><td>${row.row_number}</td><td><strong>${esc(n.firm_name || '—')}</strong></td><td>${esc(n.country || '—')} ${n.country_code ? `<small>${esc(n.country_code)}</small>` : ''}</td><td>${n.fiscal_year || '—'}</td><td>${statusPill(row.status)}</td><td class="import-issue-cell">${esc(messages[0] || 'No issues')}${messages.length > 1 ? `<small>+${messages.length - 1} more</small>` : ''}</td></tr>`;
    }).join('');
    $('importValidationNote').innerHTML = summary.errors
      ? `<span>!</span><div><strong>${summary.errors} rows contain errors</strong><small>You may still stage the file, then exclude server-confirmed error rows before publication.</small></div>`
      : `<span>✓</span><div><strong>Ready for secure staging</strong><small>Supabase will repeat validation before publication.</small></div>`;
    showPanel('importValidationPanel', true);
    showPanel('importPublishPanel', false);
    setStep(3);
  }

  async function stageImport() {
    if (!state.file || !state.normalizedRows.length || !state.workspace) return;
    const button = $('stageImport');
    button.disabled = true;
    button.innerHTML = 'Uploading…';
    try {
      const batchToken = crypto.randomUUID();
      const storagePath = `${state.workspace.organization.id}/${state.workspace.dataset.id}/${batchToken}/${safeName(state.file.name)}`;
      let batch = await BACKEND.createImportBatch({
        datasetId: state.workspace.dataset.id,
        filename: state.file.name,
        storagePath,
        fileSize: state.file.size,
        mimeType: state.file.type || 'application/octet-stream',
        sheetName: state.sheetName,
        mapping: state.mapping
      });
      if (Array.isArray(batch)) batch = batch[0];
      if (!batch?.id) throw new Error('Supabase did not return an import batch ID. Confirm that migration 002 was run.');
      state.batch = batch;
      await BACKEND.uploadImportFile(storagePath, state.file);

      const payload = state.normalizedRows.map(row => ({
        row_number: row.row_number,
        raw_data: row.raw_data,
        normalized_data: row.normalized_data
      }));
      for (let start = 0; start < payload.length; start += 150) {
        button.innerHTML = `Staging ${Math.min(start + 150, payload.length).toLocaleString()} / ${payload.length.toLocaleString()}…`;
        await BACKEND.stageImportRows(batch.id, payload.slice(start, start + 150));
      }
      const summary = await BACKEND.validateImportBatch(batch.id);
      state.batch = { ...batch, status: 'validated', ...{
        row_count: Number(summary.rows || 0), valid_count: Number(summary.valid || 0), warning_count: Number(summary.warnings || 0), error_count: Number(summary.errors || 0), excluded_count: Number(summary.excluded || 0)
      }};
      state.serverRows = await BACKEND.getImportRows(batch.id, 1500);
      renderServerValidation();
      await loadHistory();
      toast('Import staged securely', `${summary.rows} rows were validated by Supabase.`);
    } catch (error) {
      toast('Import could not be staged', error.message || 'Check the migration and try again.');
      console.error(error);
    } finally {
      button.disabled = false;
      button.innerHTML = 'Upload to staging <span>⇧</span>';
    }
  }

  function renderServerValidation() {
    const batch = state.batch;
    if (!batch) return;
    const counts = [
      ['Staged rows', batch.row_count || 0],
      ['Ready', batch.valid_count || 0],
      ['Warnings', batch.warning_count || 0],
      ['Errors', batch.error_count || 0],
      ['Excluded', batch.excluded_count || 0]
    ];
    $('importBatchSummary').innerHTML = counts.map(([label,value]) => `<div><span>${label}</span><strong>${Number(value).toLocaleString()}</strong></div>`).join('');
    $('importBatchStatus').textContent = batch.status || 'validated';
    $('importBatchStatus').className = `status-pill ${batch.status || 'validated'}`;
    const errorRows = state.serverRows.filter(row => row.validation_status === 'error');
    showPanel('importServerIssues', errorRows.length > 0);
    $('importServerIssues').innerHTML = errorRows.length ? `<strong>${errorRows.length} server-confirmed error rows</strong><div>${errorRows.slice(0, 8).map(row => `<p><span>Row ${row.row_number}</span>${esc((row.issues || []).join('; '))}</p>`).join('')}</div>${errorRows.length > 8 ? `<small>Only the first 8 errors are displayed.</small>` : ''}` : '';
    $('excludeImportErrors').classList.toggle('hidden', !errorRows.length);
    $('publishImport').disabled = errorRows.length > 0 || batch.status === 'published';
    showPanel('importPublishPanel', true);
    setStep(4);
  }

  async function excludeErrors() {
    if (!state.batch?.id) return;
    const button = $('excludeImportErrors');
    button.disabled = true;
    try {
      const summary = await BACKEND.excludeImportErrors(state.batch.id);
      state.batch = { ...state.batch,
        row_count: Number(summary.rows || 0), valid_count: Number(summary.valid || 0), warning_count: Number(summary.warnings || 0), error_count: Number(summary.errors || 0), excluded_count: Number(summary.excluded || 0)
      };
      state.serverRows = await BACKEND.getImportRows(state.batch.id, 1500);
      renderServerValidation();
      await loadHistory();
      toast('Error rows excluded', `${summary.excluded} rows will remain in staging and will not be published.`);
    } catch (error) {
      toast('Could not exclude rows', error.message || 'Try again.');
    } finally {
      button.disabled = false;
    }
  }

  async function publishImport() {
    if (!state.batch?.id) return;
    const cleanRows = Number(state.batch.valid_count || 0) + Number(state.batch.warning_count || 0);
    if (!window.confirm(`Publish ${cleanRows.toLocaleString()} approved rows to ${state.workspace.dataset.name}? Existing matching values will be updated.`)) return;
    const button = $('publishImport');
    button.disabled = true;
    button.innerHTML = 'Publishing…';
    try {
      const result = await BACKEND.publishImportBatch(state.batch.id);
      state.batch.status = 'published';
      $('importBatchStatus').textContent = 'published';
      $('importBatchStatus').className = 'status-pill published';
      button.innerHTML = 'Published ✓';
      toast('Dataset published', `${result.rows_published} institution-year rows are now live.`);
      await loadHistory();
      await window.CredenceApp?.reloadWorkspace?.();
    } catch (error) {
      button.disabled = false;
      button.innerHTML = 'Publish to dataset <span>✓</span>';
      toast('Publication failed', error.message || 'Review the validation results and try again.');
      console.error(error);
    }
  }

  function historyStatus(status) {
    const label = String(status || 'draft');
    return `<span class="history-status ${esc(label)}">${esc(label)}</span>`;
  }

  async function loadHistory() {
    if (!state.workspace || !BACKEND?.listImportBatches) return;
    const container = $('importHistory');
    container.innerHTML = '<div class="history-loading">Loading imports…</div>';
    try {
      const batches = await BACKEND.listImportBatches(state.workspace.organization.id, state.workspace.dataset.id);
      container.innerHTML = batches.length ? batches.map(batch => `
        <button class="history-item" data-history-batch="${batch.id}">
          <div class="history-file"><span>⇧</span><div><strong>${esc(batch.source_filename)}</strong><small>${new Date(batch.created_at).toLocaleString()}${batch.sheet_name ? ` · ${esc(batch.sheet_name)}` : ''}</small></div></div>
          <div class="history-meta"><span>${Number(batch.row_count || 0).toLocaleString()} rows</span>${historyStatus(batch.status)}</div>
        </button>`).join('') : '<div class="chart-empty">No spreadsheet imports yet.</div>';
      $$('[data-history-batch]', container).forEach(item => item.addEventListener('click', async () => {
        const batch = batches.find(entry => entry.id === item.dataset.historyBatch);
        if (!batch || !['validated','published'].includes(batch.status)) return;
        state.batch = batch;
        state.serverRows = await BACKEND.getImportRows(batch.id, 1500);
        renderServerValidation();
        $('importPublishPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    } catch (error) {
      container.innerHTML = `<div class="chart-empty">${esc(error.message || 'Import history is unavailable.')}</div>`;
    }
  }

  function resetWorkflow() {
    state.file = null;
    state.workbook = null;
    state.sheetNames = [];
    state.sheetName = null;
    state.headers = [];
    state.rawRows = [];
    state.mapping = {};
    state.normalizedRows = [];
    state.localSummary = null;
    state.batch = null;
    state.serverRows = [];
    $('importFile').value = '';
    $('importFileName').textContent = 'No file selected';
    showPanel('importFileOptions', false);
    showPanel('importMappingPanel', false);
    showPanel('importValidationPanel', false);
    showPanel('importPublishPanel', false);
    setStep(1);
  }

  function bindEvents() {
    $('importFile').addEventListener('change', async event => {
      try { await parseSelectedFile(event.target.files[0]); }
      catch (error) { resetWorkflow(); toast('File could not be opened', error.message); }
    });
    $('importSheet').addEventListener('change', async event => {
      try { await selectSheet(event.target.value); }
      catch (error) { toast('Worksheet could not be opened', error.message); }
    });
    $('resetMapping').addEventListener('click', () => { state.mapping = autoMap(state.headers); renderMapping(); });
    $('validateImportLocal').addEventListener('click', () => { normalizeRows(); renderLocalValidation(); });
    $('stageImport').addEventListener('click', stageImport);
    $('excludeImportErrors').addEventListener('click', excludeErrors);
    $('publishImport').addEventListener('click', publishImport);
    $('refreshImports').addEventListener('click', loadHistory);
    const dropzone = $('importDropzone');
    ['dragenter','dragover'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.add('dragging'); }));
    ['dragleave','drop'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.remove('dragging'); }));
    dropzone.addEventListener('drop', async event => {
      const file = event.dataTransfer.files[0];
      if (!file) return;
      try { await parseSelectedFile(file); }
      catch (error) { resetWorkflow(); toast('File could not be opened', error.message); }
    });
  }

  async function initialize(workspace, mode) {
    state.workspace = workspace;
    const allowed = mode === 'supabase' && ['owner','admin'].includes(String(workspace?.role || '').toLowerCase());
    $('importsNav')?.classList.toggle('hidden', !allowed);
    if (!allowed) return;
    if (!state.initialized) {
      state.initialized = true;
      bindEvents();
      resetWorkflow();
    }
    await loadHistory();
  }

  function render() {
    if (state.workspace && state.initialized) loadHistory();
  }

  document.addEventListener('credence:workspace-ready', event => initialize(event.detail.workspace, event.detail.mode));
  window.CredenceAdmin = { render };
})();
