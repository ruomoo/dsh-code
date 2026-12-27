/**
 * Viewer for extensionless files (Dockerfile, Makefile, ...).
 *
 * documentPreviews only matches suffixes (a dot is required), so these files
 * cannot claim a document renderer. Instead a `sidebarRightTabs` type with a
 * narrower address pattern and the `extension` band takes those addresses away
 * from the built-in text type. Its body loads the text through our /read route
 * and hands it to the plugin's usual CodeView (breadcrumb, tree, buttons,
 * file tree).
 *
 * Because this is not the host's document-preview frame, its header does not
 * come for free: we draw the same controls here (wrap, reload, open-in-app and
 * the files-navigator toggle) in addition to our Changes / Terminal buttons.
 */
import { primitives, React } from './context.js'
import { desktopFilesRemote, whenDesktopFiles } from './files/remote.js'
import { MenuShell } from './chrome.jsx'
import { parseAddress, readFileOf } from './requests.js'


/**
 * Build a hook-shaped reader from a slot-injected HostObservable. The host's
 * open-in-app component expects `useOpenInAppDesktop(selector)`; without the
 * slot renderer we wire that one Hook from the inject face ourselves.
 * @param {object} source - ObservableSnapshot-like object.
 * @returns {Function} a selector Hook.
 */
function useHostSelector(source) {
  return function selectHostSnapshot(selector) {
    return React.useSyncExternalStore(
      listener => source.subscribe(listener),
      () => {
        const value = source.getSnapshot()
        return typeof selector === 'function' ? selector(value) : value
      },
    )
  }
}

/**
 * @param {object} props - slot props plus `views` (one CodeView per renderer)
 * and `labels` (their names).
 * @returns {object} the preview body.
 */
export function PlainFileView(props) {
  const { useCallback, useEffect, useState } = React
  const info = props.useTabInfo?.() ?? {}
  const t = typeof props.t === 'function' ? props.t : (key) => key
  const address = info?.tab?.navigation?.address ?? info?.tab?.contentId ?? ''
  const target = parseAddress(String(address))
  const sessionId = props.sessionId ?? target?.sessionId ?? null
  const path = target?.path ?? null
  const [state, setState] = useState({ loading: true, text: null, error: null, absolutePath: undefined })
  const [viewIndex, setViewIndex] = useState(0)
  const [viewer, setViewer] = useState('cm')
  const [viewerMenu, setViewerMenu] = useState(null)
  const [wrap, setWrap] = useState(true)
  const [reloadTick, setReloadTick] = useState(0)
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setReloadTick(value => value + 1), [])
  const [desktopOpen, setDesktopOpen] = useState(false)

  const absolutePath = state.absolutePath

  useEffect(() => {
    let cancelled = false
    const check = () => {
      const desktopFiles = desktopFilesRemote()
      if (desktopFiles === undefined || typeof desktopFiles.canOpen !== 'function') return
      Promise.resolve(desktopFiles.canOpen()).then((result) => {
        if (!cancelled) setDesktopOpen(result?.ok === true ? result.value === true : result === true)
      }).catch(() => {})
    }
    const cancel = whenDesktopFiles(check)
    return () => { cancelled = true; cancel() }
  }, [])

  useEffect(() => {
    if (sessionId === null || path === null) {
      setState({ loading: false, text: null, error: t('noSession'), absolutePath: undefined })
      return undefined
    }
    let cancelled = false
    // Keep an already-loaded view on screen while a manual reload runs; the
    // revision below remounts it once the fresh text has arrived.
    setState(previous => ({ loading: true, text: previous.text, error: null, absolutePath: previous.absolutePath }))
    readFileOf(sessionId, path).then((result) => {
      if (cancelled) return
      setState({ loading: false, text: result.text, error: null, absolutePath: result.absolutePath })
      setRevision(value => value + 1)
    }).catch((error) => {
      if (!cancelled) setState({ loading: false, text: null, error: String(error?.message ?? error) })
    })
    return () => { cancelled = true }
  }, [sessionId, path, reloadTick])

  // Let the host's page-refresh shortcut reach this tab too, just like the
  // document-preview body does.
  useEffect(() => {
    const actions = info?.tab?.actions
    if (typeof actions?.bindCommands !== 'function') return undefined
    return actions.bindCommands({ refresh: reload })
  }, [info?.tab?.actions, reload])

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

  // The built-in document bodies and the native open-in-app entry live in
  // unexported slots; plugin.jsx reads their components out of the slot ledger
  // and hands them here, so this filename tab can offer the same viewer choices
  // and native application split button as documentPreviews does.
  const hostViewers = props.hostViewers ?? {}
  const HostCodeBody = hostViewers.code?.body
  const HostTextBody = hostViewers.text?.body
  const hostOpenInApp = hostViewers.openInApp
  const cmTitle = labels[0] ?? 'CodeMirror'
  const viewerOptions = [
    { id: 'cm', title: cmTitle },
    { id: 'code', title: hostViewers.code?.title ?? '代码' },
    { id: 'text', title: hostViewers.text?.title ?? '纯文本' },
  ]
  const viewerTitle = viewerOptions.find(option => option.id === viewer)?.title ?? cmTitle
  const chooseViewer = (id) => {
    if (id === 'code' && HostCodeBody === undefined) return
    setViewer(id)
    setViewerMenu(null)
  }
  let viewerNode = null
  if (viewer === 'code' && HostCodeBody !== undefined) {
    viewerNode = React.createElement(HostCodeBody, {
      content,
      wrap,
      resourceAddress: address,
      scrollportRef: () => {},
      useTabInfo: props.useTabInfo,
      t: hostViewers.code.t ?? t,
    })
  } else if (viewer === 'text') {
    viewerNode = HostTextBody === undefined
      ? <div className="cv-alt-scroll"><pre>{state.text}</pre></div>
      : <div className="cv-alt-scroll"><HostTextBody content={content} useTabInfo={props.useTabInfo} /></div>
  }
  const viewerButton = (
    <button type="button" className="cv-term cv-plain-tool cv-viewer-tool" title={viewerTitle}
      aria-label={hostViewers.openWith ?? viewerTitle} data-cv-viewer-menu onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        setViewerMenu(viewerMenu === null ? { x: rect.left, y: rect.bottom + 4 } : null)
      }}>
      {viewerTitle}
    </button>
  )
  const HostMenu = primitives?.Menu
  const viewerControl = HostMenu === undefined
    ? (
      <>
        {viewerButton}
        {viewerMenu === null ? null : (
          <MenuShell x={viewerMenu.x} y={viewerMenu.y} onClose={() => setViewerMenu(null)}>
            {viewerOptions.map(option => (
              <button key={option.id} type="button"
                className={`cv-menu-item${option.id === viewer ? ' cv-menu-selected' : ''}`}
                onClick={() => chooseViewer(option.id)}>
                <span className="cv-menu-icon" aria-hidden="true">{option.id === viewer ? '✓' : ''}</span>
                <span className="cv-menu-label">{option.title}</span>
              </button>
            ))}
          </MenuShell>
        )}
      </>
    )
    : (
      <HostMenu
        open={viewerMenu !== null}
        anchor={viewerButton}
        items={viewerOptions.map(option => ({ id: option.id, label: option.title }))}
        selectedId={viewer}
        onSelect={chooseViewer}
        onClose={() => setViewerMenu(null)}
        align="end"
        portal
        dense
      />
    )

  let hostOpenInAppNode = null
  const usingHostOpenInApp = hostOpenInApp !== null && hostOpenInApp !== undefined
    && typeof hostOpenInApp.component === 'function'
  if (usingHostOpenInApp && absolutePath !== undefined) {
    const injected = typeof hostOpenInApp.inject === 'function' ? hostOpenInApp.inject() : {}
    const { hooks: hookSources = {}, ...injectedProps } = injected
    const hostProps = { ...injectedProps, absolutePath, t: hostOpenInApp.t }
    for (const [name, source] of Object.entries(hookSources)) {
      if (source !== null && typeof source === 'object' && typeof source.getSnapshot === 'function' && typeof source.subscribe === 'function') {
        hostProps[`use${name.charAt(0).toUpperCase()}${name.slice(1)}`] = useHostSelector(source)
      }
    }
    hostOpenInAppNode = React.createElement(hostOpenInApp.component, hostProps)
  }

  const Tooltip = primitives?.Tooltip
  const tooltip = (label, child) => Tooltip === undefined
    ? child
    : <Tooltip label={label} side="bottom" delayMs={400}>{child}</Tooltip>
  const WrapIcon = wrap ? primitives?.IconNowrapFillRegular : primitives?.IconWrapFillRegular
  const ReloadIcon = primitives?.IconRefreshOutlineRegular
  const OpenIcon = primitives?.IconRightUpOutlineRegular
  const openInApp = () => {
    const desktopFiles = desktopFilesRemote()
    if (desktopFiles === undefined || absolutePath === undefined) return
    Promise.resolve(desktopFiles.open({ path: absolutePath })).catch((error) => {
      console.warn('[dsh-code-plugin] open in app failed', error)
    })
  }
  const headerTools = (
    <>
      {tooltip(t('wrap'), (
        <button type="button" className="cv-term cv-plain-tool" title={t('wrap')} aria-label={t('wrap')}
          aria-pressed={wrap} onClick={() => setWrap(value => !value)}>
          {WrapIcon === undefined ? <span aria-hidden="true">↩</span> : <WrapIcon />}
        </button>
      ))}
      {tooltip(t('reload'), (
        <button type="button" className="cv-term cv-plain-tool" title={t('reloadHint')}
          aria-label={t('reload')} data-textpreview-tool="reload" onClick={reload}>
          {ReloadIcon === undefined ? <span aria-hidden="true">↻</span> : <ReloadIcon />}
        </button>
      ))}
      {usingHostOpenInApp
        ? <div className="cv-external-actions">{hostOpenInAppNode}</div>
        : desktopOpen && absolutePath !== undefined ? tooltip(t('openInApp'), (
          <button type="button" className="cv-term cv-plain-tool" title={t('openInApp')}
            aria-label={t('openInApp')} onClick={openInApp}>
            {OpenIcon === undefined ? <span aria-hidden="true">↗</span> : <OpenIcon />}
          </button>
        )) : null}
      {typeof props.renderFactorySlot === 'function'
        ? props.renderFactorySlot('sidebar.files.navigator.toggle', { useTabInfo: props.useTabInfo })
        : null}
    </>
  )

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
            key={revision}
            content={content}
            wrap={wrap}
            resourceAddress={address}
            scrollportRef={() => {}}
            useTabInfo={props.useTabInfo}
            t={t}
            inputActions={props.inputActions}
            renderFactorySlot={props.renderFactorySlot}
            headerLeading={viewerControl}
            headerTools={headerTools}
            viewerNode={viewerNode}
          />
          )}
    </div>
  )
}
