import { useEffect, useState, useRef } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import { Sun, Moon, User, Menu, X } from "lucide-react"
import toast from "react-hot-toast"
import { useAuth } from "../context/AuthContext"
import { upcomingEvents } from "../config/events"
import { todayInIndia } from "../utils/date"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

function Navbar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isAuthenticated, refreshUser } = useAuth()

  const [scrolled, setScrolled] = useState(false)
  const [dark, setDark] = useState(false)
  const [open, setOpen] = useState(false)
  const [mobile, setMobile] = useState(false)

  const menuRef = useRef<HTMLDivElement>(null)

  /* ================= THEME ================= */

  useEffect(() => {
    const savedTheme = localStorage.getItem("theme")

    const systemDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches

    const isDark = savedTheme
      ? savedTheme === "dark"
      : systemDark

    document.documentElement.classList.toggle("dark", isDark)
    setDark(isDark)
  }, [])

  const toggleTheme = () => {
    const newDark = !dark
    document.documentElement.classList.toggle("dark", newDark)
    localStorage.setItem("theme", newDark ? "dark" : "light")
    setDark(newDark)
  }

  /* ================= SCROLL ================= */

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20)
    window.addEventListener("scroll", handleScroll)
    return () => window.removeEventListener("scroll", handleScroll)
  }, [])

  /* ================= CLOSE MOBILE ON ROUTE CHANGE ================= */

  useEffect(() => {
    setMobile(false)
    setOpen(false)
  }, [location.pathname])

  /* ================= LOCK BODY SCROLL ================= */

  useEffect(() => {
    document.body.style.overflow = mobile ? "hidden" : "auto"
  }, [mobile])

  /* ================= OUTSIDE CLICK ================= */

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }

    document.addEventListener("mousedown", handleClick)
    return () =>
      document.removeEventListener("mousedown", handleClick)
  }, [])

  /* ================= LOGOUT ================= */

  const handleLogout = async () => {
    try {
      const res = await fetch(`${API}/api/users/logout`, {
        method: "POST",
        credentials: "include",
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.message || "Logout failed")
      }

      await refreshUser()
      navigate("/")
    } catch (err) {
      const message = err instanceof Error ? err.message : "Logout failed"
      toast.error(message)
    }
  }

  /* ================= EVENTS LINK ================= */

  const showEventsLink = upcomingEvents(todayInIndia()).length > 0

  const goToEvents = () => {
    setMobile(false)
    if (location.pathname === "/") {
      document.getElementById("events")?.scrollIntoView({ behavior: "smooth" })
    } else {
      navigate("/#events")
    }
  }

  /* ================= ACTIVE LINK ================= */

  const linkStyle = (path: string) =>
    location.pathname.startsWith(path)
      ? "text-green-700 dark:text-green-500 font-semibold"
      : "hover:text-green-700 dark:hover:text-green-400"

  return (
    <nav
      // A near-solid background at every scroll position: the links must stay readable
      // (WCAG AA) over the hero photo in both themes.
      className={`fixed top-0 w-full z-50 transition-all print:hidden
      bg-white/[0.97] dark:bg-gray-900/90 backdrop-blur-lg
      ${scrolled ? "shadow-lg" : ""}`}
    >
      <div className="container flex justify-between items-center p-4
                      text-gray-900 dark:text-white">

        {/* LOGO */}
        <button
          onClick={() => navigate("/")}
          className="text-xl font-bold"
        >
          🏕️ Chanshal
        </button>

        {/* DESKTOP */}
        <div className="hidden md:flex items-center gap-6">

          <button onClick={() => navigate("/")} className={linkStyle("/")}>
            Home
          </button>

          <button onClick={() => navigate("/treks")} className={linkStyle("/treks")}>
            Treks
          </button>

          {showEventsLink && (
            <button onClick={goToEvents} className="hover:text-green-700 dark:hover:text-green-400">
              Events
            </button>
          )}

          {isAuthenticated && (
            <button
              onClick={() => navigate("/my-bookings")}
              className={linkStyle("/my-bookings")}
            >
              My Bookings
            </button>
          )}

          {isAuthenticated && user?.role === "admin" && (
            <>
              <button
                onClick={() => navigate("/admin/bookings")}
                className={linkStyle("/admin/bookings")}
              >
                Bookings
              </button>
              <button
                onClick={() => navigate("/admin/properties")}
                className={linkStyle("/admin/properties")}
              >
                Manage Properties
              </button>
              <button
                onClick={() => navigate("/admin/treks")}
                className={linkStyle("/admin/treks")}
              >
                Manage Treks
              </button>
            </>
          )}

          {/* THEME */}
          <button
            onClick={toggleTheme}
            aria-label="Toggle theme"
          >
            {dark ? <Sun size={20} /> : <Moon size={20} />}
          </button>

          {/* USER MENU */}
          <div className="relative" ref={menuRef}>
            <User
              className="cursor-pointer"
              onClick={() => setOpen(prev => !prev)}
            />

            {open && (
              <div className="absolute right-0 mt-3 w-44
                              bg-white dark:bg-gray-800
                              p-3 rounded-lg shadow-lg">

                {isAuthenticated && user ? (
                  <>
                    <p className="mb-2 font-semibold">{user.name}</p>

                    {user.role === "admin" && (
                      <>
                        <button
                          onClick={() => navigate("/admin/bookings")}
                          className="block w-full text-left hover:text-green-700 dark:hover:text-green-400 mb-2"
                        >
                          Bookings
                        </button>
                        <button
                          onClick={() => navigate("/admin/properties")}
                          className="block w-full text-left hover:text-green-700 dark:hover:text-green-400 mb-2"
                        >
                          Manage Properties
                        </button>
                        <button
                          onClick={() => navigate("/admin/treks")}
                          className="block w-full text-left hover:text-green-700 dark:hover:text-green-400 mb-2"
                        >
                          Manage Treks
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => navigate("/my-bookings")}
                      className="block w-full text-left hover:text-green-700 dark:hover:text-green-400"
                    >
                      My Bookings
                    </button>

                    <button
                      onClick={() => navigate("/account/password")}
                      className="block w-full text-left hover:text-green-700 dark:hover:text-green-400 mt-2"
                    >
                      Change Password
                    </button>

                    <button
                      onClick={handleLogout}
                      className="block w-full text-left hover:text-red-700 dark:hover:text-red-400 mt-2"
                    >
                      Logout
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => navigate("/login")}
                    className="block w-full text-left hover:text-green-700 dark:hover:text-green-400"
                  >
                    Login
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* MOBILE BUTTON */}
        <button
          className="md:hidden inline-flex min-h-[44px] min-w-[44px] items-center justify-center -my-2 -mr-2"
          onClick={() => setMobile(prev => !prev)}
          aria-label="Toggle menu"
        >
          {mobile ? <X /> : <Menu />}
        </button>
      </div>

      {/* MOBILE MENU */}
      {mobile && (
        // One link per row, each at least 44px tall; scrolls if the screen is short.
        <div
          className="md:hidden flex max-h-[calc(100dvh-4rem)] flex-col overflow-y-auto bg-white px-4 pb-4
                     text-gray-900 dark:bg-gray-900 dark:text-white
                     [&>button]:min-h-[44px] [&>button]:w-full [&>button]:shrink-0 [&>button]:text-left"
        >

          <button onClick={() => navigate("/")}>Home</button>

          <button onClick={() => navigate("/treks")}>Treks</button>

          {showEventsLink && <button onClick={goToEvents}>Events</button>}

          {isAuthenticated && (
            <button onClick={() => navigate("/my-bookings")}>
              My Bookings
            </button>
          )}

          {isAuthenticated && user?.role === "admin" && (
            <>
              <button onClick={() => navigate("/admin/bookings")}>
                Bookings
              </button>
              <button onClick={() => navigate("/admin/properties")}>
                Manage Properties
              </button>
              <button onClick={() => navigate("/admin/treks")}>
                Manage Treks
              </button>
            </>
          )}

          <button onClick={toggleTheme}>
            {dark ? "Light Mode" : "Dark Mode"}
          </button>

          {isAuthenticated && (
            <button onClick={() => navigate("/account/password")}>
              Change Password
            </button>
          )}

          {isAuthenticated ? (
            <button
              onClick={handleLogout}
              className="text-red-700 dark:text-red-400"
            >
              Logout
            </button>
          ) : (
            <button onClick={() => navigate("/login")}>
              Login
            </button>
          )}

        </div>
      )}
    </nav>
  )
}

export default Navbar