import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './admin-light.css'
import { App } from './App'
import { UiProvider } from './UiProvider'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><UiProvider><App /></UiProvider></React.StrictMode>,
)
