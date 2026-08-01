(() => {
  'use strict';

  const config = window.CREDENCE_CONFIG || {};
  const storageKey = config.sessionStorageKey || 'credence.session.v1';

  class CredenceBackendError extends Error {
    constructor(message, status = 0, payload = null) {
      super(message);
      this.name = 'CredenceBackendError';
      this.status = status;
      this.payload = payload;
    }
  }

  const readSession = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const writeSession = (session) => {
    if (!session) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, JSON.stringify(session));
  };

  const isConfigured = () => (
    config.mode === 'supabase' &&
    /^https:\/\/.+\.supabase\.co$/i.test(config.supabaseUrl || '') &&
    config.supabasePublishableKey &&
    !String(config.supabasePublishableKey).includes('YOUR_')
  );

  const baseHeaders = () => ({
    apikey: config.supabasePublishableKey,
    'Content-Type': 'application/json'
  });

  async function parseResponse(response) {
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { return text; }
  }

  async function rawRequest(path, options = {}) {
    const response = await fetch(`${config.supabaseUrl}${path}`, options);
    const payload = await parseResponse(response);
    if (!response.ok) {
      const message = payload?.msg || payload?.message || payload?.error_description || payload?.error || `Request failed (${response.status})`;
      throw new CredenceBackendError(message, response.status, payload);
    }
    return { payload, response };
  }

  async function refreshSession() {
    const current = readSession();
    if (!current?.refresh_token) return null;
    try {
      const { payload } = await rawRequest('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: baseHeaders(),
        body: JSON.stringify({ refresh_token: current.refresh_token })
      });
      const session = normalizeAuthPayload(payload);
      writeSession(session);
      return session;
    } catch (error) {
      writeSession(null);
      throw error;
    }
  }

  function normalizeAuthPayload(payload) {
    const expiresAt = Math.floor(Date.now() / 1000) + Number(payload.expires_in || 3600);
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      token_type: payload.token_type || 'bearer',
      expires_at: expiresAt,
      user: payload.user || null
    };
  }

  async function getValidSession() {
    const session = readSession();
    if (!session?.access_token) return null;
    const now = Math.floor(Date.now() / 1000);
    if (!session.expires_at || session.expires_at - now < 90) return refreshSession();
    return session;
  }

  async function authenticatedHeaders(extra = {}) {
    const session = await getValidSession();
    if (!session) throw new CredenceBackendError('Your session has expired. Please sign in again.', 401);
    return { ...baseHeaders(), Authorization: `Bearer ${session.access_token}`, ...extra };
  }

  async function rest(path, options = {}) {
    const headers = options.authenticated === false
      ? { ...baseHeaders(), ...(options.headers || {}) }
      : await authenticatedHeaders(options.headers || {});
    return rawRequest(`/rest/v1/${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  }

  async function signIn(email, password) {
    if (!isConfigured()) throw new CredenceBackendError('Supabase is not configured. Use demo mode or complete the setup guide.');
    const { payload } = await rawRequest('/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify({ email, password })
    });
    const session = normalizeAuthPayload(payload);
    writeSession(session);
    return session;
  }

  async function signOut() {
    const session = readSession();
    if (session?.access_token && isConfigured()) {
      try {
        await rawRequest('/auth/v1/logout', {
          method: 'POST',
          headers: { ...baseHeaders(), Authorization: `Bearer ${session.access_token}` }
        });
      } catch {
        // Local session is cleared even if the network logout fails.
      }
    }
    writeSession(null);
  }

  async function requestPasswordReset(email) {
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    await rawRequest('/auth/v1/recover', {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify({ email, redirect_to: redirectTo })
    });
  }

  function encode(value) {
    return encodeURIComponent(String(value));
  }

  async function getWorkspace() {
    const session = await getValidSession();
    if (!session?.user?.id) throw new CredenceBackendError('No active user session.', 401);

    const membershipQuery = [
      'organization_members?',
      'select=organization_id,role,organizations(id,name,slug)',
      `&user_id=eq.${encode(session.user.id)}`,
      '&status=eq.active',
      '&limit=1'
    ].join('');
    const { payload: memberships } = await rest(membershipQuery);
    const membership = memberships?.[0];
    if (!membership?.organizations) {
      throw new CredenceBackendError('Your account is not assigned to an active institution. Contact the workspace administrator.', 403);
    }

    const accessQuery = [
      'dataset_access?',
      'select=dataset_id,access_level,datasets(id,name,slug,description,coverage_start_year,coverage_end_year)',
      `&organization_id=eq.${encode(membership.organization_id)}`,
      '&is_active=eq.true'
    ].join('');
    const { payload: accessRows } = await rest(accessQuery);
    const datasetAccess = (accessRows || []).find(row => row.datasets?.slug === config.datasetSlug) || accessRows?.[0];
    if (!datasetAccess?.datasets) {
      throw new CredenceBackendError('This institution does not have access to an active dataset.', 403);
    }

    const dataset = datasetAccess.datasets;
    const periodQuery = [
      'firm_periods?',
      'select=id,fiscal_year,quality_status,quality_flags,',
      'firms(id,name,country,country_code),',
      'observations(value,variables(code,label,unit))',
      `&dataset_id=eq.${encode(dataset.id)}`,
      '&order=fiscal_year.asc',
      '&limit=1000'
    ].join('');
    const { payload: periods } = await rest(periodQuery);

    const rows = (periods || []).map(period => {
      const row = {
        id: period.id,
        firmId: period.firms?.id,
        country: period.firms?.country || '',
        countryCode: period.firms?.country_code || '',
        bank: period.firms?.name || 'Unknown institution',
        year: period.fiscal_year,
        llpUsdMn: null,
        totalLoansUsdMn: null,
        nplValueUsdMn: null,
        nplRatioPct: null,
        qualityStatus: period.quality_status === 'review' ? 'Review' : 'Ready',
        qualityFlags: Array.isArray(period.quality_flags) ? period.quality_flags : []
      };
      (period.observations || []).forEach(observation => {
        const code = observation.variables?.code;
        if (code && Object.prototype.hasOwnProperty.call(row, code)) {
          row[code] = observation.value === null ? null : Number(observation.value);
        }
      });
      return row;
    });

    const templateQuery = [
      'export_templates?',
      'select=id,name,format,configuration,is_default,updated_at',
      `&organization_id=eq.${encode(membership.organization_id)}`,
      '&order=is_default.desc,updated_at.desc'
    ].join('');
    const { payload: templates } = await rest(templateQuery);

    return {
      user: session.user,
      organization: membership.organizations,
      role: membership.role,
      dataset,
      accessLevel: datasetAccess.access_level,
      rows,
      templates: templates || []
    };
  }


  async function rpc(name, body = {}) {
    const { payload } = await rest(`rpc/${encode(name)}`, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body
    });
    return payload;
  }

  async function uploadImportFile(path, file) {
    const session = await getValidSession();
    if (!session?.access_token) throw new CredenceBackendError('Your session has expired. Please sign in again.', 401);
    const safePath = String(path).split('/').map(encodeURIComponent).join('/');
    const { payload } = await rawRequest(`/storage/v1/object/data-imports/${safePath}`, {
      method: 'POST',
      headers: {
        apikey: config.supabasePublishableKey,
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': file.type || 'application/octet-stream',
        'x-upsert': 'false'
      },
      body: file
    });
    return payload;
  }

  async function createImportBatch({ datasetId, filename, storagePath, fileSize, mimeType, sheetName, mapping }) {
    return rpc('create_import_batch', {
      p_dataset_id: datasetId,
      p_source_filename: filename,
      p_storage_path: storagePath,
      p_file_size: fileSize || 0,
      p_mime_type: mimeType || null,
      p_sheet_name: sheetName || null,
      p_mapping: mapping || {}
    });
  }

  async function stageImportRows(batchId, rows) {
    return rpc('stage_import_rows', { p_batch_id: batchId, p_rows: rows });
  }

  async function validateImportBatch(batchId) {
    return rpc('validate_import_batch', { p_batch_id: batchId });
  }

  async function excludeImportErrors(batchId) {
    return rpc('exclude_import_errors', { p_batch_id: batchId });
  }

  async function publishImportBatch(batchId) {
    return rpc('publish_import_batch', { p_batch_id: batchId });
  }

  async function listImportBatches(organizationId, datasetId) {
    const query = [
      'import_batches?',
      'select=id,source_filename,sheet_name,status,row_count,valid_count,warning_count,error_count,excluded_count,validation_summary,created_at,validated_at,published_at,created_by',
      `&organization_id=eq.${encode(organizationId)}`,
      `&dataset_id=eq.${encode(datasetId)}`,
      '&order=created_at.desc',
      '&limit=30'
    ].join('');
    const { payload } = await rest(query);
    return payload || [];
  }

  async function getImportRows(batchId, limit = 1000) {
    const query = [
      'import_rows?',
      'select=id,row_number,normalized_data,validation_status,issues,is_excluded',
      `&batch_id=eq.${encode(batchId)}`,
      '&order=row_number.asc',
      `&limit=${Math.max(1, Math.min(5000, Number(limit) || 1000))}`
    ].join('');
    const { payload } = await rest(query);
    return payload || [];
  }

  async function saveExportTemplate({ organizationId, name, format, configuration, isDefault = false }) {
    const { payload } = await rest('export_templates', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        organization_id: organizationId,
        name,
        format,
        configuration,
        is_default: isDefault
      }
    });
    return payload?.[0] || null;
  }

  async function recordExport({ organizationId, datasetId, filename, rowCount, filters, templateId = null }) {
    const session = await getValidSession();
    if (!session?.user?.id) return null;
    const { payload } = await rest('export_history', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        organization_id: organizationId,
        dataset_id: datasetId,
        user_id: session.user.id,
        template_id: templateId,
        filename,
        row_count: rowCount,
        filters
      }
    });
    return payload?.[0] || null;
  }

  window.CredenceBackend = {
    isConfigured,
    readSession,
    getValidSession,
    signIn,
    signOut,
    requestPasswordReset,
    getWorkspace,
    uploadImportFile,
    createImportBatch,
    stageImportRows,
    validateImportBatch,
    excludeImportErrors,
    publishImportBatch,
    listImportBatches,
    getImportRows,
    saveExportTemplate,
    recordExport,
    Error: CredenceBackendError
  };
})();
