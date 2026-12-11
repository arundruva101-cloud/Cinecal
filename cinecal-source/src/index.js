// The `ep` column (episode number, 0 = not an episode) is added automatically the first time
// the Worker runs after this update, so no manual database step is needed.
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  try {
    await env.DB.prepare("ALTER TABLE movies ADD COLUMN ep INTEGER NOT NULL DEFAULT 0").run();
  } catch (e) {
    // "duplicate column name" means it already exists: that is fine.
  }
  try {
    // when the movie was approved (used for "Newest" sorting on the Reviews page)
    await env.DB.prepare("ALTER TABLE movies ADD COLUMN approved_at TEXT").run();
  } catch (e) {}
  schemaReady = true;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api")) await ensureSchema(env);

    if (url.pathname.startsWith("/poster/") && request.method === "GET") {
      const id = decodeURIComponent(url.pathname.slice(8));

      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return new Response("Not found", { status: 404 });
      }

      try {
        // Serve from Cloudflare's edge cache first: Google Drive is only hit once per poster.
        const cache = caches.default;
        const cacheKey = new Request(url.origin + url.pathname, { method: "GET" });
        const hit = await cache.match(cacheKey);
        if (hit) return hit;

        const driveUrl =
          "https://drive.google.com/uc?export=view&id=" +
          encodeURIComponent(id);

        const imageResponse = await fetch(driveUrl);

        if (!imageResponse.ok) {
          return new Response("Google Drive image fetch failed", { status: 502 });
        }

        const contentType = imageResponse.headers.get("Content-Type") || "";

        if (!contentType.startsWith("image/")) {
          return new Response("Google Drive did not return an image", { status: 502 });
        }

        const out = new Response(imageResponse.body, {
          headers: {
            "Content-Type": contentType,
            // poster ids never change content, so browsers and the edge can keep them for a year
            "Cache-Control": "public, max-age=31536000, immutable"
          }
        });
        ctx.waitUntil(cache.put(cacheKey, out.clone()));
        return out;
      } catch (error) {
        return new Response("Poster error: " + error.message, { status: 502 });
      }
    }

    if (url.pathname === "/api/recent" && request.method === "GET") {
      // Latest ratings/reviews on approved movies only.
      let rows = [];
      try {
        ({ results: rows } = await env.DB.prepare(
          "SELECT r.rowid AS rid, r.score, r.comment, r.name, r.created, m.id AS movie_id " +
          "FROM ratings r JOIN movies m ON m.id=r.movie_id WHERE m.status='approved' " +
          "ORDER BY r.created DESC LIMIT 12"
        ).all());
      } catch (e) {}
      return json({ data: rows });
    }

    if (url.pathname === "/api/movies" && request.method === "GET") {
      let results;
      try {
        ({ results } = await env.DB.prepare(
          "SELECT id,title,date,genre,poster,ep,COALESCE(approved_at,created) AS added,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies WHERE status='approved' ORDER BY date ASC,title ASC,ep ASC"
        ).all());
      } catch (e) {
        // ratings table not created yet: keep the app working without ratings
        ({ results } = await env.DB.prepare(
          "SELECT id,title,date,genre,poster,ep,COALESCE(approved_at,created) AS added,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies WHERE status='approved' ORDER BY date ASC,title ASC,ep ASC"
        ).all());
      }
      return json({ data: results });
    }

    if (url.pathname === "/api" && request.method === "POST") {
      try {
        const payload = await request.json();
        const args = Array.isArray(payload.args) ? payload.args : [];
        const data = await dispatch(payload.action, args, env, ctx, url.origin);
        return json({ ok: true, data });
      } catch (error) {
        return json({ ok: false, error: error?.message || "Server error" }, 400);
      }
    }

    if (url.pathname === "/api" || url.pathname === "/api/movies") {
      return new Response("Method not allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  }
};

const RATING_COLS =
  "(SELECT ROUND(AVG(r.score),1) FROM ratings r WHERE r.movie_id=movies.id) AS avg," +
  "(SELECT COUNT(*) FROM ratings r WHERE r.movie_id=movies.id) AS votes";

const VOTER_RE = /^[a-zA-Z0-9-]{8,64}$/;

// Average, vote count, this voter's own rating, and the latest written reviews.
async function reviewData(movieId, voter, env) {
  const stats = await env.DB.prepare(
    "SELECT ROUND(AVG(score),1) AS avg, COUNT(*) AS votes FROM ratings WHERE movie_id=?"
  ).bind(movieId).first();

  const { results } = await env.DB.prepare(
    "SELECT rowid AS rid, score, comment, name, created FROM ratings WHERE movie_id=? AND comment<>'' ORDER BY created DESC LIMIT 50"
  ).bind(movieId).all();

  let mine = null;
  if (VOTER_RE.test(voter)) {
    mine = await env.DB.prepare(
      "SELECT score, comment, name FROM ratings WHERE movie_id=? AND voter=?"
    ).bind(movieId, voter).first();
  }

  return { avg: stats?.avg ?? null, votes: stats?.votes || 0, mine: mine || null, list: results };
}

// Released = release date is today or earlier (+14h slack so every timezone works).
function releasedLimit() {
  return new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10);
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function checkAdmin(pass, env) {
  if (!env.ADMIN_PASSCODE || pass !== env.ADMIN_PASSCODE) {
    throw new Error("Wrong passcode");
  }
}

function cleanMovie(movie) {
  const title = String(movie?.title || "").trim().slice(0, 80);
  const date = String(movie?.date || "");

  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Title and date are required");
  }

  return {
    title,
    date,
    genre: String(movie?.genre || "").trim().slice(0, 500),
    ep: cleanEp(movie?.ep)
  };
}

// Episode number: whole number 1-9999, or 0 when the entry is a normal movie.
function cleanEp(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(9999, n)) : 0;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// Uploads a poster to Google Drive and returns the file ID.
// (Deleting posters from Drive is done manually.)
async function savePoster(data, env) {
  if (!data || typeof data !== "string" || !data.startsWith("data:image/")) {
    return "";
  }

  if (data.length > 400000) throw new Error("Poster is too large");

  if (!env.GDRIVE_UPLOAD_URL || !env.GDRIVE_UPLOAD_TOKEN) {
    throw new Error("Google Drive settings are missing");
  }

  const match = data.match(
    /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/
  );

  if (!match) throw new Error("Unsupported poster format");

  const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  if (bytes.byteLength > 300000) throw new Error("Poster is too large");

  const response = await fetch(env.GDRIVE_UPLOAD_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: env.GDRIVE_UPLOAD_TOKEN,
      image: data
    })
  });

  if (!response.ok) throw new Error("Google Drive upload failed");

  const result = await response.json();

  if (!result.ok || !result.id) {
    throw new Error(result.error || "Google Drive upload failed");
  }

  return result.id;
}

async function addMovie(movie, posterData, status, by, env) {
  const m = cleanMovie(movie);
  const poster = await savePoster(posterData, env);
  const id = crypto.randomUUID();

  await env.DB.prepare(
    "INSERT INTO movies (id,title,date,genre,poster,status,by,created,ep) VALUES (?,?,?,?,?,?,?,?,?)"
  ).bind(
    id, m.title, m.date, m.genre, poster, status, by,
    new Date().toISOString(), m.ep
  ).run();

  return true;
}

// Admin: add many episodes of one series at once. The poster is uploaded only once and shared.
//   mode "weekly" -> one episode every 7 days starting on the given date
//   mode "oneday" -> every episode on the given date
async function addSeries(movie, posterData, plan, env) {
  const m = cleanMovie(movie);
  const mode = plan?.mode === "weekly" ? "weekly" : plan?.mode === "oneday" ? "oneday" : "";
  if (!mode) throw new Error("Unknown release option");

  const count = parseInt(plan.count, 10);
  const start = parseInt(plan.start, 10) || 1;
  if (!(count >= 1 && count <= 60)) throw new Error("Episodes must be between 1 and 60");
  if (!(start >= 1 && start + count - 1 <= 9999)) throw new Error("Invalid episode number");

  const poster = await savePoster(posterData, env);
  const now = new Date().toISOString();
  const stmts = [];

  for (let i = 0; i < count; i++) {
    stmts.push(env.DB.prepare(
      "INSERT INTO movies (id,title,date,genre,poster,status,by,created,ep) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind(
      crypto.randomUUID(), m.title,
      mode === "weekly" ? addDays(m.date, 7 * i) : m.date,
      m.genre, poster, "approved", "admin", now, start + i
    ));
  }

  await env.DB.batch(stmts);
  return count;
}

async function notifyTelegram(movie, hasPoster, origin, env, extra) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.error("Telegram settings are missing!");
    return;
  }

  try {
    const message =
      (extra ? "\u{2B50} New Review of a Released Movie\n\n" : "\u{1F3AC} New Movie Suggestion\n\n") +
      "Title: " + movie.title + "\n" +
      "Release Date: " + movie.date + "\n" +
      (movie.genre ? "Genre: " + movie.genre + "\n" : "") +
      "Poster: " + (hasPoster ? "Yes" : "No") +
      (extra ? "\n" + extra : "") +
      "\n\nReview: " + origin;

    const response = await fetch(
      "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
      }
    );

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(result.description || "Telegram notification failed");
    }
  } catch (error) {
    console.error("Telegram Error:", error.message);
  }
}

async function dispatch(action, args, env, ctx, origin) {
  switch (action) {
    case "submitMovie": {
      const pending = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM movies WHERE status='pending'"
      ).first();

      if ((pending?.n || 0) >= 200) {
        throw new Error("Too many pending suggestions right now");
      }

      const suggested = cleanMovie(args[0]);
      const saved = await addMovie(args[0], args[1], "pending", "visitor", env);
      ctx.waitUntil(notifyTelegram(suggested, !!args[1], origin, env));
      return saved;
    }

    // Visitors (or admin) add an already-released movie together with their first review.
    // Visitor entries wait for approval; admin entries are published right away.
    case "submitReview": {
      const adminPass = String(args[6] || "");
      const isAdmin = adminPass !== "";
      if (isAdmin) checkAdmin(adminPass, env);

      let voter = String(args[2] || "");
      if (!VOTER_RE.test(voter)) voter = crypto.randomUUID();
      const score = Math.round(Number(args[3]));
      const comment = String(args[4] || "").trim().slice(0, 400);
      const name = String(args[5] || "").trim().slice(0, 30);

      if (!(score >= 1 && score <= 10)) throw new Error("Rating must be between 1 and 10");
      if (!args[1]) throw new Error("Add a poster for the movie");

      // Release date is optional: 1900-01-01 means "unknown".
      const m = cleanMovie({ ...(args[0] || {}), date: args[0]?.date || "1900-01-01" });
      if (m.date > releasedLimit()) {
        throw new Error("Only movies that have already released can be added here");
      }

      if (!isAdmin) {
        const pending = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM movies WHERE status='pending'"
        ).first();
        if ((pending?.n || 0) >= 200) throw new Error("Too many pending suggestions right now");
      }

      const dup = await env.DB.prepare(
        "SELECT id FROM movies WHERE lower(title)=lower(?)"
      ).bind(m.title).first();
      if (dup) throw new Error("This movie is already on CineCal or waiting for approval");

      const poster = await savePoster(args[1], env);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO movies (id,title,date,genre,poster,status,by,created) VALUES (?,?,?,?,?,?,?,?)"
        ).bind(id, m.title, m.date, m.genre, poster, isAdmin ? "approved" : "pending", isAdmin ? "admin" : "visitor", now),
        env.DB.prepare(
          "INSERT INTO ratings (movie_id,voter,score,comment,name,created) VALUES (?,?,?,?,?,?)"
        ).bind(id, voter, score, comment, name, now)
      ]);

      if (!isAdmin) {
        ctx.waitUntil(notifyTelegram(
          m, !!args[1], origin, env,
          "Rating: " + score + "/10" + (comment ? "\nComment: " + comment : "")
        ));
      }

      return { id };
    }

    // Anyone can press "I'm excited" once per device. Press again to undo.
    // Later, when login exists, pass the user id instead of the device id.
    case "toggleExcited": {
      const movieId = String(args[0] || "");
      const voter = String(args[1] || "");

      if (!/^[a-zA-Z0-9-]{8,64}$/.test(voter)) throw new Error("Invalid voter");

      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();

      if (!movie) throw new Error("Movie not found");

      const existing = await env.DB.prepare(
        "SELECT 1 AS x FROM excited WHERE movie_id=? AND voter=?"
      ).bind(movieId, voter).first();

      if (existing) {
        await env.DB.prepare(
          "DELETE FROM excited WHERE movie_id=? AND voter=?"
        ).bind(movieId, voter).run();
      } else {
        await env.DB.prepare(
          "INSERT INTO excited (movie_id,voter,created) VALUES (?,?,?)"
        ).bind(movieId, voter, new Date().toISOString()).run();
      }

      const total = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM excited WHERE movie_id=?"
      ).bind(movieId).first();

      return { excited: !existing, count: total?.n || 0 };
    }

    // Same-day episodes of one series share one "excited" button: set or clear it for all of them.
    case "toggleExcitedGroup": {
      const ids = (Array.isArray(args[0]) ? args[0] : []).map(String).slice(0, 100);
      const voter = String(args[1] || "");
      const want = !!args[2];

      if (!ids.length) throw new Error("Movie not found");
      if (!VOTER_RE.test(voter)) throw new Error("Invalid voter");

      const now = new Date().toISOString();
      const stmts = [];
      for (const id of ids) {
        if (want) {
          stmts.push(env.DB.prepare(
            "INSERT INTO excited (movie_id,voter,created) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM movies WHERE id=? AND status='approved') " +
            "AND NOT EXISTS (SELECT 1 FROM excited WHERE movie_id=? AND voter=?)"
          ).bind(id, voter, now, id, id, voter));
        } else {
          stmts.push(env.DB.prepare("DELETE FROM excited WHERE movie_id=? AND voter=?").bind(id, voter));
        }
      }
      await env.DB.batch(stmts);

      const counts = {};
      for (const id of ids) {
        const t = await env.DB.prepare("SELECT COUNT(*) AS n FROM excited WHERE movie_id=?").bind(id).first();
        counts[id] = t?.n || 0;
      }
      return { excited: want, counts };
    }

    // Read ratings + written reviews for one released movie.
    case "getReviews": {
      const movieId = String(args[0] || "");
      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();
      if (!movie) throw new Error("Movie not found");
      return reviewData(movieId, String(args[1] || ""), env);
    }

    // One rating (1-10) per device per movie. Rating again updates it.
    case "rateMovie": {
      const movieId = String(args[0] || "");
      const voter = String(args[1] || "");
      const score = Math.round(Number(args[2]));
      const comment = String(args[3] || "").trim().slice(0, 400);
      const name = String(args[4] || "").trim().slice(0, 30);

      if (!VOTER_RE.test(voter)) throw new Error("Invalid voter");
      if (!(score >= 1 && score <= 10)) throw new Error("Rating must be between 1 and 10");

      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved' AND date<=?"
      ).bind(movieId, releasedLimit()).first();
      if (!movie) throw new Error("This movie can't be rated yet");

      await env.DB.prepare(
        "INSERT INTO ratings (movie_id,voter,score,comment,name,created) VALUES (?,?,?,?,?,?) " +
        "ON CONFLICT(movie_id,voter) DO UPDATE SET score=excluded.score, " +
        // Name and comment are locked once given; they can only be filled if they were empty.
        "comment=CASE WHEN ratings.comment<>'' THEN ratings.comment ELSE excluded.comment END, " +
        "name=CASE WHEN ratings.name<>'' THEN ratings.name ELSE excluded.name END, " +
        "created=CASE WHEN ratings.comment='' AND excluded.comment<>'' THEN excluded.created ELSE ratings.created END"
      ).bind(movieId, voter, score, comment, name, new Date().toISOString()).run();

      return reviewData(movieId, voter, env);
    }

    // Admin only: remove an inappropriate review.
    case "adminDeleteReview": {
      checkAdmin(args[0], env);
      await env.DB.prepare(
        "DELETE FROM ratings WHERE rowid=? AND movie_id=?"
      ).bind(Number(args[1]), String(args[2] || "")).run();
      return true;
    }

    // Admin only: fix an inappropriate reviewer name. Rating and comment are never edited.
    case "adminEditReviewName": {
      checkAdmin(args[0], env);
      await env.DB.prepare(
        "UPDATE ratings SET name=? WHERE rowid=? AND movie_id=?"
      ).bind(String(args[3] || "").trim().slice(0, 30), Number(args[1]), String(args[2] || "")).run();
      return true;
    }

    case "adminList": {
      checkAdmin(args[0], env);

      const { results } = await env.DB.prepare(
        "SELECT id,title,date,genre,poster,ep,COALESCE(approved_at,created) AS added,status,created,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies ORDER BY created DESC"
      ).all()
        .catch(() => env.DB.prepare(
          "SELECT id,title,date,genre,poster,ep,COALESCE(approved_at,created) AS added,status,created,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies ORDER BY created DESC"
        ).all());

      return results;
    }

    case "adminAdd":
      checkAdmin(args[0], env);
      return addMovie(args[1], args[2], "approved", "admin", env);

    case "adminAddSeries":
      checkAdmin(args[0], env);
      return addSeries(args[1], args[2], args[3], env);

    // Admin: turn an existing entry into episode `start` and create the other episodes after it.
    case "adminExpandSeries": {
      checkAdmin(args[0], env);
      const row = await env.DB.prepare(
        "SELECT title,date,genre,poster FROM movies WHERE id=?"
      ).bind(args[1]).first();
      if (!row) throw new Error("Movie not found");

      const plan = args[2] || {};
      const mode = plan.mode === "weekly" ? "weekly" : plan.mode === "oneday" ? "oneday" : "";
      const count = parseInt(plan.count, 10);
      const start = parseInt(plan.start, 10) || 1;
      if (!mode) throw new Error("Unknown release option");
      if (!(count >= 1 && count <= 60)) throw new Error("Episodes must be between 1 and 60");
      if (!(start >= 1 && start + count - 1 <= 9999)) throw new Error("Invalid episode number");
      if (count < 2) return 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date >= "9000") {
        throw new Error("Choose the first release date first");
      }

      const now = new Date().toISOString();
      const stmts = [];
      for (let i = 1; i < count; i++) {
        stmts.push(env.DB.prepare(
          "INSERT INTO movies (id,title,date,genre,poster,status,by,created,ep) VALUES (?,?,?,?,?,?,?,?,?)"
        ).bind(
          crypto.randomUUID(), row.title,
          mode === "weekly" ? addDays(row.date, 7 * i) : row.date,
          row.genre, row.poster, "approved", "admin", now, start + i
        ));
      }
      await env.DB.batch(stmts);
      return count - 1;
    }

    case "approve": {
      checkAdmin(args[0], env);

      const result = await env.DB.prepare(
        "UPDATE movies SET status='approved', approved_at=? WHERE id=?"
      ).bind(new Date().toISOString(), args[1]).run();

      if (!result.meta.changes) throw new Error("Movie not found");
      return true;
    }

    // Used for both "Reject" and "Delete movie".
    // Only the database record is removed. The poster file stays in
    // Google Drive and is deleted manually.
    case "remove": {
      checkAdmin(args[0], env);

      const row = await env.DB.prepare(
        "SELECT id,title,poster FROM movies WHERE id=?"
      ).bind(args[1]).first();

      if (!row) throw new Error("Movie not found");

      await env.DB.prepare("DELETE FROM movies WHERE id=?").bind(args[1]).run();
      await env.DB.prepare("DELETE FROM excited WHERE movie_id=?").bind(args[1]).run();
      await env.DB.prepare("DELETE FROM ratings WHERE movie_id=?").bind(args[1]).run().catch(() => {});

      if (row.poster) {
        console.log("Removed movie '" + row.title + "'. Delete this Drive file manually, ID: " + row.poster);
      }

      return true;
    }

    case "adminUpdate": {
      checkAdmin(args[0], env);

      const m = cleanMovie(args[2]);

      const current = await env.DB.prepare(
        "SELECT title,poster FROM movies WHERE id=?"
      ).bind(args[1]).first();

      if (!current) throw new Error("Movie not found");

      const uploaded = await savePoster(args[3], env);

      await env.DB.prepare(
        "UPDATE movies SET title=?,date=?,genre=?,poster=?,ep=? WHERE id=?"
      ).bind(
        m.title, m.date, m.genre,
        uploaded || current.poster, m.ep, args[1]
      ).run();

      if (uploaded && current.poster) {
        console.log("Poster replaced for '" + current.title + "'. Delete the old Drive file manually, ID: " + current.poster);
      }

      return true;
    }

    default:
      throw new Error("Unknown action");
  }
}
