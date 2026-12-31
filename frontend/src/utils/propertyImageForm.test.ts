import { describe, expect, it } from "vitest"
import { IMAGE_REF_MESSAGE, validateAltText, validateImageRef } from "./propertyImageForm"

describe("validateImageRef", () => {
  it("accepts an https address and a path under /images", () => {
    expect(validateImageRef("https://cdn.example.com/a.jpg")).toBeNull()
    expect(validateImageRef(" /images/camps/tent-1.webp ")).toBeNull()
  })

  it("refuses javascript:, data:, http:, other paths and unsafe text", () => {
    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "http://example.com/a.jpg",
      "//example.com/a.jpg",
      "https://user:pass@example.com/a.jpg",
      "/etc/passwd",
      "/images/../x.jpg",
      "/images/a b.jpg",
      "images/a.jpg",
      `/images/${"a".repeat(500)}`,
    ]) {
      expect(validateImageRef(bad)).toBe(IMAGE_REF_MESSAGE)
    }
  })
})

describe("validateAltText", () => {
  it("allows empty text up to 200 characters", () => {
    expect(validateAltText("")).toBeNull()
    expect(validateAltText("a".repeat(200))).toBeNull()
    expect(validateAltText("a".repeat(201))).not.toBeNull()
  })
})
