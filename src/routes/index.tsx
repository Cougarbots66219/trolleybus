import { createFileRoute } from "@tanstack/react-router";

import Game from "@/game/Game";

const TITLE = "San Francisco Trolleybus Simulator: drive under the wires";
const DESCRIPTION =
  "A San Francisco-inspired 3D trolleybus and light-rail driving game: follow the overhead wires, set the switches with your turn signal, restring the poles after a dewire and keep your passengers on schedule.";

// The game needs WebGL and the browser's audio and input, so it never renders on the server.
export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Game,
});
