import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import Boundary from './elements/Boundary'
import { isDirty, useNotebook } from './document/store'
import { applyLook, savedLook } from './look'

// Before the first paint, so a dark notebook never flashes white.
applyLook(savedLook())

// Leaving a page that is not saved asks first -- here, outside what draws the page, so that it still asks where the notebook broke.
window.addEventListener('beforeunload', (event) => { if (isDirty(useNotebook.getState())) event.preventDefault() })

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Boundary what="Something went wrong. Reloading the page goes on, without what was not saved">
      <App />
    </Boundary>
  </React.StrictMode>,
)
