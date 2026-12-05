/** Registers the browser half with the DSH client module loader. */
import { createPlugin } from './plugin.jsx'

window.__ModuleLoader__.load({
  id: '@local/dsh-code-viewer',
  factory(require) {
    return createPlugin(require('react'), require('react-dom/client'))
  },
})
