import type { ReactNode } from 'react'
import { App, ConfigProvider, type ThemeConfig } from 'antd'
import zhCN from 'antd/locale/zh_CN'

const studioTheme: ThemeConfig = {
  token: {
    colorPrimary: '#6468dc',
    colorText: '#293750',
    colorTextSecondary: '#697791',
    colorBgLayout: '#f5f7fb',
    colorBorder: '#dce3ef',
    colorSuccess: '#24886f',
    colorWarning: '#b7791f',
    colorError: '#b54752',
    borderRadius: 10,
    controlHeight: 40,
    fontSize: 14,
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif',
    motion: false,
  },
  components: {
    Button: { fontWeight: 600 },
    Modal: { borderRadiusLG: 16 },
  },
}

export function UiProvider({ children }: { children: ReactNode }) {
  return <ConfigProvider locale={zhCN} theme={studioTheme} button={{ autoInsertSpace: false }}>
    <App>{children}</App>
  </ConfigProvider>
}
