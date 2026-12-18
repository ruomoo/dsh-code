// ES module sample.
export const VERSION = '1.0.0'

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

export default function greet(name) {
  return `hello, ${name}`
}
