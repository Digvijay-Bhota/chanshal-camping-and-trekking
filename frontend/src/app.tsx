import { Routes, Route, Navigate, useLocation } from "react-router-dom"
import { AnimatePresence } from "framer-motion"
import { useEffect } from "react"

import Navbar from "./components/Navbar"
import Footer from "./components/Footer"
import WhatsAppButton from "./components/WhatsAppButton"
import PageWrapper from "./components/PageWrapper"
import ProtectedRoute from "./components/ProtectedRoute"
import AdminRoute from "./components/AdminRoute"

import Home from "./pages/Home"
import Treks from "./pages/Treks"
import TrekDetail from "./pages/TrekDetail"
import Booking from "./pages/Booking"
import MyBookings from "./pages/MyBookings"
import Login from "./pages/Login"
import ChangePassword from "./pages/ChangePassword"
import AdminDashboard from "./pages/AdminDashboard"
import AdminProperties from "./pages/AdminProperties"
import AdminTreks from "./pages/AdminTreks"
import PaymentSuccess from "./pages/PaymentSuccess"
import Receipt from "./pages/Receipt"
import RefundPolicy from "./pages/RefundPolicy"
import Terms from "./pages/Terms"
import Privacy from "./pages/Privacy"
import Contact from "./pages/Contact"

/* ================= SCROLL TO TOP ================= */

function ScrollToTop() {
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [pathname])

  return null
}

/* ================= APP ================= */

function App() {
  const location = useLocation()

  return (
    <>
      <Navbar />
      <ScrollToTop />

      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>

          {/* 🏠 HOME */}
          <Route
            path="/"
            element={
              <PageWrapper>
                <Home />
              </PageWrapper>
            }
          />

          {/* 🥾 TREKS (information, enquiry via WhatsApp, online booking for some) */}
          <Route
            path="/treks"
            element={
              <PageWrapper>
                <Treks />
              </PageWrapper>
            }
          />
          <Route
            path="/treks/:slug"
            element={
              <PageWrapper>
                <TrekDetail />
              </PageWrapper>
            }
          />

          {/* 📖 BOOKING */}
          <Route
            path="/booking/:id"
            element={
              <PageWrapper>
                <Booking />
              </PageWrapper>
            }
          />

          {/* 🔒 MY BOOKINGS */}
          <Route
            path="/my-bookings"
            element={
              <ProtectedRoute>
                <PageWrapper>
                  <MyBookings />
                </PageWrapper>
              </ProtectedRoute>
            }
          />

          {/* 🔑 CHANGE PASSWORD */}
          <Route
            path="/account/password"
            element={
              <ProtectedRoute>
                <PageWrapper>
                  <ChangePassword />
                </PageWrapper>
              </ProtectedRoute>
            }
          />

          {/* 🎉 PAYMENT SUCCESS / RECEIPT */}
          <Route
            path="/booking/success/:bookingId"
            element={
              <ProtectedRoute>
                <PageWrapper>
                  <PaymentSuccess />
                </PageWrapper>
              </ProtectedRoute>
            }
          />

          {/* 🧾 RECEIPT (read-only, printable) */}
          <Route
            path="/booking/receipt/:bookingId"
            element={
              <ProtectedRoute>
                <PageWrapper>
                  <Receipt />
                </PageWrapper>
              </ProtectedRoute>
            }
          />

          {/* 🔐 LOGIN */}
          <Route
            path="/login"
            element={
              <PageWrapper>
                <Login />
              </PageWrapper>
            }
          />

          {/* 🛡️ ADMIN BOOKINGS */}
          <Route
            path="/admin/bookings"
            element={
              <AdminRoute>
                <PageWrapper>
                  <AdminDashboard />
                </PageWrapper>
              </AdminRoute>
            }
          />

          {/* ⛺ ADMIN PROPERTIES */}
          <Route
            path="/admin/properties"
            element={
              <AdminRoute>
                <PageWrapper>
                  <AdminProperties />
                </PageWrapper>
              </AdminRoute>
            }
          />

          {/* 🥾 ADMIN TREK BATCHES */}
          <Route
            path="/admin/treks"
            element={
              <AdminRoute>
                <PageWrapper>
                  <AdminTreks />
                </PageWrapper>
              </AdminRoute>
            }
          />

          {/* 📜 POLICIES */}
          <Route
            path="/cancellation-policy"
            element={
              <PageWrapper>
                <RefundPolicy />
              </PageWrapper>
            }
          />
          <Route
            path="/terms"
            element={
              <PageWrapper>
                <Terms />
              </PageWrapper>
            }
          />
          <Route
            path="/privacy"
            element={
              <PageWrapper>
                <Privacy />
              </PageWrapper>
            }
          />

          <Route
            path="/contact"
            element={
              <PageWrapper>
                <Contact />
              </PageWrapper>
            }
          />
          {/* Old address of the cancellation policy. */}
          <Route path="/refund-policy" element={<Navigate to="/cancellation-policy" replace />} />

          {/* ❌ 404 */}
          <Route
            path="*"
            element={
              <PageWrapper>
                <div className="text-center text-2xl py-20">
                  404 — Page not found
                </div>
              </PageWrapper>
            }
          />

        </Routes>
      </AnimatePresence>

      <Footer />
      <WhatsAppButton />
    </>
  )
}

export default App