import { useState } from "react"
import { useNavigate } from "react-router-dom"
import toast from "react-hot-toast"
import { useAuth } from "../context/AuthContext"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

function ChangePassword() {
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const { refreshUser } = useAuth()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!currentPassword) {
      toast.error("Please enter your current password")
      return
    }

    if (newPassword.length < 8) {
      toast.error("Password must be at least 8 characters long")
      return
    }

    if (new TextEncoder().encode(newPassword).length > 72) {
      toast.error("Password must be at most 72 bytes long")
      return
    }

    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match")
      return
    }

    if (newPassword === currentPassword) {
      toast.error("New password must be different from the current password")
      return
    }

    setLoading(true)

    try {
      const res = await fetch(`${API}/api/auth/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.message || "Failed to change password")
      }

      // The server has already replaced this browser's auth cookie (httpOnly, so the page
      // never handles the token). Re-check the session so the user stays signed in; every
      // other device now gets 401 and is sent to login.
      await refreshUser()

      toast.success("Password changed")
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      navigate("/my-bookings")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change password")
    } finally {
      setLoading(false)
    }
  }

  const inputClass = "w-full p-3 rounded bg-white dark:bg-gray-700 outline-none"

  return (
    <div className="min-h-screen flex items-center justify-center
                    bg-white text-black
                    dark:bg-gray-900 dark:text-white p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm
                   bg-gray-100 dark:bg-gray-800
                   p-6 rounded-xl shadow-lg"
      >
        <h1 className="text-2xl font-bold mb-2 text-center">Change Password</h1>

        <p className="text-sm text-gray-600 dark:text-gray-400 text-center mb-6">
          Enter your current password and choose a new one
        </p>

        <div className="space-y-4">
          <input
            autoFocus
            type="password"
            autoComplete="current-password"
            placeholder="Current password"
            value={currentPassword}
            onChange={e => setCurrentPassword(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="New password (min 8 chars)"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Confirm new password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            className={inputClass}
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full mt-4 bg-green-700 py-3 rounded
                     hover:bg-green-800 transition
                     disabled:opacity-50 font-semibold text-white"
        >
          {loading ? "Saving..." : "Change password"}
        </button>
      </form>
    </div>
  )
}

export default ChangePassword
