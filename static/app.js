const $ = (id) => document.getElementById(id);
let currentThread = null;
let conversations = [];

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
function addMessage(role, content) { const el = document.createElement('div'); el.className = `bubble ${role}`; if (role === 'agent') el.innerHTML = renderMarkdown(content); else el.textContent = content; $('messages').appendChild(el); $('messages').scrollTop = $('messages').scrollHeight; return el; }
function renderConversations() {
  $('conversations').innerHTML = '';
  conversations.forEach(c => { const el = document.createElement('div'); el.className = `conversation ${c.thread_id === currentThread ? 'active' : ''}`; el.innerHTML = `<span>${escapeHtml(c.title)}</span><small>${new Date(c.updated_at).toLocaleString()}</small>`; el.onclick = () => selectConversation(c); $('conversations').appendChild(el); });
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadConversations() { conversations = await api('/api/conversations'); renderConversations(); }
async function selectConversation(c) { currentThread = c.thread_id; $('chat-title').textContent = c.title; $('messages').innerHTML = '<div class="bubble agent">正在加载会话...</div>'; renderConversations(); try { const messages = await api(`/api/conversations/${encodeURIComponent(c.thread_id)}/messages`); $('messages').innerHTML = ''; messages.forEach(m => addMessage(m.role, m.content)); } catch (e) { $('messages').innerHTML = ''; addMessage('agent', `加载失败：${e.message}`); } }
async function sendMessage(text) {
  addMessage('user', text);
  const assistant = addMessage('agent', '');
  let queue = '';
  let rendered = '';
  let timer = null;
  const waitForPaint = () => new Promise(resolve => {
    const check = () => (queue || timer) ? setTimeout(check, 20) : resolve();
    check();
  });
  const paint = () => {
    if (!queue) {
      if (timer) { clearInterval(timer); timer = null; }
      return;
    }
    const count = queue.length > 80 ? 3 : 1;
    rendered += queue.slice(0, count); queue = queue.slice(count);
    assistant.dataset.raw = rendered; assistant.innerHTML = renderMarkdown(rendered);
    $('messages').scrollTop = $('messages').scrollHeight;
  };
  const enqueue = (content) => { queue += content; if (!timer) timer = setInterval(paint, 20); };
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
        if (data.type === 'token') enqueue(data.content);
        if (data.type === 'done') currentThread = data.thread_id;
        if (data.type === 'error') throw new Error(data.content);
        if (data.type === 'approval') {
          currentThread = data.thread_id || currentThread;
          await waitForPaint();
          const action = data.value?.action_requests?.[0];
          const description = action?.description || 'Agent 请求执行文件操作';
          const approved = window.confirm(`${description}\n\n是否允许执行？`);
          await consume(await fetch('/api/chat/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_id: currentThread, approved }) }));
        }
      }
    }
  }
  await consume(await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_id: currentThread, message: text }) }));
  await waitForPaint();
  await loadConversations(); const selected = conversations.find(c => c.thread_id === currentThread); if (selected) $('chat-title').textContent = selected.title;
}
async function login(path) { $('auth-error').textContent = ''; try { const user = await api(path, { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) }); showApp(user); await loadConversations(); } catch (e) { $('auth-error').textContent = e.message; } }
$('login').onclick = () => login('/api/login');
$('register').onclick = () => login('/api/register');
$('logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); showAuth(); };
$('new-chat').onclick = () => { currentThread = null; $('chat-title').textContent = '新会话'; $('messages').innerHTML = ''; renderConversations(); $('message').focus(); };
$('chat-form').onsubmit = async (e) => { e.preventDefault(); const input = $('message'); const text = input.value.trim(); if (!text) return; input.value = ''; input.disabled = true; try { await sendMessage(text); } catch (err) { addMessage('agent', `错误：${err.message}`); } finally { input.disabled = false; input.focus(); } };
$('message').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chat-form').requestSubmit(); } });
(async () => { try { const user = await api('/api/me'); showApp(user); await loadConversations(); } catch { showAuth(); } })();
