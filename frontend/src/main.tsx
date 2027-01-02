import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import { Toaster } from "react-hot-toast"
import { Analytics } from "@vercel/analytics/react"

import App from "./app"
import { AuthProvider } from "./context/AuthContext"
import "./style.css"

// 🌙 LOAD SAVED THEME BEFORE APP RENDERS (prevents flicker)
const savedTheme = localStorage.getItem("theme")
if (savedTheme === "dark") {
  document.documentElement.classList.add("dark")
}

const rootElement = document.getElementById("root")

if (!rootElement) {
  throw new Error("Root element not found")
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>

      {/* 🔔 GLOBAL TOAST */}
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 3000,
          style: {
            background: "#1f2937",
            color: "#fff",
          },
        }}
      />

    </BrowserRouter>

    {/* Page views only; query strings and #fragments are never sent. */}
    <Analytics beforeSend={(event) => ({ ...event, url: event.url.split(/[?#]/)[0] ?? event.url })} />
  </React.StrictMode>
)
