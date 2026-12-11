import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { connectDb } from "./db.js";
import { installRoomReporter } from "./boxity/rooms.js";
import { installEvents } from "./boxity/events.js";
import { installBadges } from "./boxity/badges.js";
import { installReports } from "./boxity/reports.js";

// Player-progress persistence (src/db.ts) connects before the room accepts
// players; connectDb() itself never throws or hangs (degrades to "no persistence").
await connectDb();

// Listens on PORT (or 2567).
await listen(app);

// Boxity hosting (every one is a no-op locally): Open Rooms directory, events, Game Ribbons,
// profile stats + leaderboards.
installRoomReporter();
installEvents();
installBadges();
installReports();
