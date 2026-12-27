/**
 * Lazy handle on the Client Remote's workspace-files service.
 *
 * The plugin deliberately keeps `remote` out of its own `inject` list: a remotes
 * timing gap used to hold the whole apply back and take the editors with it. The
 * files tree still needs the service, so a child inject scope acquires it as soon
 * as it exists and hands it to the tree.
 */

/** @type {object | null} the `ctx.remote` face once available. */
let service = null

/** @type {Array<() => void>} callbacks waiting for the first handle. */
const waiting = []

/**
 * Record the acquired Remote and release everyone waiting for it.
 * @param {object} remote - the scoped `ctx.remote`.
 */
export function provideRemote(remote) {
  service = remote
  for (const resume of waiting.splice(0)) resume()
}

/** Drop the handle when the acquiring scope disposes. */
export function releaseRemote() {
  service = null
}

/** @returns {object | null} the workspace-files remote, when already acquired. */
export function filesRemote() {
  return service
}

/**
 * Run now or as soon as the Remote exists.
 * @param {() => void} resume - work that needs the service.
 * @returns {() => void} cancels a pending wait.
 */
export function whenRemote(resume) {
  if (service !== null) {
    resume()
    return () => {}
  }
  waiting.push(resume)
  return () => {
    const index = waiting.indexOf(resume)
    if (index >= 0) waiting.splice(index, 1)
  }
}

/** @type {object | null} the desktop-files Remote once its own injection resolves. */
let desktopFiles = null
/** @type {Array<() => void>} callbacks waiting for the desktop-files Remote. */
const desktopWaiting = []

/**
 * Record the desktop-files namespace from a scoped remote.
 * `remote.desktopFiles` is access-gated by Cordis; it cannot be read from the
 * workspace-files scope without injecting it explicitly (that throws).
 * @param {object} files - the scoped `remote.desktopFiles` face.
 */
export function provideDesktopFiles(files) {
  desktopFiles = files
  for (const resume of desktopWaiting.splice(0)) resume()
}

/** Drop the desktop-files handle when the acquiring scope disposes. */
export function releaseDesktopFiles() {
  desktopFiles = null
}

/** @returns {object | null} the desktop-files Remote, when already acquired. */
export function desktopFilesRemote() {
  return desktopFiles
}

/**
 * Run now or as soon as the desktop-files Remote exists.
 * @param {() => void} resume - work that needs the Remote.
 * @returns {() => void} cancels a pending wait.
 */
export function whenDesktopFiles(resume) {
  if (desktopFiles !== null) {
    resume()
    return () => {}
  }
  desktopWaiting.push(resume)
  return () => {
    const index = desktopWaiting.indexOf(resume)
    if (index >= 0) desktopWaiting.splice(index, 1)
  }
}
