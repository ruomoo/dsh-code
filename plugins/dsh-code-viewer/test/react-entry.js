/** Test-only browser bundle: the platform module table's `react` entry. */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'

window.__TEST__ = { React, createRoot, flushSync }
