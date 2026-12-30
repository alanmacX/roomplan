const LLM_PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', base_url: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { id: 'openai', label: 'OpenAI', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'gemini', label: 'Gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
  { id: 'ollama', label: '本地 Ollama', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
];

const BUDGET_PRESETS = [
  { val: 0, label: '关闭 0' },
  { val: 1024, label: '低 1024' },
  { val: 4096, label: '中 4096' },
  { val: 8192, label: '高 8192' },
];

export function createLlmView({ ctx, state, esc, render }) {
  let loadSeq = 0;
  async function loadLlmConfig() {
    const seq = ++loadSeq;
    state.llmLoading = true;
    state.llmErr = '';
    if (state.tab === 'llm') render();
    try {
      const res = await ctx.api.getLlmConfig();
      if (seq !== loadSeq) return;
      state.llmConfig = res;
      state.llmDraft = {
        base_url: res.base_url || '',
        model: res.model || 'deepseek-chat',
        thinking_budget: Number(res.thinking_budget || 0),
        api_key: '',
        clear_key: false,
      };
    } catch (err) {
      if (seq !== loadSeq) return;
      state.llmErr = err?.message || '加载失败';
    } finally {
      if (seq === loadSeq) {
        state.llmLoading = false;
        if (state.tab === 'llm') render();
      }
    }
  }

  function renderLlmTab() {
    const cfg = state.llmConfig || {};
    const draft = state.llmDraft || {
      base_url: cfg.base_url || '',
      model: cfg.model || 'deepseek-chat',
      thinking_budget: Number(cfg.thinking_budget || 0),
      api_key: '',
      clear_key: false,
    };
    const keyHint = draft.clear_key
      ? '将在保存后清空 API Key'
      : cfg.api_key_set
        ? `已保存 ${cfg.api_key_preview || '••••'}（留空保持不变）`
        : 'sk-...（本地 Ollama 可留空）';
    const testRes = state.llmTestResult;
    const budget = Number(draft.thinking_budget || 0);
    const fetchedModels = Array.isArray(state.llmModels) ? state.llmModels : null;
    const modelFilter = String(state.llmModelFilter || '').trim().toLowerCase();
    const visibleModels = fetchedModels
      ? fetchedModels.filter(m => !modelFilter || m.toLowerCase().includes(modelFilter))
      : [];

    return `
      <div class="mg-head">
        <h3>AI 模型</h3>
      </div>

      ${state.llmErr ? `<p class="mg-err-line">${esc(state.llmErr)}</p>` : ''}
      ${state.llmLoading && !state.llmConfig ? '<p class="mg-muted">正在读取模型配置…</p>' : `
        <section class="mg-card llm-spec-card">
          <div class="llm-presets">
            <span class="llm-sub-lbl">快捷预设</span>
            <div class="llm-preset-row">
              ${LLM_PRESETS.map(p => `
                <button type="button" class="mg-mini-pill ${draft.base_url === p.base_url ? 'is-on' : ''}" data-llm-preset="${esc(p.id)}">${esc(p.label)}</button>
              `).join('')}
            </div>
          </div>

          <div class="llm-form-grid">
            <label class="llm-field llm-span-2">
              <span>接口地址（Base URL）</span>
              <input class="mg-input" type="url" data-llm-field="base_url" value="${esc(draft.base_url)}" placeholder="https://api.deepseek.com" autocomplete="off" spellcheck="false">
            </label>

            <div class="llm-field llm-span-2">
              <span>模型名称（Model）</span>
              <div class="llm-model-wrap">
                <input class="mg-input" type="text" data-llm-field="model" value="${esc(draft.model)}" placeholder="deepseek-chat" autocomplete="off" spellcheck="false">
                <button type="button" class="mg-act-btn llm-fetch-btn" data-llm-fetch-models ${state.llmModelsLoading ? 'disabled' : ''}>
                  ${state.llmModelsLoading ? '拉取中…' : '拉取模型'}
                </button>
              </div>
              ${state.llmModelsErr ? `<small class="mg-err-line">${esc(state.llmModelsErr)}</small>` : ''}
              ${fetchedModels ? `
                <div class="llm-models-drawer">
                  <div class="llm-models-head">
                    <span>可用模型（${visibleModels.length}${visibleModels.length !== fetchedModels.length ? ` / ${fetchedModels.length}` : ''}）</span>
                    <button type="button" class="llm-link-muted" data-llm-close-models>收起</button>
                  </div>
                  ${fetchedModels.length > 10 ? `
                    <input class="mg-input llm-model-filter" type="search" id="llmModelFilterInp" value="${esc(state.llmModelFilter || '')}" placeholder="筛选模型名…">
                  ` : ''}
                  <div class="llm-models-list">
                    ${visibleModels.length
                      ? visibleModels.map(m => `<button type="button" class="mg-mini-pill ${draft.model === m ? 'is-on' : ''}" data-llm-pick-model="${esc(m)}">${esc(m)}</button>`).join('')
                      : '<span class="mg-muted">无匹配模型</span>'}
                  </div>
                </div>` : ''}
            </div>

            <div class="llm-field llm-span-2">
              <div class="llm-field-top">
                <span>API Key</span>
                ${cfg.api_key_set && !draft.clear_key
                  ? '<button type="button" class="llm-link-btn" data-llm-clear-key>清除已存 Key</button>'
                  : (draft.clear_key ? '<button type="button" class="llm-link-btn" data-llm-undo-clear>撤销清除</button>' : '')}
              </div>
              <div class="llm-key-wrap">
                <input class="mg-input" type="${state.llmKeyVisible ? 'text' : 'password'}" data-llm-field="api_key" value="${esc(draft.api_key)}" placeholder="${esc(keyHint)}" autocomplete="off" spellcheck="false">
                <button type="button" class="mg-act-btn llm-eye-btn" data-llm-toggle-eye>${state.llmKeyVisible ? '隐藏' : '显示'}</button>
              </div>
            </div>

            <div class="llm-field llm-span-2">
              <div class="llm-field-top">
                <span>Thinking Budget（思考预算）</span>
                <span class="llm-budget-val">${budget === 0 ? '关闭（极速）' : `${budget} tokens`}</span>
              </div>
              <div class="llm-budget-seg" role="group" aria-label="思考预算预设">
                ${BUDGET_PRESETS.map(bp => `
                  <button type="button" data-llm-budget="${bp.val}" aria-pressed="${String(budget === bp.val)}">${esc(bp.label)}</button>
                `).join('')}
              </div>
              <div class="llm-budget-custom">
                <input type="range" min="0" max="16384" step="256" data-llm-field="thinking_budget_range" value="${Math.min(16384, Math.max(0, budget))}">
                <input class="mg-input llm-budget-num" type="number" min="0" max="32768" step="128" data-llm-field="thinking_budget" value="${budget}">
                <small>tokens</small>
              </div>
            </div>
          </div>

          ${testRes ? `
            <div class="llm-test-bar ${testRes.ok ? 'is-ok' : 'is-err'}">
              ${testRes.ok
                ? `<strong>连通正常</strong><span>${esc(testRes.model || draft.model)}</span><span class="mg-muted">${esc(testRes.latency_ms)} ms</span>${testRes.reply ? `<em>「${esc(testRes.reply)}」</em>` : ''}`
                : `<strong>连接失败</strong><span>${esc(testRes.error || '请检查地址、Key 或模型名')}</span>`}
            </div>` : ''}

          <div class="llm-foot modal-foot">
            <button type="button" class="mg-act-btn" data-llm-test ${state.llmTesting ? 'disabled' : ''}>${state.llmTesting ? '测试中…' : '测试连通'}</button>
            <button type="button" class="mg-pill-btn primary" data-llm-save ${state.llmSaving ? 'disabled' : ''}>${state.llmSaving ? '保存中…' : '保存配置'}</button>
          </div>
        </section>
      `}
    `;
  }

  return { loadLlmConfig, renderLlmTab, LLM_PRESETS };
}
