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
function addMessage(role, content) { const el = document.createElement('div'); el.className = `bubble ${role}`; el.textContent = content; $('messages').appendChild(el); $('messages').scrollTop = $('messages').scrollHeight; }
function renderConversations() {
  $('conversations').innerHTML = '';
  conversations.forEach(c => { const el = document.createElement('div'); el.className = `conversation ${c.thread_id === currentThread ? 'active' : ''}`; el.innerHTML = `<span>${escapeHtml(c.title)}</span><small>${new Date(c.updated_at).toLocaleString()}</small>`; el.onclick = () => selectConversation(c); $('conversations').appendChild(el); });
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadConversations() { conversations = await api('/api/conversations'); renderConversations(); }
async function selectConversation(c) { currentThread = c.thread_id; $('chat-title').textContent = c.title; $('messages').innerHTML = '<div class="bubble agent">正在加载会话...</div>'; renderConversations(); try { const messages = await api(`/api/conversations/${encodeURIComponent(c.thread_id)}/messages`); $('messages').innerHTML = ''; messages.forEach(m => addMessage(m.role, m.content)); } catch (e) { $('messages').innerHTML = ''; addMessage('agent', `加载失败：${e.message}`); } }
async function login(path) { $('auth-error').textContent = ''; try { const user = await api(path, { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) }); showApp(user); await loadConversations(); } catch (e) { $('auth-error').textContent = e.message; } }
$('login').onclick = () => login('/api/login');
$('register').onclick = () => login('/api/register');
$('logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); showAuth(); };
$('new-chat').onclick = () => { currentThread = null; $('chat-title').textContent = '新会话'; $('messages').innerHTML = ''; renderConversations(); $('message').focus(); };
$('chat-form').onsubmit = async (e) => { e.preventDefault(); const input = $('message'); const text = input.value.trim(); if (!text) return; addMessage('user', text); input.value = ''; input.disabled = true; try { const result = await api('/api/chat', { method: 'POST', body: JSON.stringify({ thread_id: currentThread, message: text }) }); currentThread = result.thread_id; addMessage('agent', result.content); await loadConversations(); const selected = conversations.find(c => c.thread_id === currentThread); if (selected) $('chat-title').textContent = selected.title; } catch (err) { addMessage('agent', `错误：${err.message}`); } finally { input.disabled = false; input.focus(); } };
$('message').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chat-form').requestSubmit(); } });
(async () => { try { const user = await api('/api/me'); showApp(user); await loadConversations(); } catch { showAuth(); } })();
