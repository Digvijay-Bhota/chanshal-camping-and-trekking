import { Routes, Route, Navigate, useLocation } from "react-router-dom"
import { AnimatePresence } from "framer-motion"
import { Suspense, lazy, useEffect } from "react"

import Navbar from "./components/Navbar"
import Footer from "./components/Footer"
import WhatsAppButton from "./components/WhatsAppButton"
import PageWrapper from "./components/PageWrapper"
import ProtectedRoute from "./components/ProtectedRoute"
import AdminRoute from "./components/AdminRoute"
import PageLoading from "./components/PageLoading"

import Home from "./pages/Home"

// Every page except Home loads on demand, so the first visit downloads less code.
const Treks = lazy(() => import("./pages/Treks"))
const TrekDetail = lazy(() => import("./pages/TrekDetail"))
const Booking = lazy(() => import("./pages/Booking"))
const MyBookings = lazy(() => import("./pages/MyBookings"))
const Login = lazy(() => import("./pages/Login"))
const ChangePassword = lazy(() => import("./pages/ChangePassword"))
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"))
const AdminProperties = lazy(() => import("./pages/AdminProperties"))
const AdminTreks = lazy(() => import("./pages/AdminTreks"))
const PaymentSuccess = lazy(() => import("./pages/PaymentSuccess"))
const Receipt = lazy(() => import("./pages/Receipt"))
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"))
const Terms = lazy(() => import("./pages/Terms"))
const Privacy = lazy(() => import("./pages/Privacy"))
const Contact = lazy(() => import("./pages/Contact"))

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
                <Suspense fallback={<PageLoading />}>
                  <Treks />
                </Suspense>
              </PageWrapper>
            }
          />
          <Route
            path="/treks/:slug"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <TrekDetail />
                </Suspense>
              </PageWrapper>
            }
          />

          {/* 📖 BOOKING */}
          <Route
            path="/booking/:id"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <Booking />
                </Suspense>
              </PageWrapper>
            }
          />

          {/* 🔒 MY BOOKINGS */}
          <Route
            path="/my-bookings"
            element={
              <ProtectedRoute>
                <PageWrapper>
                  <Suspense fallback={<PageLoading />}>
                  <MyBookings />
                </Suspense>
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
                  <Suspense fallback={<PageLoading />}>
                  <ChangePassword />
                </Suspense>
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
                  <Suspense fallback={<PageLoading />}>
                  <PaymentSuccess />
                </Suspense>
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
                  <Suspense fallback={<PageLoading />}>
                  <Receipt />
                </Suspense>
                </PageWrapper>
              </ProtectedRoute>
            }
          />

          {/* 🔐 LOGIN */}
          <Route
            path="/login"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <Login />
                </Suspense>
              </PageWrapper>
            }
          />

          {/* 🛡️ ADMIN BOOKINGS */}
          <Route
            path="/admin/bookings"
            element={
              <AdminRoute>
                <PageWrapper>
                  <Suspense fallback={<PageLoading />}>
                  <AdminDashboard />
                </Suspense>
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
                  <Suspense fallback={<PageLoading />}>
                  <AdminProperties />
                </Suspense>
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
                  <Suspense fallback={<PageLoading />}>
                    <AdminTreks />
                  </Suspense>
                </PageWrapper>
              </AdminRoute>
            }
          />

          {/* 📜 POLICIES */}
          <Route
            path="/cancellation-policy"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <RefundPolicy />
                </Suspense>
              </PageWrapper>
            }
          />
          <Route
            path="/terms"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <Terms />
                </Suspense>
              </PageWrapper>
            }
          />
          <Route
            path="/privacy"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <Privacy />
                </Suspense>
              </PageWrapper>
            }
          />

          <Route
            path="/contact"
            element={
              <PageWrapper>
                <Suspense fallback={<PageLoading />}>
                  <Contact />
                </Suspense>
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