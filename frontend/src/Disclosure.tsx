import type { ReactNode } from 'react'
import { Collapse } from 'antd'

// A shared compact disclosure for tool payloads and visualization metadata.
export function Disclosure({ label, children, className = '', defaultOpen = false }: {
  label: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean
}) {
  return <Collapse className={`studio-disclosure ${className}`} size="small" ghost
    defaultActiveKey={defaultOpen ? ['content'] : []}
    items={[{ key: 'content', label, children }]} />
}
