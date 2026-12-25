import { startPanel } from './panel.ts'
import { pageStore } from './storage.ts'

startPanel(document.getElementById('panel')!, orca, pageStore())
