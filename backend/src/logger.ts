// 📝 STRUCTURED LOGGING HELPER
export type LogContext = {
  route?: string
  method?: string
  userId?: number
  error?: unknown
  [key: string]: unknown
}

function sanitizeContext(context?: LogContext): Record<string, unknown> | undefined {
  if (!context) return undefined

  const sanitized: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(context)) {
    const lowerKey = key.toLowerCase()
    if (
      lowerKey.includes("password") ||
      lowerKey.includes("secret") ||
      lowerKey.includes("token") ||
      lowerKey.includes("cookie") ||
      lowerKey.includes("signature")
    ) {
      sanitized[key] = "[REDACTED]"
      continue
    }

    if (value instanceof Error) {
      sanitized[key] = {
        name: value.name,
        message: value.message,
        stack: value.stack,
      }
    } else {
      sanitized[key] = value
    }
  }

  return sanitized
}

export function logInfo(message: string, context?: LogContext): void {
  const sanitized = sanitizeContext(context)
  if (process.env.NODE_ENV === "production") {
    console.log(
      JSON.stringify({
        level: "info",
        timestamp: new Date().toISOString(),
        message,
        ...(sanitized || {}),
      }),
    )
  } else {
    if (sanitized && Object.keys(sanitized).length > 0) {
      console.log(`ℹ️  [INFO] ${message}`, sanitized)
    } else {
      console.log(`ℹ️  [INFO] ${message}`)
    }
  }
}

export function logError(message: string, context?: LogContext): void {
  const sanitized = sanitizeContext(context)
  if (process.env.NODE_ENV === "production") {
    console.error(
      JSON.stringify({
        level: "error",
        timestamp: new Date().toISOString(),
        message,
        ...(sanitized || {}),
      }),
    )
  } else {
    if (sanitized && Object.keys(sanitized).length > 0) {
      console.error(`🚨 [ERROR] ${message}`, sanitized)
    } else {
      console.error(`🚨 [ERROR] ${message}`)
    }
  }
}
