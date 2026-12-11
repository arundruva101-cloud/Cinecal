export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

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
          "SELECT id,title,date,genre,poster,release_option AS releaseOption,series_name AS seriesName,episode_number AS episodeNumber,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies WHERE status='approved' ORDER BY date ASC,title ASC"
        ).all());
      } catch (e) {
        // ratings table not created yet: keep the app working without ratings
        ({ results } = await env.DB.prepare(
          "SELECT id,title,date,genre,poster,release_option AS releaseOption,series_name AS seriesName,episode_number AS episodeNumber,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies WHERE status='approved' ORDER BY date ASC,title ASC"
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

  const releaseOption = ["coming_soon", "every_week", "all_in_one_day"].includes(String(movie?.releaseOption || ""))
    ? String(movie.releaseOption)
    : (date >= "9000-01-01" ? "coming_soon" : "all_in_one_day");
  const seriesName = String(movie?.seriesName || "").trim().slice(0, 100);
  const episodeNumber = String(movie?.episodeNumber || "").trim().slice(0, 20);
  if (episodeNumber && !seriesName) throw new Error("Enter the series name to group this episode");
  return {
    title,
    date,
    genre: String(movie?.genre || "").trim().slice(0, 500),
    releaseOption,
    seriesName,
    episodeNumber
  };
}

// Uploads a poster to Google Drive and returns the file ID.
// Poster files remain in Google Drive when a movie record is removed.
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
  if (m.seriesName && m.episodeNumber) {
    const duplicateEpisode = await env.DB.prepare(
      "SELECT id FROM movies WHERE date=? AND lower(series_name)=lower(?) AND lower(episode_number)=lower(?) LIMIT 1"
    ).bind(m.date, m.seriesName, m.episodeNumber).first();
    if (duplicateEpisode) throw new Error("This episode is already listed for this series and date");
  }

  // Reuse the first poster already attached to this series/date group.
  // This keeps separate episode review records without uploading duplicate poster files.
  let poster = "";
  if (m.seriesName) {
    const existingGroup = await env.DB.prepare(
      "SELECT poster FROM movies WHERE date=? AND lower(series_name)=lower(?) AND poster<>'' ORDER BY created ASC LIMIT 1"
    ).bind(m.date, m.seriesName).first();
    poster = existingGroup?.poster || await savePoster(posterData, env);
  } else {
    poster = await savePoster(posterData, env);
  }
  const id = crypto.randomUUID();

  await env.DB.prepare(
    "INSERT INTO movies (id,title,date,genre,poster,status,by,created,release_option,series_name,episode_number) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    id, m.title, m.date, m.genre, poster, status, by,
    new Date().toISOString(), m.releaseOption, m.seriesName, m.episodeNumber
  ).run();

  return true;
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
          "INSERT INTO movies (id,title,date,genre,poster,status,by,created,release_option,series_name,episode_number) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
        ).bind(id, m.title, m.date, m.genre, poster, isAdmin ? "approved" : "pending", isAdmin ? "admin" : "visitor", now, m.releaseOption, m.seriesName, m.episodeNumber),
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
        "SELECT id,title,date,genre,poster,status,created,release_option AS releaseOption,series_name AS seriesName,episode_number AS episodeNumber,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies ORDER BY created DESC"
      ).all()
        .catch(() => env.DB.prepare(
          "SELECT id,title,date,genre,poster,status,created,release_option AS releaseOption,series_name AS seriesName,episode_number AS episodeNumber,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies ORDER BY created DESC"
        ).all());

      return results;
    }

    case "adminAdd":
      checkAdmin(args[0], env);
      return addMovie(args[1], args[2], "approved", "admin", env);

    case "approve": {
      checkAdmin(args[0], env);

      const result = await env.DB.prepare(
        "UPDATE movies SET status='approved' WHERE id=?"
      ).bind(args[1]).run();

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
        "UPDATE movies SET title=?,date=?,genre=?,poster=?,release_option=?,series_name=?,episode_number=? WHERE id=?"
      ).bind(
        m.title, m.date, m.genre,
        uploaded || current.poster, m.releaseOption, m.seriesName, m.episodeNumber, args[1]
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
