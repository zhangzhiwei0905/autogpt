(function eduMailUtilsModule(root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
    return;
  }

  root.EduMailUtils = factory();
})(typeof self !== 'undefined' ? self : globalThis, function createEduMailUtils() {
  const DEFAULT_EDU_MAIL_BASE_URL = 'https://inbox.beastxa.com';
  const DEFAULT_MAIL_PAGE_SIZE = 20;

  function firstNonEmptyString(values) {
    for (const value of values) {
      if (value === undefined || value === null) continue;
      if (typeof value === 'object') continue;
      const normalized = String(value).trim();
      if (normalized) return normalized;
    }
    return '';
  }

  function normalizeEduMailBaseUrl(rawValue = '') {
    const value = String(rawValue || '').trim() || DEFAULT_EDU_MAIL_BASE_URL;
    const candidate = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(value) ? value : `https://${value}`;
    try {
      const parsed = new URL(candidate);
      parsed.hash = '';
      parsed.search = '';
      if (parsed.hostname.toLowerCase() === 'inbox.beastxa.com') {
        parsed.protocol = 'https:';
      }
      const publicApiIndex = parsed.pathname.indexOf('/public-api/');
      if (publicApiIndex >= 0) {
        parsed.pathname = parsed.pathname.slice(0, publicApiIndex);
      }
      const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
      return `${parsed.origin}${pathname}`;
    } catch {
      return DEFAULT_EDU_MAIL_BASE_URL;
    }
  }

  function normalizeEduMailAddress(value = '') {
    if (value && typeof value === 'object') return '';
    return String(value || '').trim().toLowerCase();
  }

  function isEduMailEmailAddress(value = '') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
  }

  function findEduMailAddressInValue(value, depth = 0) {
    if (value === undefined || value === null || depth > 5) return '';
    if (typeof value === 'string') {
      const normalized = normalizeEduMailAddress(value);
      return isEduMailEmailAddress(normalized) ? normalized : '';
    }
    if (typeof value !== 'object') return '';

    const priorityKeys = [
      'email',
      'address',
      'alias',
      'mailbox',
      'emailAddress',
      'aliasEmail',
      'fullAddress',
      'recipient',
      'to',
      'value',
    ];
    for (const key of priorityKeys) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const found = findEduMailAddressInValue(value[key], depth + 1);
        if (found) return found;
      }
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findEduMailAddressInValue(item, depth + 1);
        if (found) return found;
      }
      return '';
    }
    for (const item of Object.values(value)) {
      const found = findEduMailAddressInValue(item, depth + 1);
      if (found) return found;
    }
    return '';
  }

  function normalizeEduMailDomain(rawValue = '') {
    let value = String(rawValue || '').trim().toLowerCase();
    if (!value) return '';
    value = value.replace(/^@+/, '');
    value = value.replace(/^https?:\/\//, '');
    value = value.replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) return '';
    return value;
  }

  function normalizeEduMailApiToken(rawValue = '') {
    let value = String(rawValue || '').trim();
    if (!value) return '';
    const bearerMatch = value.match(/authorization\s*:\s*bearer\s+([^\s"']+)/i)
      || value.match(/\bbearer\s+([^\s"']+)/i);
    if (bearerMatch?.[1]) {
      return bearerMatch[1].trim();
    }
    value = value.replace(/^authorization\s*:\s*/i, '').trim();
    value = value.replace(/^bearer\s+/i, '').trim();
    return value.replace(/^["']+|["']+$/g, '').trim();
  }

  function buildEduMailHeaders(config = {}, options = {}) {
    const headers = {};
    const apiToken = normalizeEduMailApiToken(firstNonEmptyString([
      config.apiToken,
      config.eduMailApiToken,
      options.apiToken,
    ]));
    if (apiToken) {
      headers.Authorization = `Bearer ${apiToken}`;
    }
    if (options.json) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.acceptJson !== false) {
      headers.Accept = 'application/json';
    }
    return headers;
  }

  function joinEduMailUrl(baseUrl, path) {
    const normalizedBase = normalizeEduMailBaseUrl(baseUrl);
    const normalizedPath = String(path || '').trim();
    if (!normalizedBase || !normalizedPath) return normalizedBase || '';
    return `${normalizedBase}${normalizedPath.startsWith('/') ? '' : '/'}${normalizedPath}`;
  }

  function getEduMailMessageRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];

    const candidates = [
      payload.messages,
      payload.data,
      payload.items,
      payload.list,
      payload.rows,
      payload.records,
      payload.results,
      payload?.data?.messages,
      payload?.data?.items,
      payload?.data?.list,
      payload?.data?.rows,
      payload?.data?.records,
    ];

    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate;
      }
    }

    return [];
  }

  function getEduMailAddressFromResponse(payload = {}) {
    return findEduMailAddressInValue(payload);
  }

  function stripHtmlTags(value = '') {
    return String(value || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseEduMailTime(value) {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value === 'number' && Number.isFinite(value)) {
      const timestamp = value > 0 && value < 100000000000 ? value * 1000 : value;
      return new Date(timestamp).toISOString();
    }
    const source = String(value).trim();
    if (!source) return '';
    const parsed = Date.parse(source);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : source;
  }

  function normalizeEduMailMessage(row = {}) {
    if (!row || typeof row !== 'object') return null;

    const address = normalizeEduMailAddress(firstNonEmptyString([
      row.alias,
      row.to,
      row.toEmail,
      row.to_email,
      row.recipient,
      row.address,
      row.email,
      row.mailbox,
    ]));
    const subject = firstNonEmptyString([row.subject, row.title]);
    const fromAddress = firstNonEmptyString([
      row.from,
      row.sender,
      row.fromEmail,
      row.from_email,
      row.mailFrom,
      row?.from?.email,
      row?.from?.address,
    ]);
    const htmlContent = firstNonEmptyString([row.html, row.bodyHtml, row.body_html, row.contentHtml]);
    const textContent = firstNonEmptyString([
      row.text,
      row.body,
      row.bodyText,
      row.body_text,
      row.content,
      row.plainText,
      row.preview,
      row.snippet,
    ]);
    const bodyPreview = (textContent || stripHtmlTags(htmlContent) || '').replace(/\s+/g, ' ').trim();

    return {
      id: firstNonEmptyString([row.id, row.messageId, row.message_id, row.mailId, row.mail_id]),
      address,
      addressId: '',
      subject,
      from: {
        emailAddress: {
          address: fromAddress,
        },
      },
      bodyPreview,
      raw: htmlContent || textContent || '',
      receivedDateTime: parseEduMailTime(firstNonEmptyString([
        row.receivedAt,
        row.received_at,
        row.createdAt,
        row.created_at,
        row.date,
        row.time,
        row.timestamp,
      ])),
    };
  }

  function normalizeEduMailApiMessages(payload) {
    return getEduMailMessageRows(payload)
      .map((row) => normalizeEduMailMessage(row))
      .filter(Boolean);
  }

  return {
    DEFAULT_EDU_MAIL_BASE_URL,
    DEFAULT_MAIL_PAGE_SIZE,
    buildEduMailHeaders,
    getEduMailAddressFromResponse,
    joinEduMailUrl,
    normalizeEduMailAddress,
    normalizeEduMailApiMessages,
    normalizeEduMailApiToken,
    normalizeEduMailBaseUrl,
    normalizeEduMailDomain,
    normalizeEduMailMessage,
  };
});
