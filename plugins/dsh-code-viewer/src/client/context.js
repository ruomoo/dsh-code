/**
 * Host module bindings.
 *
 * The DSH page supplies React and `react-dom/client` through its module table;
 * a classic-script bundle cannot import bare specifiers, so the entry installs
 * them here and every UI module reads the live bindings.
 */
export let React
export let ReactDOM
export let primitives

/**
 * Record the host React values.
 * @param {object} react - the browser module table's React.
 * @param {object} reactDom - its `react-dom/client` entry.
 */
export function installReact(react, reactDom, primitivesModule) {
  React = react
  ReactDOM = reactDom
  primitives = primitivesModule
}
