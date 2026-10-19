import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Drawer, Empty, Input, Select, Table, Tabs, Tag } from 'antd'
import { Bot, Blocks, Building2, KeyRound, Search, ShieldCheck, Users } from 'lucide-react'
import { api } from './api'

type SubjectKind = 'users' | 'roles' | 'departments'
type Group = { id: string; name: string; enabled: boolean; group_type: string; user_ids: string[]; role_ids: string[]; department_ids: string[] }
type Subject = { id: string; name?: string; username?: string; enabled?: boolean; department_id?: string; department_name?: string; department_enabled?: boolean; roles?: { id: string; name: string; enabled: boolean }[] }
type Data = { items: Group[]; users: Subject[]; roles: Subject[]; departments: Subject[] }
const membershipKey = { users: 'user_ids', roles: 'role_ids', departments: 'department_ids' } as const
const labels = { users: '用户', roles: '角色', departments: '部门' }

function GroupLabel({ group }: { group: Group }) {
  const agent = group.group_type === 'agent_access'
  return <span className={`authorization-group-label ${agent ? 'agent-access' : 'capability'}`}><span className="authorization-group-type" title={agent ? '智能体访问组' : 'Skill / MCP 能力组'}>{agent ? <Bot size={13} aria-hidden="true" /> : <Blocks size={13} aria-hidden="true" />}{agent ? '智能体' : '能力'}</span><span className="authorization-group-name">{group.name}{!group.enabled && ' · 已停用'}</span></span>
}

export function AuthorizationPanel({ onToast, initialGroupId, onNavigate }: { onToast: (message: string) => void; initialGroupId?: string; onNavigate: (tab: 'permissions' | 'roles' | 'departments') => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [kind, setKind] = useState<SubjectKind>('users')
  const [query, setQuery] = useState('')
  const [groupId, setGroupId] = useState<string | undefined>(initialGroupId)
  const [editing, setEditing] = useState<Subject | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const load = async () => { const result = await api<Data>('/api/admin/permission-groups'); setData(result); setError('') }
  useEffect(() => { void load().catch((error) => setError((error as Error).message)) }, [])
  const directGroups = (subject: Subject) => data!.items.filter((group) => group[membershipKey[kind]].includes(subject.id))
  const inheritedGroups = (subject: Subject) => kind !== 'users' ? [] : data!.items.flatMap((group) => {
    if (!group.enabled) return []
    const sources = [subject.department_enabled && subject.department_id && group.department_ids.includes(subject.department_id) ? `部门：${subject.department_name}` : '', ...(subject.roles || []).filter((role) => role.enabled && group.role_ids.includes(role.id)).map((role) => `角色：${role.name}`)].filter(Boolean) as string[]
    return sources.length ? [{ group, sources }] : []
  })
  const name = (subject: Subject) => subject.username || subject.name || '未命名'
  const tags = (groups: Group[]) => groups.length ? <div className="authorization-tags">{groups.map((group) => <Tag key={group.id} className={`authorization-group-tag ${group.group_type === 'agent_access' ? 'agent-access' : 'capability'}`}><GroupLabel group={group} /></Tag>)}</div> : <span className="authorization-muted">未分配</span>
  const save = async () => {
    if (!editing) return
    setSaving(true)
    try {
      await api(`/api/admin/${kind}/${editing.id}/permission-groups`, { method: 'PUT', body: JSON.stringify({ group_ids: selected }) })
      setEditing(null)
      await load()
      onToast('授权已保存，运行时权限已刷新')
    } catch (error) { onToast((error as Error).message) } finally { setSaving(false) }
  }
  if (!data) return <section className="resource-panel">{error ? <Alert type="error" title={error} action={<Button onClick={() => void load().catch((error) => setError((error as Error).message))}>重试</Button>} /> : <div role="status">正在加载授权分配…</div>}</section>
  const rows = data[kind].filter((subject) => name(subject).toLowerCase().includes(query.trim().toLowerCase()) && (!groupId || directGroups(subject).some((group) => group.id === groupId) || inheritedGroups(subject).some(({ group }) => group.id === groupId)))
  const columns = [
    { title: labels[kind], key: 'subject', width: 240, render: (_: unknown, subject: Subject) => <div className="authorization-subject"><span className="authorization-subject-icon">{kind === 'users' ? <Users size={16} /> : kind === 'roles' ? <ShieldCheck size={16} /> : <Building2 size={16} />}</span><div><strong>{name(subject)}</strong>{kind === 'users' ? <small>{subject.department_name || '未分配部门'}{subject.roles?.length ? ` · ${subject.roles.map((role) => role.name).join('、')}` : ''}</small> : subject.enabled === false && <small>已停用 · 授权暂不生效</small>}</div></div> },
    { title: '直接授权', key: 'direct', render: (_: unknown, subject: Subject) => tags(directGroups(subject)) },
    ...(kind === 'users' ? [{ title: '继承权限', key: 'inherited', render: (_: unknown, subject: Subject) => { const groups = inheritedGroups(subject); return groups.length ? <div className="authorization-inherited">{groups.map(({ group, sources }) => <div key={group.id}><GroupLabel group={group} /><small>{sources.join('；')}</small></div>)}</div> : <span className="authorization-muted">无继承权限</span> } }] : []),
    { title: '操作', key: 'actions', width: 100, render: (_: unknown, subject: Subject) => <Button type="link" onClick={() => { setSelected(directGroups(subject).map((group) => group.id)); setEditing(subject) }}>编辑授权</Button> },
  ]
  return <section className="resource-panel authorization-panel">
    <div className="authorization-heading"><div><div className="eyebrow">ACCESS ASSIGNMENTS</div><h2>授权分配</h2><p>直接授予用户，或通过角色和部门继承。多个来源的有效权限取并集。</p></div><Button className="ghost-button" onClick={() => onNavigate('permissions')}><KeyRound size={14} />管理权限组</Button></div>
    <div className="authorization-surface"><Tabs activeKey={kind} onChange={(value) => { setKind(value as SubjectKind); setQuery('') }} items={(['users', 'roles', 'departments'] as const).map((key) => ({ key, label: `${labels[key]}（${data[key].length}）` }))} />
      <div className="authorization-toolbar"><Input prefix={<Search size={15} />} placeholder={`搜索${labels[kind]}名称`} aria-label={`搜索${labels[kind]}名称`} value={query} onChange={(event) => setQuery(event.target.value)} allowClear /><Select aria-label="按权限组筛选" placeholder="全部权限组" allowClear value={groupId} onChange={setGroupId} options={(['agent_access', 'capability'] as const).map((type) => ({ label: type === 'agent_access' ? '智能体访问组' : 'Skill / MCP 能力组', options: data.items.filter((group) => group.group_type === type).map((group) => ({ value: group.id, label: `${group.name}${group.enabled ? '' : '（已停用）'}` })) }))} /><span>共 {rows.length} 个{labels[kind]}</span></div>
      <div className="authorization-type-legend" aria-label="权限组类型说明"><span className="agent-access"><Bot size={14} />智能体访问组</span><span className="capability"><Blocks size={14} />Skill / MCP 能力组</span></div>
      {error && <Alert type="error" title={error} />}
      <Table rowKey="id" columns={columns} dataSource={rows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 760 }} locale={{ emptyText: <Empty description="暂无匹配的授权对象" /> }} />
    </div>
    <Drawer open={Boolean(editing)} width={520} title={`编辑${labels[kind]}授权`} onClose={() => !saving && setEditing(null)} maskClosable={!saving} closable={!saving} className="authorization-drawer" footer={<div className="authorization-drawer-actions"><Button disabled={saving} onClick={() => setEditing(null)}>取消</Button><Button type="primary" loading={saving} onClick={() => void save()}>保存授权</Button></div>}>
      {editing && <><div className="authorization-edit-identity"><strong>{name(editing)}</strong><span>{labels[kind]} · {kind === 'users' ? '只修改直接授权，继承权限不受影响' : '关联用户将继承所选权限组'}</span></div>
        <section className="authorization-edit-section"><h3>直接授权 <small>已选 {selected.length} 个权限组</small></h3><p>勾选需要分配的权限组，保存后生效。</p><div className="authorization-group-options">{(['agent_access', 'capability'] as const).map((type) => {
          const groups = data.items.filter((group) => group.group_type === type)
          const agent = type === 'agent_access'
          return groups.length ? <div className={`authorization-type-section ${agent ? 'agent-access' : 'capability'}`} key={type}>
            <div className="authorization-type-heading">{agent ? <Bot size={15} /> : <Blocks size={15} />}<strong>{agent ? '智能体访问组' : 'Skill / MCP 能力组'}</strong><span>{groups.length} 个</span></div>
            <p>{agent ? '控制可以使用哪些智能体' : '授予可使用的 Skill 和 MCP 工具'}</p>
            {groups.map((group) => <Checkbox key={group.id} checked={selected.includes(group.id)} disabled={saving || (!group.enabled && !selected.includes(group.id))} onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, group.id] : ids.filter((id) => id !== group.id))}><span><strong>{group.name}</strong>{!group.enabled && <small>已停用</small>}</span></Checkbox>)}
          </div> : null
        })}{!data.items.length && <Empty description="暂无权限组，请先创建权限组" />}</div></section>
        {kind === 'users' && <section className="authorization-edit-section"><h3>继承权限 <small>只读</small></h3><p>由所属部门和角色决定，不能在此移除。</p>{inheritedGroups(editing).length ? <div className="authorization-inherited">{inheritedGroups(editing).map(({ group, sources }) => <div key={group.id}><GroupLabel group={group} /><small>{sources.join('；')}</small>{selected.includes(group.id) && <small>此组同时拥有直接授权；移除直接授权后仍会通过上述来源生效。</small>}</div>)}</div> : <span className="authorization-muted">当前无继承权限</span>}<div className="authorization-source-links"><Button type="link" disabled={saving} onClick={() => onNavigate('roles')}>管理角色</Button><Button type="link" disabled={saving} onClick={() => onNavigate('departments')}>管理部门</Button></div></section>}
      </>}
    </Drawer>
  </section>
}
