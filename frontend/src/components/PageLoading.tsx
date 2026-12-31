/** Shown for a moment while a page's code is downloaded. */
function PageLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[50vh] items-center justify-center"
    >
      <span
        aria-hidden="true"
        className="h-10 w-10 animate-spin rounded-full border-4 border-green-700/30 border-t-green-700"
      />
      <span className="sr-only">Loading page</span>
    </div>
  );
}

export default PageLoading;
