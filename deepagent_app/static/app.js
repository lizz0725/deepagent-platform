const $ = (id) => document.getElementById(id);
let currentThread = null;
let conversations = [];
let stopCurrentGeneration = null;
let followStream = true;

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.detail)
      ? data.detail.map(item => `${(item.loc || []).join('.')}：${item.msg}`).join('；')
      : (data.detail || '请求失败');
    throw new Error(detail);
  }
  return data;
}

function showAuth() { $('auth').classList.remove('hidden'); $('app').classList.add('hidden'); }
function showApp(user) { $('auth').classList.add('hidden'); $('app').classList.remove('hidden'); $('user-label').textContent = `用户：${user.username}`; }
function renderMarkdown(content) {
  if (window.marked && window.DOMPurify) return DOMPurify.sanitize(marked.parse(content));
  return escapeHtml(content).replace(/\n/g, '<br>');
}
function addMessage(role, content, reasoning = '') {
  const el = document.createElement('div'); el.className = `bubble ${role}`;
  if (role === 'agent') {
    const details = document.createElement('details'); details.className = `thought${reasoning ? '' : ' hidden'}`; details.open = Boolean(reasoning);
    details.innerHTML = '<summary>思考过程</summary><div class="thought-content"></div>';
    if (reasoning) details.querySelector('.thought-content').innerHTML = renderMarkdown(reasoning);
    const answer = document.createElement('div'); answer.className = 'answer-content'; answer.innerHTML = renderMarkdown(content || '');
    el.append(details, answer);
  } else el.textContent = content;
  $('messages').appendChild(el); $('messages').scrollTop = $('messages').scrollHeight; return el;
}
function renderConversations() {
  $('conversations').innerHTML = '';
  conversations.forEach(c => { const el = document.createElement('div'); el.className = `conversation ${c.thread_id === currentThread ? 'active' : ''}`; el.innerHTML = `<span>${escapeHtml(c.title)}</span><small>${new Date(c.updated_at).toLocaleString()}</small>`; el.onclick = () => selectConversation(c); $('conversations').appendChild(el); });
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadConversations() { conversations = await api('/api/conversations'); renderConversations(); }
async function selectConversation(c) { currentThread = c.thread_id; $('chat-title').textContent = c.title; $('messages').innerHTML = '<div class="bubble agent">正在加载会话...</div>'; renderConversations(); try { const messages = await api(`/api/conversations/${encodeURIComponent(c.thread_id)}/messages`); $('messages').innerHTML = ''; messages.forEach(m => addMessage(m.role, m.content, m.reasoning)); } catch (e) { $('messages').innerHTML = ''; addMessage('agent', `加载失败：${e.message}`); } }
async function sendMessage(text) {
  addMessage('user', text);
  const assistant = addMessage('agent', '');
  followStream = true;
  const controller = new AbortController();
  stopCurrentGeneration = () => { controller.abort(); flush(); };
  $('stop-button').classList.remove('hidden');
  const thoughtContent = assistant.querySelector('.thought-content');
  let answerTarget = assistant.querySelector('.answer-content');
  let answerContent = answerTarget;
  const toolCards = new Map();
  let thoughtQueue = ''; let answerQueue = ''; let thoughtRendered = ''; let answerRendered = ''; let timer = null;
  const isNearBottom = () => {
    const box = $('messages');
    return box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  };
  const waitForPaint = () => new Promise(resolve => { const check = () => (thoughtQueue || answerQueue || timer) ? setTimeout(check, 20) : resolve(); check(); });
  const flush = () => {
    const stickToBottom = isNearBottom();
    if (thoughtQueue) { thoughtRendered += thoughtQueue; thoughtQueue = ''; thoughtContent.innerHTML = renderMarkdown(thoughtRendered); assistant.querySelector('.thought').classList.remove('hidden'); }
    if (answerQueue) { answerRendered += answerQueue; answerQueue = ''; answerTarget.innerHTML = renderMarkdown(answerRendered); }
    if (timer) { clearInterval(timer); timer = null; }
    if (stickToBottom && followStream) $('messages').scrollTop = $('messages').scrollHeight;
  };
  const paint = () => {
    const stickToBottom = isNearBottom();
    const count = Math.max(thoughtQueue.length, answerQueue.length) > 80 ? 3 : 1;
    if (thoughtQueue) { thoughtRendered += thoughtQueue.slice(0, count); thoughtQueue = thoughtQueue.slice(count); thoughtContent.innerHTML = renderMarkdown(thoughtRendered); const thought = assistant.querySelector('.thought'); thought.classList.remove('hidden'); thought.open = true; }
    if (answerQueue) { answerRendered += answerQueue.slice(0, count); answerQueue = answerQueue.slice(count); answerTarget.innerHTML = renderMarkdown(answerRendered); }
    if (stickToBottom && followStream) $('messages').scrollTop = $('messages').scrollHeight;
    if (!thoughtQueue && !answerQueue && timer) { clearInterval(timer); timer = null; }
  };
  const enqueueThought = content => { thoughtQueue += content; if (!timer) timer = setInterval(paint, 20); };
  const enqueueAnswer = content => { answerQueue += content; if (!timer) timer = setInterval(paint, 20); };
  async function consume(response) {
    if (!response.ok || !response.body) throw new Error((await response.text()) || '流式请求失败');
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n'); buffer = events.pop();
      for (const event of events) {
        const line = event.split('\n').find(item => item.startsWith('data: ')); if (!line) continue;
        const data = JSON.parse(line.slice(6));
        if (data.type === 'tool') {
          let group = assistant.querySelector('.tool-trace');
          if (!group) { group = document.createElement('div'); group.className = 'tool-trace'; assistant.insertBefore(group, assistant.firstChild); }
          let card = toolCards.get(data.tool_id);
          if (!card) {
            card = document.createElement('details'); card.className = 'tool-card';
            card.innerHTML = `<summary><span class="tool-icon">⚙</span><span class="tool-name"></span><span class="tool-status">执行中</span></summary><div class="tool-result"></div>`;
            card.querySelector('.tool-name').textContent = data.name || '工具调用';
            group.appendChild(card); toolCards.set(data.tool_id, card);
          }
          if (data.phase === 'result') {
            card.querySelector('.tool-status').textContent = '已完成';
            card.querySelector('.tool-result').textContent = data.content || '';
          }
          if (followStream) $('messages').scrollTop = $('messages').scrollHeight;
        }
        if (data.type === 'summary') {
          const marker = document.createElement('div'); marker.className = 'context-marker'; marker.textContent = data.content;
          assistant.insertBefore(marker, assistant.firstChild);
          if (followStream) $('messages').scrollTop = $('messages').scrollHeight;
        }
        if (data.type === 'reasoning') enqueueThought(data.content);
        if (data.type === 'token') enqueueAnswer(data.content);
        if (data.type === 'done') { currentThread = data.thread_id; flush(); assistant.querySelector('.thought').open = false; }
        if (data.type === 'error') throw new Error(data.content);
        if (data.type === 'question') {
          const question = data.value || {};
          await new Promise((resolve, reject) => {
            const card = document.createElement('div'); card.className = 'question-card';
            const options = Array.isArray(question.options) ? question.options : [];
            const optionHtml = options.map((option, index) => `<label class="question-option"><input type="radio" name="question-${Date.now()}" value="${escapeHtml(option.id ?? option.value ?? index)}" ${option.recommended ? 'checked' : ''}><span>${escapeHtml(option.label || option.id || option.value || `选项 ${index + 1}`)}${option.recommended ? '（推荐）' : ''}</span><small>${escapeHtml(option.description || '')}</small></label>`).join('');
            card.innerHTML = `<div class="question-title">${escapeHtml(question.question || '请提供选择')}</div><div class="question-options">${optionHtml}</div>${question.allow_custom ? '<textarea class="question-custom" placeholder="或者填写自定义内容（可选）"></textarea>' : ''}<button class="question-submit">提交</button>`;
            assistant.appendChild(card);
            const continuation = document.createElement('div'); continuation.className = 'answer-content continuation-content'; card.after(continuation); answerTarget = continuation; answerRendered = '';
            if (followStream) $('messages').scrollTop = $('messages').scrollHeight;
            card.querySelector('.question-submit').onclick = async () => {
              const selected = card.querySelector('input[type="radio"]:checked');
              const custom = card.querySelector('.question-custom')?.value.trim() || '';
              if (!selected && !custom) return;
              card.querySelectorAll('input, textarea, button').forEach(element => { element.disabled = true; });
              try {
                await consume(await fetch('/api/chat/question-resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_id: currentThread, answer: { selected: selected?.value || '', custom }, thinking: $('thinking-toggle').checked }), signal: controller.signal }));
                resolve();
              } catch (error) { reject(error); }
            };
          });
        }
        if (data.type === 'approval') {
          currentThread = data.thread_id || currentThread;
          await waitForPaint();
          const action = data.value?.action_requests?.[0];
          const description = action?.description || 'Agent 请求执行文件操作';
          await new Promise((resolve, reject) => {
            const card = document.createElement('div'); card.className = 'approval-card';
            card.innerHTML = `<div class="approval-title">需要你的确认</div><div class="approval-description">${escapeHtml(description)}</div><div class="approval-actions"><button class="approve">允许执行</button><button class="reject">拒绝</button></div>`;
            assistant.appendChild(card);
            const continuation = document.createElement('div'); continuation.className = 'answer-content continuation-content';
            card.after(continuation); answerTarget = continuation; answerRendered = '';
            if (followStream) $('messages').scrollTop = $('messages').scrollHeight;
            const finish = async approved => {
              card.querySelectorAll('button').forEach(button => { button.disabled = true; });
              card.classList.add('completed');
              try {
                await consume(await fetch('/api/chat/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_id: currentThread, approved, thinking: $('thinking-toggle').checked }), signal: controller.signal }));
                resolve();
              } catch (error) { reject(error); }
            };
            card.querySelector('.approve').onclick = () => finish(true);
            card.querySelector('.reject').onclick = () => finish(false);
          });
        }
      }
    }
  }
  const thinking = $('thinking-toggle').checked;
  await consume(await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_id: currentThread, message: text, thinking }), signal: controller.signal }));
  await waitForPaint();
  loadConversations().then(() => { const selected = conversations.find(c => c.thread_id === currentThread); if (selected) $('chat-title').textContent = selected.title; });
  stopCurrentGeneration = null; $('stop-button').classList.add('hidden');
}
async function login(path) { $('auth-error').textContent = ''; try { const user = await api(path, { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) }); showApp(user); await loadConversations(); } catch (e) { $('auth-error').textContent = e.message; } }
$('login').onclick = () => login('/api/login');
$('register').onclick = () => login('/api/register');
$('logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); showAuth(); };
$('messages').addEventListener('scroll', () => {
  const box = $('messages');
  followStream = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
});
$('stop-button').onclick = () => { if (stopCurrentGeneration) stopCurrentGeneration(); };
$('new-chat').onclick = () => { currentThread = null; $('chat-title').textContent = '新会话'; $('messages').innerHTML = ''; renderConversations(); $('message').focus(); };
$('chat-form').onsubmit = async (e) => { e.preventDefault(); const input = $('message'); const text = input.value.trim(); if (!text) return; input.value = ''; input.disabled = true; try { await sendMessage(text); } catch (err) { if (err.name !== 'AbortError') addMessage('agent', `错误：${err.message}`); } finally { stopCurrentGeneration = null; $('stop-button').classList.add('hidden'); input.disabled = false; input.focus(); } };
$('message').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chat-form').requestSubmit(); } });
(async () => { try { const user = await api('/api/me'); showApp(user); await loadConversations(); } catch { showAuth(); } })();
