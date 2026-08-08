import { createFileRoute } from "@tanstack/react-router";

const TITLE = "eclipsed — serverless peer-to-peer chat in one SVG";
const DESC =
  "eclipsed is a deep-ocean p2p chat client packaged as a single SVG file. WebRTC mesh, no server, no database, on-device AI and voice calls.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESC },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESC },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="h-screen w-screen overflow-hidden bg-[#02060c]">
      <h1 className="sr-only">eclipsed — serverless peer-to-peer chat</h1>
      <iframe
        src="/eclipsed.svg"
        title="eclipsed"
        className="h-full w-full border-0"
        allow="microphone; autoplay"
      />
    </div>
  );
}
