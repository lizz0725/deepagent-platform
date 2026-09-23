const $ = id => document.getElementById(id);
const api = async (path, options = {}) => { const r = await fetch(path, {headers:{'Content-Type':'application/json'}, ...options}); const d = await r.json().catch(()=>({})); if(!r.ok) throw Error(d.detail || '请求失败'); return d; };
function show(panel){ $('login-panel').classList.toggle('hidden', panel !== 'login'); $('admin-panel').classList.toggle('hidden', panel !== 'admin'); }
async function load(tab){ try { const d = await api(`/api/admin/${tab}`); $('content').innerHTML = `<h2>${tab === 'models' ? '模型管理' : tab === 'mcps' ? 'MCP 管理' : 'Skill 管理'}</h2><pre>${escapeHtml(JSON.stringify(d.items, null, 2))}</pre>`; } catch(e){ show('login'); $('error').textContent=e.message; } }
function escapeHtml(s){ return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
$('login').onclick=async()=>{try{await api('/api/admin/login',{method:'POST',body:JSON.stringify({username:$('username').value,password:$('password').value})});show('admin');load('models')}catch(e){$('error').textContent=e.message}};
$('logout').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});show('login')}; document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>load(b.dataset.tab)); show('login');
