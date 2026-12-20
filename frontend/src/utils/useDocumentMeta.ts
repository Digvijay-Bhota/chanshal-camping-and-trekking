import { useEffect } from "react"

// Sets the meta description while the page is mounted and restores the previous one on leave.
// Pair with useDocumentTitle so client-side navigation keeps title and description in step.
export function useDocumentMeta({ description }: { description: string }) {
  useEffect(() => {
    let tag = document.head.querySelector<HTMLMetaElement>('meta[name="description"]')
    const created = !tag
    const previous = tag?.getAttribute("content") ?? null

    if (!tag) {
      tag = document.createElement("meta")
      tag.setAttribute("name", "description")
      document.head.appendChild(tag)
    }
    tag.setAttribute("content", description)

    return () => {
      if (!tag) return
      if (created) {
        tag.remove()
      } else if (previous !== null) {
        tag.setAttribute("content", previous)
      }
    }
  }, [description])
}
