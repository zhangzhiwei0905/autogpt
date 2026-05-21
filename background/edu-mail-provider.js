(function eduMailProviderModule(root, factory) {
  root.MultiPageBackgroundEduMailProvider = factory();
})(typeof self !== 'undefined' ? self : globalThis, function createEduMailProviderModule() {
  function createEduMailProvider(deps = {}) {
    const {
      addLog = async () => {},
      buildEduMailHeaders,
      EDU_MAIL_DEFAULT_PAGE_SIZE = 20,
      EDU_MAIL_GENERATOR = 'edu-mail',
      EDU_MAIL_PROVIDER = 'edu-mail',
      fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
      getEduMailAddressFromResponse,
      getState = async () => ({}),
      joinEduMailUrl,
      normalizeEduMailAddress,
      normalizeEduMailApiMessages,
      normalizeEduMailApiToken = (value = '') => String(value || '').trim(),
      normalizeEduMailBaseUrl,
      normalizeEduMailDomain,
      persistRegistrationEmailState = null,
      pickVerificationMessageWithTimeFallback,
      setEmailState = async () => {},
      sleepWithStop = async () => {},
      throwIfStopped = () => {},
    } = deps;

    async function persistResolvedEmailState(state = null, email, options = {}) {
      if (typeof persistRegistrationEmailState === 'function') {
        await persistRegistrationEmailState(state, email, options);
        return;
      }
      await setEmailState(email, options);
    }

    function getEduMailConfig(state = {}) {
      return {
        baseUrl: normalizeEduMailBaseUrl(state.eduMailBaseUrl),
        apiToken: normalizeEduMailApiToken(state.eduMailApiToken),
        receiveMailbox: normalizeEduMailReceiveMailbox(state.eduMailReceiveMailbox),
        domain: normalizeEduMailDomain(state.eduMailDomain),
      };
    }

    function normalizeEduMailReceiveMailbox(value = '') {
      const normalized = normalizeEduMailAddress(value);
      if (!normalized) return '';
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : '';
    }

    function ensureEduMailConfig(state, options = {}) {
      const {
        requireToken = true,
        requireDomain = false,
      } = options;
      const config = getEduMailConfig(state);
      if (!config.baseUrl) {
        throw new Error('Edu Mail API 地址为空或格式无效。');
      }
      if (requireToken && !config.apiToken) {
        throw new Error('Edu Mail 缺少 API Token。');
      }
      if (requireDomain && !config.domain) {
        throw new Error('Edu Mail 域名为空或格式无效。');
      }
      return config;
    }

    function resolveEduMailPollTargetEmail(state = {}, pollPayload = {}, config = getEduMailConfig(state)) {
      const configuredReceiveMailbox = normalizeEduMailReceiveMailbox(config.receiveMailbox);
      const mailProvider = String(state?.mailProvider || '').trim().toLowerCase();
      const emailGenerator = String(state?.emailGenerator || '').trim().toLowerCase();
      const shouldPreferConfiguredReceiveMailbox = mailProvider === EDU_MAIL_PROVIDER
        && emailGenerator !== EDU_MAIL_GENERATOR;
      if (shouldPreferConfiguredReceiveMailbox && configuredReceiveMailbox) {
        return configuredReceiveMailbox;
      }

      const requestedTarget = normalizeEduMailReceiveMailbox(pollPayload.targetEmail);
      if (requestedTarget) {
        return requestedTarget;
      }

      return normalizeEduMailReceiveMailbox(state.email);
    }

    async function requestEduMailJson(config, path, options = {}) {
      if (!fetchImpl) {
        throw new Error('Edu Mail 当前运行环境不支持 fetch。');
      }

      const {
        method = 'GET',
        payload,
        searchParams,
        timeoutMs = 20000,
      } = options;
      const url = new URL(joinEduMailUrl(config.baseUrl, path));
      if (searchParams && typeof searchParams === 'object') {
        for (const [key, value] of Object.entries(searchParams)) {
          if (value === undefined || value === null || value === '') continue;
          url.searchParams.set(key, String(value));
        }
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
      let response;
      try {
        response = await fetchImpl(url.toString(), {
          method,
          headers: buildEduMailHeaders(config, {
            json: payload !== undefined,
          }),
          body: payload !== undefined ? JSON.stringify(payload) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        const errorMessage = err?.name === 'AbortError'
          ? `Edu Mail 请求超时（${Math.round(timeoutMs / 1000)} 秒）`
          : `Edu Mail 请求失败：${err.message}`;
        throw new Error(errorMessage);
      } finally {
        clearTimeout(timeoutId);
      }

      const text = await response.text();
      let parsed;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = text;
      }

      if (!response.ok) {
        const payloadError = parsed && typeof parsed === 'object'
          ? (parsed.message || parsed.error || parsed.msg || parsed.detail)
          : '';
        throw new Error(`Edu Mail 请求失败：${payloadError || text || `HTTP ${response.status}`}`);
      }
      if (parsed && typeof parsed === 'object') {
        const code = parsed.code ?? parsed.statusCode;
        const okValue = parsed.ok ?? parsed.success;
        if (okValue === false || (code !== undefined && Number(code) >= 400)) {
          throw new Error(`Edu Mail 业务错误：${parsed.message || parsed.error || parsed.msg || `code=${code}`}`);
        }
      }

      return parsed;
    }

    function generateEduMailAliasLocalPart() {
      const letters = 'abcdefghijklmnopqrstuvwxyz';
      const digits = '0123456789';
      const chars = [];
      for (let i = 0; i < 6; i += 1) chars.push(letters[Math.floor(Math.random() * letters.length)]);
      for (let i = 0; i < 4; i += 1) chars.push(digits[Math.floor(Math.random() * digits.length)]);
      for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [chars[i], chars[j]] = [chars[j], chars[i]];
      }
      return chars.join('');
    }

    async function fetchEduMailAddress(state, options = {}) {
      throwIfStopped();
      const latestState = state || await getState();
      const config = ensureEduMailConfig(latestState, {
        requireToken: true,
        requireDomain: Boolean(options.requireDomain),
      });
      const requestedLocal = String(options.localPart || options.name || '').trim().toLowerCase();
      const payload = {
        local: requestedLocal,
      };
      const result = await requestEduMailJson(config, '/public-api/aliases', {
        method: 'POST',
        payload,
      });
      let address = normalizeEduMailAddress(getEduMailAddressFromResponse(result));
      if (!address && config.domain) {
        const fallbackLocal = requestedLocal;
        if (fallbackLocal) {
          address = `${fallbackLocal}@${config.domain}`.toLowerCase();
        }
      }
      if (!address) {
        throw new Error('Edu Mail 未返回可用邮箱地址。');
      }

      await persistResolvedEmailState(latestState, address, {
        source: 'generated:edu-mail',
        preserveAccountIdentity: Boolean(options?.preserveAccountIdentity),
      });
      await addLog(`Edu Mail：已生成 ${address}`, 'ok');
      return address;
    }

    function summarizeEduMailMessagesForLog(messages) {
      return (messages || [])
        .slice()
        .sort((left, right) => {
          const leftTime = Date.parse(left.receivedDateTime || '') || 0;
          const rightTime = Date.parse(right.receivedDateTime || '') || 0;
          return rightTime - leftTime;
        })
        .slice(0, 3)
        .map((message) => {
          const receivedAt = message?.receivedDateTime || '未知时间';
          const sender = message?.from?.emailAddress?.address || '未知发件人';
          const subject = message?.subject || '（无主题）';
          const preview = String(message?.bodyPreview || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          const address = message?.address || '未知地址';
          return `[${address}] ${receivedAt} | ${sender} | ${subject} | ${preview}`;
        })
        .join(' || ');
    }

    async function listEduMailMessages(state, options = {}) {
      const latestState = state || await getState();
      const config = ensureEduMailConfig(latestState, { requireToken: true });
      const address = normalizeEduMailReceiveMailbox(options.address);
      if (!address) {
        throw new Error('Edu Mail 查信前缺少目标邮箱地址。');
      }
      const payload = await requestEduMailJson(config, '/public-api/messages', {
        method: 'GET',
        searchParams: {
          alias: address,
          limit: Number(options.limit) || EDU_MAIL_DEFAULT_PAGE_SIZE,
        },
      });
      const messages = normalizeEduMailApiMessages(payload).filter((message) => {
        return !message.address || normalizeEduMailAddress(message.address) === address;
      });
      return { config, messages };
    }

    async function pollEduMailVerificationCode(step, state, pollPayload = {}) {
      const latestState = state || await getState();
      const config = ensureEduMailConfig(latestState, { requireToken: true });
      const targetEmail = resolveEduMailPollTargetEmail(latestState, pollPayload, config);
      const registrationEmail = normalizeEduMailReceiveMailbox(latestState.email);
      if (!targetEmail) {
        throw new Error('Edu Mail 轮询前缺少目标邮箱地址，请先填写或生成注册邮箱。');
      }
      if (registrationEmail && registrationEmail !== targetEmail) {
        await addLog(`步骤 ${step}：正在轮询 Edu Mail 收件邮箱（${targetEmail}），注册邮箱为 ${registrationEmail}...`, 'info');
      } else {
        await addLog(`步骤 ${step}：正在轮询 Edu Mail 邮件（${targetEmail}）...`, 'info');
      }

      const maxAttempts = Number(pollPayload.maxAttempts) || 5;
      const intervalMs = Number(pollPayload.intervalMs) || 3000;
      let lastError = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        throwIfStopped();
        try {
          const { messages } = await listEduMailMessages(latestState, {
            address: targetEmail,
            limit: pollPayload.limit || EDU_MAIL_DEFAULT_PAGE_SIZE,
          });
          const matchResult = pickVerificationMessageWithTimeFallback(messages, {
            afterTimestamp: pollPayload.filterAfterTimestamp || 0,
            senderFilters: pollPayload.senderFilters || [],
            subjectFilters: pollPayload.subjectFilters || [],
            requiredKeywords: pollPayload.requiredKeywords || [],
            codePatterns: pollPayload.codePatterns || [],
            excludeCodes: pollPayload.excludeCodes || [],
          });
          const match = matchResult.match;
          if (match?.code) {
            if (matchResult.usedRelaxedFilters) {
              const fallbackLabel = matchResult.usedTimeFallback ? '宽松匹配 + 时间回退' : '宽松匹配';
              await addLog(`步骤 ${step}：严格规则未命中，已改用 ${fallbackLabel} 并命中 Edu Mail 验证码。`, 'warn');
            }
            return {
              ok: true,
              code: match.code,
              emailTimestamp: match.receivedAt || Date.now(),
              mailId: match.message?.id || '',
            };
          }
          lastError = new Error(`步骤 ${step}：暂未在 Edu Mail 中找到匹配验证码（${attempt}/${maxAttempts}）。`);
          await addLog(lastError.message, attempt === maxAttempts ? 'warn' : 'info');
          const sample = summarizeEduMailMessagesForLog(messages);
          if (sample) {
            await addLog(`步骤 ${step}：最近邮件样本：${sample}`, 'info');
          }
        } catch (err) {
          lastError = err;
          await addLog(`步骤 ${step}：Edu Mail 轮询失败：${err.message}`, 'warn');
        }
        if (attempt < maxAttempts) {
          await sleepWithStop(intervalMs);
        }
      }
      throw lastError || new Error(`步骤 ${step}：未在 Edu Mail 中找到新的匹配验证码。`);
    }

    return {
      ensureEduMailConfig,
      fetchEduMailAddress,
      getEduMailConfig,
      listEduMailMessages,
      normalizeEduMailReceiveMailbox,
      pollEduMailVerificationCode,
      requestEduMailJson,
      resolveEduMailPollTargetEmail,
    };
  }

  return {
    createEduMailProvider,
  };
});
