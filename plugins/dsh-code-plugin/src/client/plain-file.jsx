/**
 * Viewer for extensionless files (Dockerfile, Makefile, ...).
 *
 * documentPreviews only matches suffixes (a dot is required), so these files
 * cannot claim a document renderer. Instead a `sidebarRightTabs` type with a
 * narrower address pattern and the `extension` band takes those addresses away
 * from the built-in text type. Its body loads the text through our /read route
 * and hands it to the plugin's usual CodeView (breadcrumb, tree, buttons,
 * file tree) built once per renderer.
 */
import { React } from './context.js'
import { parseAddress, readFileOf } from './requests.js'

/**
 * @param {object} props - slot props plus `views` (one CodeView per renderer)
 * and `labels` (their names).
 * @returns {object} the preview body.
 */
export function PlainFileView(props) {
  const { useEffect, useState } = React
  const info = props.useTabInfo?.() ?? {}
  const t = typeof props.t === 'function' ? props.t : (key) => key
  const address = info?.tab?.navigation?.address ?? info?.tab?.contentId ?? ''
  const target = parseAddress(String(address))
  const sessionId = props.sessionId ?? target?.sessionId ?? null
  const path = target?.path ?? null
  const [state, setState] = useState({ loading: true, text: null, error: null })
  const [viewIndex, setViewIndex] = useState(0)

  useEffect(() => {
    if (sessionId === null || path === null) {
      setState({ loading: false, text: null, error: t('noSession') })
      return undefined
    }
    let cancelled = false
    setState({ loading: true, text: null, error: null })
    readFileOf(sessionId, path).then((result) => {
      if (!cancelled) setState({ loading: false, text: result.text, error: null })
    }).catch((error) => {
      if (!cancelled) setState({ loading: false, text: null, error: String(error?.message ?? error) })
    })
    return () => { cancelled = true }
  }, [sessionId, path])

  if (state.text === null) {
    return (
      <div className="cv-plain">
        <div className="cv-plain-head" title={path ?? ''}>{path ?? ''}</div>
        {state.loading ? <div className="cv-files-note">{t('loading')}</div> : null}
        {state.error !== null ? <div className="cv-files-note">{state.error}</div> : null}
      </div>
    )
  }

  const views = Array.isArray(props.views) ? props.views : []
  const labels = Array.isArray(props.labels) ? props.labels : []
  const View = views[viewIndex] ?? views[0] ?? null
  const content = {
    kind: 'text',
    text: state.text,
    pages: [{ offset: 1, text: state.text, lines: state.text.split('\n').length }],
    eof: true,
  }

  return (
    <div className="cv-plain">
      {labels.length > 1
        ? (
          <div className="cv-plain-switch" role="tablist">
            {labels.map((label, index) => (
              <button key={label} type="button" role="tab" aria-selected={index === viewIndex}
                className={`cv-plain-view${index === viewIndex ? ' cv-plain-view-on' : ''}`}
                onClick={() => setViewIndex(index)}>
                {label}
              </button>
            ))}
          </div>
          )
        : null}
      {View === null
        ? <div className="cv-files-note">{t('loading')}</div>
        : (
          <View
            content={content}
            wrap={true}
            resourceAddress={address}
            scrollportRef={() => {}}
            useTabInfo={props.useTabInfo}
            t={t}
            inputActions={props.inputActions}
            renderFactorySlot={props.renderFactorySlot}
          />
          )}
    </div>
  )
}
