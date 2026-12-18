// CommonJS sample.
const path = require('node:path')

function basename(file) {
  return path.basename(file)
}

module.exports = { basename }
