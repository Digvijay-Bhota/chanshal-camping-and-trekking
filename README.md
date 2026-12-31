# Chanshal Camping & Trekking

Chanshal Camping & Trekking is a robust, full-stack platform designed for managing camping and trekking bookings. It provides a seamless experience for customers to browse, book, and pay for their adventures, while offering comprehensive tools for administrators to manage properties, availability, and the entire booking lifecycle.

## Features

- **Customer Booking Functionality**: Users can browse available camps and treks, view details, select dates, and make reservations.
- **Property/Camp Management**: Admin interface to add, update, and manage camping and trekking properties.
- **Availability and Capacity Management**: Track and manage the capacity and availability of properties on specific dates.
- **Booking Lifecycle Management**: Comprehensive tools for admins to view, confirm, update, or cancel bookings.
- **Payment Integration**: Seamless and secure payment processing integrated with Razorpay.
- **Trek Batches**: Admins open dated batches of a trek (price per person, seats) under Manage Treks; guests book and pay for seats on the trek page.
- **Admin Functionality**: Dedicated dashboard for administrators to oversee operations, manage inventory, and track revenue.

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, React Router, Framer Motion
- **Backend**: Node.js, Express.js, TypeScript, PostgreSQL (via pg), Razorpay SDK
- **Database**: PostgreSQL (managed)
- **Deployment**: Render (Backend), Vercel (Frontend)

## Project Structure

```
chanshal-camping-and-trekking/
├── frontend/        # React/Vite application
├── backend/         # Node.js/Express API
├── database/        # Database migrations and seed data
├── render.yaml      # Render deployment configuration
└── vercel.json      # Vercel deployment configuration
```

## Local Development Setup

### Prerequisites

- Node.js (v20+ recommended)
- npm
- PostgreSQL database

### 1. Backend Setup

```bash
cd backend
npm install
```

Configure environment variables:
```bash
cp .env.example .env
```
Fill in the placeholders in `.env`.

Start the development server:
```bash
npm run dev
```

### 2. Frontend Setup

```bash
cd frontend
npm install
```

Start the development server:
```bash
npm run dev
```

## Environment Variables Setup

The application relies on several environment variables. You must create a `.env` file in the `backend/` directory based on the `.env.example` file.

Example placeholders:
- `DATABASE_URL`: Connection string for your PostgreSQL database (e.g., `postgresql://USER:PASSWORD@HOST:PORT/DATABASE?sslmode=require`)
- `PORT`: The port the backend server should run on.
- `JWT_SECRET`: Secret key for signing JWT tokens.
- `RAZORPAY_KEY_ID`: Razorpay API Key ID.
- `RAZORPAY_KEY_SECRET`: Razorpay API Key Secret.

*(Ensure no real credentials are ever committed to the repository)*

## Deployment Overview

- **Backend**: Deployed on Render using the `render.yaml` configuration. The backend requires a valid `DATABASE_URL` and other environment variables set in the Render dashboard.
- **Frontend**: Deployed on Vercel using the `vercel.json` configuration. The frontend communicates with the deployed backend URL.

## Testing/Validation

To validate the code locally before committing:

- **Frontend**: Run `npm run build` in the `frontend` directory to ensure there are no TypeScript compilation errors or build issues.
- **Backend**: Run `npm run build` in the `backend` directory to ensure the TypeScript code compiles successfully.

## Security Notes

- **Secrets Management**: Never commit actual secrets, API keys, or database credentials to version control. Always use `.env` files locally and secure secret managers in production environments.
- **Authentication**: Ensure strong JWT secrets are used in production.
- **Payments**: Keep Razorpay secrets strictly secure and rotate them if compromised.

## Contribution/Development Workflow

1. Create a feature branch from `main` (`feature/your-feature-name`).
2. Make your changes and ensure they follow the project's coding standards.
3. Validate changes by running local builds.
4. Push your branch and open a Pull Request against `main`.
5. Ensure CI checks (Backend CI, etc.) pass before merging.