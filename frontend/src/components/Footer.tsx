import { Link } from "react-router-dom"
import { INSTAGRAM_HANDLE, INSTAGRAM_URL } from "../config/social"

function Footer() {
  const year = new Date().getFullYear()

  return (
    <footer className="print:hidden border-t border-gray-200 dark:border-gray-800
                       bg-gray-100 dark:bg-gray-900
                       text-gray-700 dark:text-gray-300">
      <div className="container py-8 flex flex-col gap-6
                      md:flex-row md:items-center md:justify-between">

        <div>
          <p className="text-lg font-bold text-gray-900 dark:text-white">
            🏕️ Chanshal Camping &amp; Trekking
          </p>
          <p className="mt-1 text-sm">
            Book camps, treks &amp; unforgettable mountain experiences.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link to="/" className="hover:text-green-700 dark:hover:text-green-400">
            Home
          </Link>
          <Link to="/treks" className="hover:text-green-700 dark:hover:text-green-400">
            Treks
          </Link>
          <Link to="/my-bookings" className="hover:text-green-700 dark:hover:text-green-400">
            My Bookings
          </Link>
          <Link to="/cancellation-policy" className="hover:text-green-700 dark:hover:text-green-400">
            Cancellation Policy
          </Link>
          <Link to="/terms" className="hover:text-green-700 dark:hover:text-green-400">
            Terms
          </Link>
          <Link to="/privacy" className="hover:text-green-700 dark:hover:text-green-400">
            Privacy
          </Link>
          <Link to="/contact" className="hover:text-green-700 dark:hover:text-green-400">
            Contact
          </Link>
          <a
            href={INSTAGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-green-700 dark:hover:text-green-400"
          >
            Instagram @{INSTAGRAM_HANDLE}
          </a>
        </nav>
      </div>

      <div className="border-t border-gray-200 dark:border-gray-800 py-4
                      text-center text-xs text-gray-600 dark:text-gray-400">
        &copy; {year} Chanshal Camping &amp; Trekking
      </div>
    </footer>
  )
}

export default Footer
