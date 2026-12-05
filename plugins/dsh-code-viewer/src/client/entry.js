/** Registers the browser half with the DSH client module loader. */
import { createPlugin } from './plugin.jsx'

window.__DSH_CODE_VIEWER_BUNDLE__ = 'loaded'
window.__ModuleLoader__.load({
  id: '@local/dsh-code-viewer',
  factory(require) {
    window.__DSH_CODE_VIEWER_BUNDLE__ = 'factory'
    return createPlugin(require('react'), require('react-dom/client'), require('@deepseek-ai/dsh-client-ui-primitives'))
  },
})
