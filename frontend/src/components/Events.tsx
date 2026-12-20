import { useState } from "react"
import { EVENTS, EVENT_PRICE_LABEL, whatsappEnquiryUrl, type EventInfo } from "../config/events"

function VideoSlot({ videoId, title }: { videoId: string; title: string }) {
  const [playing, setPlaying] = useState(false)

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
      {playing ? (
        <iframe
          className="absolute inset-0 h-full w-full"
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1`}
          title={title}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label={`Play video: ${title}`}
          className="group absolute inset-0 h-full w-full"
        >
          <img
            src={`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/40 transition">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/90 text-xl text-black">
              ▶
            </span>
          </span>
        </button>
      )}
    </div>
  )
}

function EventCard({ event }: { event: EventInfo }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-gray-100 p-5 shadow-lg dark:bg-gray-800">
      <h3 className="text-xl font-semibold">{event.name}</h3>
      <p className="text-sm font-medium text-green-600 dark:text-green-400">📅 {event.dateLabel}</p>
      <p className="text-sm opacity-70">{event.blurb}</p>

      {event.videoId ? <VideoSlot videoId={event.videoId} title={`${event.name} video`} /> : null}

      <p className="text-sm font-semibold">{EVENT_PRICE_LABEL}</p>

      <a
        href={whatsappEnquiryUrl(event)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-auto inline-block rounded-lg bg-green-700 px-4 py-2 text-center text-white transition hover:bg-green-800"
      >
        Enquire on WhatsApp
      </a>
    </div>
  )
}

function Events() {
  return (
    <section id="events" className="container py-10 scroll-mt-16">
      <h2 className="mb-8 text-center text-3xl font-bold">Events</h2>
      <div className="grid gap-6 md:grid-cols-2">
        {EVENTS.map((event) => (
          <EventCard key={event.id} event={event} />
        ))}
      </div>
    </section>
  )
}

export default Events
